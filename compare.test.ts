import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { expect, it } from "vitest";
import { compareStories } from "./compare.ts";
import { touchesUi } from "./paths.ts";
import { buildReport } from "./report.ts";

it("pairs stories by ID and reports changed, resized, added and removed screenshots", async () => {
	const root = await mkdtemp(join(tmpdir(), "visual-diff-test-"));
	try {
		const base = join(root, "base");
		const head = join(root, "head");
		const out = join(root, "out");
		await Promise.all([base, head, out].map((dir) => mkdir(dir)));
		const capture = async (
			dir: string,
			files: [string, number, number, string?][],
		) => {
			const manifest = await Promise.all(
				files.map(async ([id, value, height, name = "Default"]) => {
					const image = new PNG({ width: 4, height });
					image.data.fill(value);
					for (let offset = 3; offset < image.data.length; offset += 4) {
						image.data[offset] = 255;
					}
					image.data.fill(255, 0, 4);
					await writeFile(join(dir, `${id}.png`), PNG.sync.write(image));
					return { id, title: `Marketing/${id}`, name };
				}),
			);
			return { dir, manifest };
		};
		const before = await capture(base, [
			["same", 255, 4],
			["removed", 255, 4],
			["resized", 0, 4],
			["changed", 255, 4, "Custom"],
		]);
		const after = await capture(head, [
			["added", 255, 4],
			["changed", 0, 4, "Custom"],
			["same", 255, 4],
			["resized", 0, 8],
		]);
		const results = await compareStories(before, after, out);
		expect(
			results.map(({ title, name, status, images }) => [
				title,
				name,
				status,
				images.map(({ label }) => label),
			]),
		).toEqual([
			["added", "Default", "Added", ["After"]],
			["changed", "Custom", "Changed", ["Before", "After", "Diff"]],
			["removed", "Default", "Removed", ["Before"]],
			["resized", "Default", "Changed", ["Before", "After", "Diff"]],
		]);
		const overlay = PNG.sync.read(
			await readFile(join(out, "changed-diff.png")),
		);
		expect([...overlay.data.subarray(0, 8)]).toEqual([
			255, 255, 255, 255, 21, 64, 35, 255,
		]);
		const report = buildReport(
			"b862c15abcdef",
			"577ad33abcdef",
			results,
			(file) => file,
		);
		expect(report).toContain("## Visual Diff");
		expect(report).toContain("### changed — Custom (Changed)");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("captures shared UI changes and skips docs-only or engine-only changes", () => {
	expect(touchesUi(["apps/marketing/.storybook/preview.tsx"])).toBe(true);
	expect(touchesUi(["apps/mock/public/_assets/theme.css"])).toBe(true);
	expect(touchesUi(["packages/ui/components/button.tsx"])).toBe(true);
	expect(touchesUi(["packages/catalog/providers.ts"])).toBe(true);
	expect(touchesUi(["pnpm-lock.yaml"])).toBe(true);
	expect(
		touchesUi([
			"public/connectors/docs/ci.md",
			"apps/mock/engine/src/engine.ts",
		]),
	).toBe(false);
});
