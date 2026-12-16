import { describeStep } from "../describe";
import { type Ctx, resolveTask } from "../task";

/** Renvoie l'étape à faire maintenant, sans rien modifier. */
export function step(ctx: Ctx, branch?: string): string {
	return describeStep(resolveTask(ctx, branch));
}
