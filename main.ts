import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { arch, homedir } from "node:os";
import { isAbsolute, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { Command } from "commander";
import {
	buildStorybook,
	captureStories,
	hasStorybook,
	manifestSchema,
	renderSentinel,
	run,
} from "./capture.ts";
import { compareStories, type StoryResult } from "./compare.ts";
import { touchesUi } from "./paths.ts";
import {
	findPullRequest,
	imageUrl,
	parseGitHubRemote,
	pushImages,
	upsertComment,
} from "./publish.ts";
import { buildReport } from "./report.ts";

const started = performance.now();
const log = (message: string) =>
	console.error(
		`[${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`,
	);

const hash = (input: string | Buffer) =>
	createHash("sha256").update(input).digest("hex").slice(0, 12);

async function lock(cache: string) {
	const file = join(cache, "lock");
	try {
		await writeFile(file, String(process.pid), { flag: "wx" });
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
			throw error;
		throw new Error(`another visual diff may be running (lock: ${file})`);
	}
	return () => rm(file, { force: true });
}

function repositoryPath(path: string): string {
	const relative = posix.normalize(path.replaceAll("\\", "/")).replace(/\/+$/, "");
	if (
		!relative ||
		relative === "." ||
		isAbsolute(path) ||
		relative.startsWith("/") ||
		relative === ".." ||
		relative.startsWith("../")
	)
		throw new Error(`Expected a path inside the repository: ${path}`);
	return relative;
}

async function main() {
	const options = new Command()
		.description("Compare Storybook screenshots and report changes on a pull request")
		.option("--head <ref>", "commit to compare", "HEAD")
		.option(
			"--base <ref>",
			"base commit (default: merge-base with origin/main)",
		)
		.option(
			"--storybook-config <path>",
			"tracked Storybook config file or directory",
			".storybook",
		)
		.option(
			"--storybook-output <dir>",
			"static Storybook build directory",
			"storybook-static",
		)
		.option(
			"--install-command <command>",
			"dependency install command (empty to skip)",
			"npm ci",
		)
		.option(
			"--build-command <command>",
			"Storybook build command",
			"npm run build-storybook",
		)
		.option(
			"--story-selector <selector>",
			"element to screenshot in each story",
			"#storybook-root",
		)
		.option(
			"--watch <paths...>",
			"capture only when these files or directory prefixes change",
			[],
		)
		.option("--install-browser", "install Chromium and exit")
		.option("--with-deps", "install Chromium and its operating system dependencies")
		.option("--pr <number>", "PR number (default: open PR for this branch)")
		.option("--dry-run", "write the report locally")
		.option("--no-cache", "re-capture both sides")
		.option("--out <dir>", "where to write the report and images")
		.parse()
		.opts<{
			storybookConfig: string;
			storybookOutput: string;
			installCommand: string;
			buildCommand: string;
			storySelector: string;
			watch: string[];
			installBrowser?: boolean;
			withDeps?: boolean;
			head: string;
			base?: string;
			pr?: string;
			dryRun?: boolean;
			cache: boolean;
			out?: string;
		}>();

	if (options.installBrowser || options.withDeps) {
		const cli = fileURLToPath(
			new URL("./cli.js", import.meta.resolve("@playwright/test/package.json")),
		);
		const args = [cli, "install", ...(options.withDeps ? ["--with-deps"] : []), "chromium"];
		const result = spawnSync(process.execPath, args, { stdio: "inherit" });
		if (result.error) throw result.error;
		process.exitCode = result.status ?? 1;
		return;
	}

	const storybook = {
		config: repositoryPath(options.storybookConfig),
		output: repositoryPath(options.storybookOutput),
		installCommand: options.installCommand,
		buildCommand: options.buildCommand,
		selector: options.storySelector,
	};
	const watch = options.watch.map((path) =>
		repositoryPath(path) + (path.endsWith("/") ? "/" : ""),
	);
	const repo = await run(
		"git",
		["rev-parse", "--show-toplevel"],
		process.cwd(),
	);
	if (!options.base)
		await run("git", ["fetch", "--quiet", "origin", "main"], repo);
	const head = await run(
		"git",
		["rev-parse", `${options.head}^{commit}`],
		repo,
	);
	const base = await run(
		"git",
		options.base
			? ["rev-parse", `${options.base}^{commit}`]
			: ["merge-base", "origin/main", head],
		repo,
	);
	log(`base ${base.slice(0, 7)} → head ${head.slice(0, 7)}`);

	const github = options.dryRun
		? undefined
		: parseGitHubRemote(
				await run("git", ["remote", "get-url", "origin"], repo),
			);
	let pr: number | undefined;
	if (github) {
		const branch = await run(
			"git",
			["rev-parse", "--abbrev-ref", "HEAD"],
			repo,
		);
		await run("git", ["fetch", "--quiet", "origin", branch], repo);
		const pushed = await run("git", ["rev-parse", `origin/${branch}`], repo);
		if (pushed !== head)
			throw new Error(
				`push ${branch} first so origin matches ${head.slice(0, 7)}`,
			);
		pr = options.pr ? Number(options.pr) : findPullRequest(github, branch);
		if (!pr || !Number.isSafeInteger(pr) || pr < 1)
			throw new Error(
				`no valid PR number for ${branch}; open one or pass --pr`,
			);
	}

	const commonDir = resolve(
		repo,
		await run("git", ["rev-parse", "--git-common-dir"], repo),
	);
	const cache = join(
		homedir(),
		".cache",
		"visual-diff",
		hash(commonDir),
		hash(JSON.stringify(storybook)),
	);
	const outDir =
		options.out ??
		join(cache, "out", `${head.slice(0, 7)}-${base.slice(0, 7)}`);
	const changed = (
		await run("git", ["diff", "--name-only", "--no-renames", "-z", base, head], repo)
	).split("\0").filter(Boolean);
	let results: StoryResult[] = [];
	let note: string | undefined;
	if (!touchesUi(changed, watch)) {
		note = "Skipped capture because no watched files changed.";
	} else {
		const [baseHasStories, headHasStories] = await Promise.all([
			hasStorybook(repo, base, storybook.config),
			hasStorybook(repo, head, storybook.config),
		]);
		if (!baseHasStories)
			note =
				"The base commit has no Storybook. Existing head stories are shown as added.";
		if (!headHasStories)
			note =
				"The head commit has no Storybook. Existing base stories are shown as removed.";
		if (!baseHasStories && !headHasStories)
			note = "Neither commit has a Storybook at the configured path.";

		if (baseHasStories || headHasStories) {
			await mkdir(cache, { recursive: true });
			const unlock = await lock(cache);
			try {
				const browser = await chromium.launch();
				try {
					const captureCode = await readFile(
						join(import.meta.dirname, "capture.ts"),
						"utf8",
					);
					const key = hash(
						[
							captureCode,
							browser.version(),
							chromium.executablePath(),
							process.platform,
							arch(),
						].join("\n"),
					);
					const sentinel = await renderSentinel(browser);
					const sentinelFile = join(cache, `sentinel-${key}.png`);
					const previous = await readFile(sentinelFile).catch(() => undefined);
					const captures = join(cache, "stories", key);
					if (previous && !previous.equals(sentinel)) {
						await rm(captures, { recursive: true, force: true });
					}
					await writeFile(sentinelFile, sentinel);

					const capture = async (
						side: "base" | "head",
						sha: string,
						present: boolean,
					) => {
						const dir = join(captures, sha);
						if (!present) return { manifest: [], dir };
						const manifestFile = join(dir, "manifest.json");
						const cached =
							options.cache &&
							(await readFile(manifestFile, "utf8").catch(() => undefined));
						if (cached) {
							log(`${side}: cached capture`);
							return {
								manifest: manifestSchema.parse(JSON.parse(cached)),
								dir,
							};
						}
						const build = await buildStorybook(
							repo,
							join(cache, "worktrees", side),
							sha,
							storybook,
							(message) => log(`${side}: ${message}`),
						);
						await rm(manifestFile, { force: true });
						const manifest = await captureStories(
							browser,
							build,
							dir,
							storybook.selector,
						);
						log(`${side}: captured ${manifest.length} stories`);
						return { manifest, dir };
					};
					// Keep the browser and cache lock until both captures finish, even on failure.
					const [before, after] = await Promise.allSettled([
						capture("base", base, baseHasStories),
						capture("head", head, headHasStories),
					]);
					if (before.status === "rejected") throw before.reason;
					if (after.status === "rejected") throw after.reason;
					await mkdir(outDir, { recursive: true });
					results = await compareStories(before.value, after.value, outDir);
					log(`${results.length} changed stories`);
				} finally {
					await browser.close();
				}
			} finally {
				await unlock();
			}
		}
	}

	if (!github || !pr) {
		await mkdir(outDir, { recursive: true });
		const report = join(outDir, "comment.md");
		await writeFile(
			report,
			buildReport(base, head, results, (file) => file, note),
		);
		log(`dry run: ${report}`);
		return;
	}

	const prefix = `pr-${pr}/${head.slice(0, 7)}`;
	const files = results.flatMap(({ images }) =>
		images.map(({ file }) => ({
			path: `${prefix}/${file}`,
			file: join(outDir, file),
		})),
	);
	const commit = files.length
		? pushImages(repo, files, `PR #${pr} at ${head.slice(0, 7)}`)
		: "";
	const report = buildReport(
		base,
		head,
		results,
		(file) => imageUrl(github, commit, `${prefix}/${file}`),
		note,
	);
	log(`comment: ${upsertComment(github, pr, report)}`);
}

main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
