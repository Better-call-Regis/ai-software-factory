// Fichiers importés comme texte (`with { type: "text" }`) : embarqués dans le binaire compilé.
declare module "*.md" {
	const content: string;
	export default content;
}
declare module "*.yaml" {
	const content: string;
	export default content;
}
