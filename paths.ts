const UI_PATHS = [
	"apps/marketing/",
	"apps/mock/public/_assets/theme.css",
	"packages/catalog/",
	"packages/ui/",
	"pnpm-lock.yaml",
	"scripts/visual-diff/",
];

export function touchesUi(changedFiles: string[]): boolean {
	return changedFiles.some((file) =>
		UI_PATHS.some((path) =>
			path.endsWith("/") ? file.startsWith(path) : file === path,
		),
	);
}
