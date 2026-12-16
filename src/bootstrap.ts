import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export interface BootstrapResult {
	copied: string[];
	missing: string[];
}

/** Copie dans le worktree les fichiers ignorés par git dont le projet a besoin (.env…). */
export function bootstrap(
	repo: string,
	worktree: string,
	files: string[],
): BootstrapResult {
	const result: BootstrapResult = { copied: [], missing: [] };
	for (const file of files) {
		const source = join(repo, file);
		if (!existsSync(source)) {
			result.missing.push(file);
			continue;
		}
		const target = join(worktree, file);
		mkdirSync(dirname(target), { recursive: true });
		cpSync(source, target, { recursive: true });
		result.copied.push(file);
	}
	return result;
}
