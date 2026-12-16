import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { git, initRepo, tmp, writeTree } from "./helpers";

export const STACK_CONFIG = `base_branch: main
repos:
  - path: .
    copy: [.env, config/local.yaml]
  - path: ../api
    copy: [.env]
  - path: ../infra
`;

/** Stack de trois repos voisins : demo (principal, avec la config), api, infra. */
export function stack(
	config = STACK_CONFIG,
	files: Record<string, string> = {},
) {
	const parent = tmp();
	const root = initRepo(join(parent, "demo"), {
		".gitignore": ".env\nconfig/local.yaml\n",
		".factory/config.yaml": config,
		...files,
	});
	const api = initRepo(join(parent, "api"), { ".gitignore": ".env\n" });
	const infra = initRepo(join(parent, "infra"));
	// Fichiers ignorés par git, que le bootstrap doit copier.
	writeTree(root, {
		".env": "SECRET=demo\n",
		"config/local.yaml": "port: 3000\n",
	});
	writeTree(api, { ".env": "SECRET=api\n" });
	const home = tmp("factory-home-");
	mkdirSync(home, { recursive: true });
	const taskDir = join(home, "worktrees/demo/feat/x");
	return { parent, root, api, infra, home, ctx: { cwd: root, home }, taskDir };
}

export function commitIn(dir: string, file: string) {
	writeTree(dir, { [file]: "changement\n" });
	git(dir, "add", "-A");
	git(dir, "commit", "-q", "-m", `modifie ${file}`);
}
