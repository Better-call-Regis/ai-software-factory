import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError } from "../src/config";
import {
	machineConfigFile,
	readMachineConfig,
	setMachineWorkflow,
} from "../src/machine-config";
import { tmp, writeTree } from "./helpers";

// Spec: AC-6 (the machine default lives in <FACTORY_HOME>/config.yaml, created when
// needed, its key removed when cleared), edge case "<FACTORY_HOME>/config.yaml invalid".
describe("machine config", () => {
	test("is <FACTORY_HOME>/config.yaml", () => {
		const home = tmp();
		expect(machineConfigFile(home)).toBe(join(home, "config.yaml"));
	});

	test("a missing file means no machine default", () => {
		const home = tmp();
		expect(readMachineConfig(home)).toEqual({
			file: join(home, "config.yaml"),
			workflow: null,
		});
	});

	test("setting the workflow creates the file and its folder", () => {
		const home = join(tmp(), "not-yet");
		setMachineWorkflow(home, "web");
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: web\n",
		);
		expect(readMachineConfig(home).workflow).toBe("web");
	});

	test("setting it again replaces the value", () => {
		const home = tmp();
		setMachineWorkflow(home, "web");
		setMachineWorkflow(home, "strict-review");
		expect(readFileSync(join(home, "config.yaml"), "utf8")).toBe(
			"workflow: strict-review\n",
		);
	});

	test("clearing it removes the key, the file may stay empty", () => {
		const home = tmp();
		setMachineWorkflow(home, "web");
		setMachineWorkflow(home, null);
		const file = join(home, "config.yaml");
		expect(existsSync(file) ? readFileSync(file, "utf8") : "").toBe("");
		expect(readMachineConfig(home).workflow).toBeNull();
	});

	test.each([
		[
			"an unknown key",
			"workflow: web\nbase_branch: main\n",
			/unknown key: base_branch/,
		],
		[
			"a value that is not a string",
			"workflow: 3\n",
			/workflow must be a string/,
		],
		["invalid YAML", "workflow: [web\n", /invalid YAML/],
		["a list", "- web\n", /must be a YAML object/],
	])("%s is an error naming the file", (_, text, message) => {
		const home = tmp();
		writeTree(home, { "config.yaml": text });
		const file = join(home, "config.yaml");
		let error: unknown;
		try {
			readMachineConfig(home);
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(ConfigError);
		expect((error as Error).message).toStartWith(`${file}: `);
		expect((error as Error).message).toMatch(message);
	});
});
