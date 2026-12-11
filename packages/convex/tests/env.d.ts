// Vite's glob import, which convex-test uses to load the functions under test.
interface ImportMeta {
	glob(pattern: string): Record<string, () => Promise<unknown>>;
}
