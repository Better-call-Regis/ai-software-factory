// Files imported as text (`with { type: "text" }`) are embedded in the compiled binary.
declare module "*.md" {
	const content: string;
	export default content;
}
declare module "*.yaml" {
	const content: string;
	export default content;
}
