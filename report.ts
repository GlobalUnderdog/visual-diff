import type { StoryResult } from "./compare.ts";

export const MARKER = "<!-- mockatoo-visual-diff -->";

export function buildReport(
	base: string,
	head: string,
	results: StoryResult[],
	url: (file: string) => string,
	note?: string,
) {
	const sections = results.map(({ title, name, status, images }) => {
		const label = name ? `${title} — ${name}` : title;
		const heading = `### ${label} (${status})`;
		const [first, second, overlay] = images.map(({ file, label }) => {
			const src = url(file);
			return `[![${label === "Diff" ? "Changes highlighted in green" : label}](${src})](${src})`;
		});
		if (!overlay) return `${heading}\n\n${first}`;
		return [
			heading,
			overlay,
			["<details>", "<summary>Compare before and after</summary>"].join("\n"),
			["| Before | After |", "| --- | --- |", `| ${first} | ${second} |`].join(
				"\n",
			),
			"</details>",
		].join("\n\n");
	});
	return [
		MARKER,
		"## Visual Diff",
		`\`${base.slice(0, 7)}\` → \`${head.slice(0, 7)}\``,
		note,
		...(sections.length
			? sections
			: note
				? []
				: ["No story screenshots changed."]),
	]
		.filter(Boolean)
		.join("\n\n");
}
