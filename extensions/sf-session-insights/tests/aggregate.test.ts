/* SPDX-License-Identifier: Apache-2.0 */
/** Behavior Proof for the token aggregation seam (pure function over branch entries). */
import { describe, expect, it } from "vitest";
import { summarizeSessionTokens, MAX_DISPLAYED_TOOLS } from "../lib/aggregate.ts";
import { assistant, overheadEntry, toolResult, usage, userMessage } from "./helpers.ts";

describe("summarizeSessionTokens", () => {
  it("reports an empty branch as empty", () => {
    expect(summarizeSessionTokens([]).status).toBe("empty");
  });

  it("reports a branch with entries but no usage as no-usage", () => {
    const result = summarizeSessionTokens([userMessage()]);
    expect(result.status).toBe("no-usage");
    expect(result.tokens.total).toBe(0);
  });

  it("sums the token composition from provider-reported usage", () => {
    const result = summarizeSessionTokens([
      userMessage(),
      assistant(usage({ input: 10, output: 5, cacheRead: 80, cacheWrite: 5 })),
      assistant(usage({ input: 20, output: 10, cacheRead: 160, cacheWrite: 10 })),
    ]);
    expect(result.tokens).toEqual({
      input: 30,
      output: 15,
      cacheRead: 240,
      cacheWrite: 15,
      total: 300,
    });
  });

  it("uses the provider-reported total even when the parts do not add up", () => {
    const result = summarizeSessionTokens([assistant(usage({ input: 10, output: 5, total: 40 }))]);
    expect(result.tokens.total).toBe(40);
  });

  it("counts usage that has no cost object (token figures never depend on cost)", () => {
    const result = summarizeSessionTokens([assistant(usage({ input: 7, output: 3 }))]);
    expect(result.tokens.total).toBe(10);
    expect(result.skippedUsageCount).toBe(0);
  });

  it("gives the whole message usage to the first tool call and 0 to its siblings", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 100 }), [
        { id: "call-a", name: "read" },
        { id: "call-b", name: "grep" },
      ]),
      toolResult("call-a"),
      toolResult("call-b"),
    ]);
    const byName = Object.fromEntries(result.tools.map((tool) => [tool.name, tool]));
    expect(byName.read).toMatchObject({ calls: 1, errors: 0, tokens: 100 });
    expect(byName.grep).toMatchObject({ calls: 1, errors: 0, tokens: 0 });
    expect(result.attributedTokens).toBe(100);
  });

  it("puts assistant messages without a tool call into the unattributed bucket", () => {
    const result = summarizeSessionTokens([assistant(usage({ input: 50 }))]);
    expect(result.unattributedTokens).toBe(50);
    expect(result.attributedTokens).toBe(0);
  });

  it("keeps compaction, branch summary and usage entries as overhead", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 })),
      overheadEntry("compaction", usage({ input: 5 })),
      overheadEntry("branch_summary", usage({ output: 3 })),
      overheadEntry("usage", usage({ cacheWrite: 2 })),
      overheadEntry("compaction", undefined),
    ]);
    expect(result.overheadTokens).toBe(10);
    expect(result.tokens.total).toBe(20);
  });

  it("makes the three buckets add up to the total", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 40 }), [{ id: "c1", name: "read" }]),
      toolResult("c1"),
      assistant(usage({ output: 25 })),
      overheadEntry("compaction", usage({ input: 5 })),
    ]);
    expect(result.attributedTokens + result.unattributedTokens + result.overheadTokens).toBe(
      result.tokens.total,
    );
    expect(result.tokens.total).toBe(70);
  });

  it("reports tool-result usage as nested tokens outside the main total", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "c1", name: "subagent" }]),
      toolResult("c1", { usage: usage({ input: 500, output: 100 }) }),
      assistant(usage({ input: 10 }), [{ id: "c2", name: "subagent" }]),
      toolResult("c2"),
    ]);
    expect(result.nestedTokens).toBe(600);
    expect(result.nestedResultCount).toBe(1);
    expect(result.tokens.total).toBe(20);
  });

  it("counts calls and errors per tool from matched call/result pairs", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "c1", name: "bash" }]),
      toolResult("c1", { isError: true }),
      assistant(usage({ input: 10 }), [{ id: "c2", name: "bash" }]),
      toolResult("c2"),
    ]);
    expect(result.tools).toEqual([{ name: "bash", calls: 2, errors: 1, tokens: 20 }]);
    expect(result.toolCallCount).toBe(2);
  });

  it("does not count a tool call that never got a result, and leaves its usage unattributed", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 30 }), [{ id: "c1", name: "read" }]),
    ]);
    expect(result.toolCallCount).toBe(0);
    expect(result.unattributedTokens).toBe(30);
  });

  it("lets a later turn that reuses a call id fall into unattributed", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "dup", name: "read" }]),
      assistant(usage({ input: 99 }), [{ id: "dup", name: "read" }]),
      toolResult("dup"),
    ]);
    expect(result.attributedTokens).toBe(10);
    expect(result.unattributedTokens).toBe(99);
  });

  it("accepts tool call ids that contain a pipe", () => {
    const id = "call_abc123|fc_def456";
    const result = summarizeSessionTokens([
      assistant(usage({ input: 12 }), [{ id, name: "read" }]),
      toolResult(id),
    ]);
    expect(result.tools).toEqual([{ name: "read", calls: 1, errors: 0, tokens: 12 }]);
  });

  it("skips malformed usage and counts it", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 })),
      assistant({ input: -1, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }),
      assistant({ input: 1.5, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 1 }),
      assistant({ input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }),
      assistant("not usage"),
    ]);
    expect(result.tokens.total).toBe(10);
    expect(result.skippedUsageCount).toBe(4);
  });

  it("shows a tool name only if one of its calls succeeded", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "c1", name: "read" }]),
      toolResult("c1"),
      assistant(usage({ input: 20 }), [{ id: "c2", name: "invented_tool_name" }]),
      toolResult("c2", { isError: true }),
    ]);
    expect(result.tools.map((tool) => tool.name)).toEqual(["read"]);
    expect(result.unrecognizedTools).toEqual({
      name: "(unrecognized tools)",
      calls: 1,
      errors: 1,
      tokens: 20,
    });
  });

  it("treats names with unsafe characters as unrecognized even when they succeeded", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "c1", name: "../etc/passwd" }]),
      toolResult("c1"),
      assistant(usage({ input: 10 }), [{ id: "c2", name: "x".repeat(200) }]),
      toolResult("c2"),
    ]);
    expect(result.tools).toEqual([]);
    expect(result.unrecognizedTools).toMatchObject({ calls: 2, tokens: 20 });
  });

  it("accepts MCP-style tool names", () => {
    const result = summarizeSessionTokens([
      assistant(usage({ input: 10 }), [{ id: "c1", name: "mcp__server-1__list.items" }]),
      toolResult("c1"),
    ]);
    expect(result.tools.map((tool) => tool.name)).toEqual(["mcp__server-1__list.items"]);
  });

  it("sorts by tokens, then calls, then name, and folds the rest into other", () => {
    const entries: unknown[] = [];
    for (let index = 0; index < MAX_DISPLAYED_TOOLS + 3; index += 1) {
      const id = `c${index}`;
      entries.push(
        assistant(usage({ input: 100 - index }), [{ id, name: `tool_${index}` }]),
        toolResult(id),
      );
    }
    const result = summarizeSessionTokens(entries);
    expect(result.tools).toHaveLength(MAX_DISPLAYED_TOOLS);
    expect(result.tools[0]?.name).toBe("tool_0");
    expect(result.otherTools).toMatchObject({ name: "other", calls: 3 });
    const shown = result.tools.reduce((sum, tool) => sum + tool.tokens, 0);
    expect(shown + (result.otherTools?.tokens ?? 0)).toBe(result.attributedTokens);
  });

  it("does not modify its input", () => {
    const entries = Object.freeze([
      Object.freeze(userMessage()),
      Object.freeze(assistant(usage({ input: 5 }), [{ id: "c1", name: "read" }])),
      Object.freeze(toolResult("c1")),
    ]);
    expect(() => summarizeSessionTokens(entries)).not.toThrow();
  });

  it("ignores entries and messages with unexpected shapes", () => {
    const result = summarizeSessionTokens([
      null,
      42,
      "string",
      { type: "message" },
      { type: "message", message: null },
      { type: "message", message: { role: "assistant" } },
      assistant(usage({ input: 4 })),
    ]);
    expect(result.tokens.total).toBe(4);
  });
});
