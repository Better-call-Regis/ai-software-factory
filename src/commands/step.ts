import { describeStep } from "../describe";
import { type Ctx, resolveTask } from "../task";

/** Returns the step to do now, without changing anything. */
export function step(ctx: Ctx, branch?: string): string {
	return describeStep(resolveTask(ctx, branch));
}
