export function touchesUi(changedFiles: string[], watch: string[]): boolean {
	return changedFiles.some((file) =>
		watch.length === 0 ||
		watch.some((path) =>
			path.endsWith("/") ? file.startsWith(path) : file === path,
		),
	);
}
