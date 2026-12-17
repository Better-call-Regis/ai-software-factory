import { describe, expect, test } from "bun:test";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { messageCost, projectDir, taskCost } from "../src/cost";
import { j3 } from "./fixture-j3";
import { tmp, writeTree } from "./helpers";

const line = (o: Record<string, unknown>) => JSON.stringify(o);
const assistant = (
	at: string,
	id: string,
	model: string,
	usage: Record<string, unknown>,
) =>
	line({
		type: "assistant",
		timestamp: at,
		requestId: `req_${id}`,
		message: { id, model, usage },
	});

describe("API cost", () => {
	test("prices each token type at the model's rate", () => {
		expect(
			messageCost("claude-opus-5-5", {
				input_tokens: 1_000_000,
				output_tokens: 1_000_000,
				cache_read_input_tokens: 1_000_000,
				cache_creation: {
					ephemeral_5m_input_tokens: 1_000_000,
					ephemeral_1h_input_tokens: 1_000_000,
				},
			}),
		).toBeCloseTo(4 + 20 + 0.2 + 5 + 8);
		expect(
			messageCost("claude-sonnet-5-5", { output_tokens: 1_000_000 }),
		).toBeCloseTo(10);
		expect(
			messageCost("claude-opus-5-5", {
				output_tokens: 1_000_000,
				speed: "fast",
			}),
		).toBeCloseTo(40);
		expect(messageCost("some-other-model", { output_tokens: 10 })).toBeNull();
	});

	test("folders are named like Claude Code names them", () => {
		expect(projectDir("/c", "/Users/me/Projets/Audits-test/post.it")).toBe(
			"/c/projects/-Users-me-Projets-Audits-test-post-it",
		);
	});

	test("splits the task's Claude Code sessions by step, subagents included", () => {
		const { root, moveTo, task } = j3();
		moveTo("build", {
			created_at: "2026-01-01T10:00:00.000Z",
			history: [
				{ at: "2026-01-01T10:10:00.000Z", step: "spec", outcome: "ok" },
				{
					at: "2026-01-01T10:20:00.000Z",
					step: "spec-validation",
					outcome: "approve",
				},
			],
		});
		const claude = tmp();
		const dir = projectDir(claude, root);
		writeTree(dir, {
			"s1.jsonl": [
				line({ type: "user", message: { content: "task: feat/x" } }),
				assistant("2026-01-01T09:00:00.000Z", "m0", "claude-opus-5-5", {
					output_tokens: 1_000_000,
				}),
				assistant("2026-01-01T10:05:00.000Z", "m1", "claude-opus-5-5", {
					input_tokens: 1_000_000,
					output_tokens: 50_000,
				}),
				// the same response, written again with its final usage
				assistant("2026-01-01T10:05:01.000Z", "m1", "claude-opus-5-5", {
					input_tokens: 1_000_000,
					output_tokens: 100_000,
				}),
				assistant("2026-01-01T10:15:00.000Z", "m2", "claude-opus-5-5", {
					cache_read_input_tokens: 1_000_000,
					cache_creation: { ephemeral_1h_input_tokens: 1_000_000 },
				}),
				assistant("2026-01-01T10:16:00.000Z", "m3", "claude-unknown", {
					output_tokens: 5,
				}),
			].join("\n"),
			"s1/subagents/agent-a.jsonl": assistant(
				"2026-01-01T10:25:00.000Z",
				"m4",
				"claude-sonnet-5-5",
				{ output_tokens: 1_000_000 },
			),
			"other.jsonl": [
				line({ type: "user", message: { content: "task: feat/other" } }),
				assistant("2026-01-01T10:05:00.000Z", "m9", "claude-opus-5-5", {
					output_tokens: 1_000_000,
				}),
			].join("\n"),
		});
		const cost = taskCost(claude, task());
		expect(cost.steps.map((s) => [s.step, Number(s.cost.toFixed(2))])).toEqual([
			["spec", 6],
			["spec-validation", 8.2],
			["build", 10],
		]);
		expect(cost.total).toBeCloseTo(24.2);
		expect(cost.unpriced).toBe(1);
		expect(cost.sessions).toBe(1);
		expect(cost.steps[0]?.tokens).toEqual({
			input: 1_000_000,
			output: 100_000,
			cache_read: 0,
			cache_write: 0,
		});
	});

	test("no transcript: zero, without failing", () => {
		const { task } = j3();
		const cost = taskCost(join(tmp(), "nothing"), task());
		expect(cost.total).toBe(0);
		expect(cost.steps).toEqual([]);
	});

	test("skips transcripts last written before the task started, without reading them", () => {
		const { root, moveTo, task } = j3();
		moveTo("build", { created_at: "2026-01-01T10:00:00.000Z", history: [] });
		const claude = tmp();
		const dir = projectDir(claude, root);
		const transcript = [
			line({ type: "user", message: { content: "task: feat/x" } }),
			assistant("2026-01-01T10:05:00.000Z", "m1", "claude-opus-5-5", {
				output_tokens: 1_000_000,
			}),
		].join("\n");
		writeTree(dir, { "old.jsonl": transcript, "new.jsonl": transcript });
		const before = new Date("2025-12-31T00:00:00Z");
		utimesSync(join(dir, "old.jsonl"), before, before);
		const cost = taskCost(claude, task());
		expect(cost.sessions).toBe(1);
		expect(cost.total).toBeCloseTo(20);
	});
});
