import { describe, expect, test } from "bun:test";
import {
	advance,
	firstStep,
	goTo,
	ProcessError,
	parseProcess,
	resume,
	returnTo,
} from "../src/process";

const yaml = `
steps:
  - id: spec
    agent: spec
  - id: spec-validation
    human: approve
  - id: build
    agent: builder
  - id: control
    script: .factory/control.sh
    on_fail: build
  - id: reviews
    reviews: reviews.yaml
    on_fail: build
  - id: human-test
    human: feedback
    goto: [build, spec]
  - id: pr
    agent: pr
`;
const process = parseProcess(yaml, "process.yaml");

describe("parseProcess", () => {
	test("reads the steps, their type and their target", () => {
		expect(process.steps.map((s) => [s.id, s.type, s.target])).toEqual([
			["spec", "agent", "spec"],
			["spec-validation", "human", "approve"],
			["build", "agent", "builder"],
			["control", "script", ".factory/control.sh"],
			["reviews", "reviews", "reviews.yaml"],
			["human-test", "human", "feedback"],
			["pr", "agent", "pr"],
		]);
		expect(process.steps[3]?.on_fail).toBe("build");
		expect(process.steps[5]?.goto).toEqual(["build", "spec"]);
	});

	test.each([
		["steps: []\n", /at least one step/],
		["other: 1\n", /must contain steps/],
		["steps:\n  - agent: spec\n", /steps\[0\]\.id is required/],
		[
			"steps:\n  - id: a\n    agent: x\n  - id: a\n    agent: y\n",
			/duplicate id: a/,
		],
		[
			"steps:\n  - id: a\n",
			/step a: one type among agent, script, reviews, human/,
		],
		[
			"steps:\n  - id: a\n    agent: x\n    script: y\n",
			/step a: only one type/,
		],
		[
			"steps:\n  - id: a\n    human: peut-etre\n",
			/step a: human must be approve or feedback/,
		],
		[
			"steps:\n  - id: a\n    script: x\n    on_fail: zz\n",
			/step a: on_fail points to an unknown step: zz/,
		],
		[
			"steps:\n  - id: a\n    human: feedback\n    goto: [zz]\n",
			/step a: goto points to an unknown step: zz/,
		],
		[
			"steps:\n  - id: a\n    agent: x\n    odd: 1\n",
			/step a: unknown key: odd/,
		],
	])("readable error for %p", (text, message) => {
		expect(() => parseProcess(text, "p.yaml")).toThrow(ProcessError);
		expect(() => parseProcess(text, "p.yaml")).toThrow(message);
	});
});

describe("engine", () => {
	const at = (step: string, failed_reviews = 0) =>
		({ step, status: "active", failed_reviews }) as const;

	test("starts at the first step", () => {
		expect(firstStep(process)).toEqual(at("spec"));
	});

	test("a passed step moves to the next one", () => {
		expect(advance(process, at("spec"), "ok", 15)).toEqual(
			at("spec-validation"),
		);
	});

	test("the last passed step ends the task", () => {
		expect(advance(process, at("pr"), "ok", 15)).toEqual({
			step: "pr",
			status: "done",
			failed_reviews: 0,
		});
	});

	test("a failure goes to on_fail", () => {
		expect(advance(process, at("control"), "fail", 15)).toEqual(at("build"));
	});

	test("a failure without on_fail is refused", () => {
		expect(() => advance(process, at("build"), "fail", 15)).toThrow(
			/step build cannot fail/,
		);
	});

	test("a failed review increments the counter, a pass resets it", () => {
		expect(advance(process, at("reviews", 2), "fail", 15)).toEqual(
			at("build", 3),
		);
		expect(advance(process, at("reviews", 3), "ok", 15)).toEqual(
			at("human-test", 0),
		);
	});

	test("the counter survives the steps between build and reviews", () => {
		expect(advance(process, at("build", 3), "ok", 15)).toEqual(
			at("control", 3),
		);
	});

	test("at the maximum of failures in a row, the task waits for the developer", () => {
		expect(advance(process, at("reviews", 14), "fail", 15)).toEqual({
			step: "build",
			status: "blocked",
			failed_reviews: 15,
		});
	});

	test("resume restarts a blocked task with the counter at zero", () => {
		expect(
			resume({ step: "build", status: "blocked", failed_reviews: 15 }),
		).toEqual(at("build"));
	});

	test("a blocked or done task does not move", () => {
		const blocked = {
			step: "build",
			status: "blocked",
			failed_reviews: 15,
		} as const;
		expect(() => advance(process, blocked, "ok", 15)).toThrow(/blocked/);
		const done = { step: "pr", status: "done", failed_reviews: 0 } as const;
		expect(() => advance(process, done, "ok", 15)).toThrow(/done/);
	});

	test("goto moves to a step allowed by the current step", () => {
		expect(goTo(process, at("human-test"), "spec")).toEqual(at("spec"));
		expect(() => goTo(process, at("human-test"), "pr")).toThrow(
			/from human-test: goto can target build, spec/,
		);
		expect(() => goTo(process, at("build"), "spec")).toThrow(
			/step build does not accept goto/,
		);
	});
});

describe("returnTo", () => {
	const at = (step: string) =>
		({ step, status: "active", failed_reviews: 1 }) as const;

	test("a human step sends back to the agent step before it", () => {
		expect(returnTo(process, at("spec-validation"))).toEqual(at("spec"));
	});

	test("refuses a step with no agent before it", () => {
		const p = parseProcess("steps:\n  - id: v\n    human: approve\n", "p.yaml");
		expect(() => returnTo(p, at("v"))).toThrow(/no agent step before v/);
	});
});
