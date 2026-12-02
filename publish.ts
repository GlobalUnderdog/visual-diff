/**
 * Publishes a visual diff: commits the images to the `visual-diffs` orphan
 * branch with git plumbing (the working tree and index are never touched),
 * then creates or edits the PR's sticky comment through the REST API.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MARKER } from "./report.ts";

export const IMAGE_BRANCH = "visual-diffs";
const REMOTE_REF = "refs/visual-diff/remote";

export type GitHubRepo = { owner: string; name: string };

const git = (
	repo: string,
	args: string[],
	options: { env?: Record<string, string>; input?: string } = {},
) =>
	execFileSync("git", args, {
		cwd: repo,
		env: { ...process.env, ...options.env },
		input: options.input,
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
	}).trim();

const gh = (args: string[]) =>
	execFileSync("gh", args, {
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	}).trim();

/** `owner/name` of the `origin` remote (https or ssh URL). */
export function parseGitHubRemote(url: string): GitHubRepo {
	const match = url.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/);
	if (!match) throw new Error(`origin is not a GitHub remote: ${url}`);
	return { owner: match[1], name: match[2] };
}

/** The open PR whose head is `branch`, if any. */
export function findPullRequest(
	repo: GitHubRepo,
	branch: string,
): number | undefined {
	const out = gh([
		"api",
		`repos/${repo.owner}/${repo.name}/pulls?head=${repo.owner}:${branch}&state=open`,
		"--jq",
		".[0].number // empty",
	]);
	return out ? Number(out) : undefined;
}

/**
 * Adds `files` (branch path → local file) on top of the remote image branch
 * and pushes. Retries once if another run pushed first.
 * @returns the commit that holds the images, for permanent links
 */
export function pushImages(
	repo: string,
	files: { path: string; file: string }[],
	message: string,
): string {
	for (let attempt = 0; ; attempt++) {
		let parent: string | undefined;
		try {
			git(repo, [
				"fetch",
				"--quiet",
				"origin",
				`+refs/heads/${IMAGE_BRANCH}:${REMOTE_REF}`,
			]);
			parent = git(repo, ["rev-parse", REMOTE_REF]);
		} catch {
			parent = undefined; // The branch doesn't exist yet.
		}
		const index = join(tmpdir(), `visual-diff-index-${process.pid}`);
		const env = { GIT_INDEX_FILE: index };
		try {
			git(repo, parent ? ["read-tree", parent] : ["read-tree", "--empty"], {
				env,
			});
			const blobs = git(repo, ["hash-object", "-w", "--stdin-paths"], {
				input: files.map((f) => f.file).join("\n"),
			}).split("\n");
			git(repo, ["update-index", "--add", "--index-info"], {
				env,
				input: files.map((f, i) => `100644 ${blobs[i]}\t${f.path}`).join("\n"),
			});
			const tree = git(repo, ["write-tree"], { env });
			// Same images as last time: link to the existing commit.
			if (parent && git(repo, ["rev-parse", `${parent}^{tree}`]) === tree)
				return parent;
			const commit = git(repo, [
				"commit-tree",
				tree,
				...(parent ? ["-p", parent] : []),
				"-m",
				message,
			]);
			try {
				git(repo, [
					"push",
					"--quiet",
					"origin",
					`${commit}:refs/heads/${IMAGE_BRANCH}`,
				]);
				return commit;
			} catch (error) {
				if (attempt >= 1) throw error;
			}
		} finally {
			rmSync(index, { force: true });
		}
	}
}

export function imageUrl(
	repo: GitHubRepo,
	commit: string,
	path: string,
): string {
	return `https://github.com/${repo.owner}/${repo.name}/blob/${commit}/${path}?raw=true`;
}

/** Edits the PR comment that carries MARKER, or creates it. */
export function upsertComment(
	repo: GitHubRepo,
	pr: number,
	body: string,
): string {
	const base = `repos/${repo.owner}/${repo.name}`;
	const existing = gh([
		"api",
		"--paginate",
		`${base}/issues/${pr}/comments`,
		"--jq",
		`.[] | select(.body | contains(${JSON.stringify(MARKER)})) | .id`,
	])
		.split("\n")
		.filter(Boolean)[0];
	const url = existing
		? gh([
				"api",
				"-X",
				"PATCH",
				`${base}/issues/comments/${existing}`,
				"-f",
				`body=${body}`,
				"--jq",
				".html_url",
			])
		: gh([
				"api",
				"-X",
				"POST",
				`${base}/issues/${pr}/comments`,
				"-f",
				`body=${body}`,
				"--jq",
				".html_url",
			]);
	return url;
}
