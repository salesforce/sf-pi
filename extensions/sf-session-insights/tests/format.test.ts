/* SPDX-License-Identifier: Apache-2.0 */
/** Behavior Proof for the plain-text report. */
import { describe, expect, it } from "vitest";
import { summarizeSessionTokens } from "../lib/aggregate.ts";
import { formatSessionTokenInsights } from "../lib/format.ts";
import { assistant, overheadEntry, toolResult, usage, userMessage } from "./helpers.ts";

function sampleBranch(): unknown[] {
  return [
    userMessage(),
    assistant(usage({ input: 100, output: 50, cacheRead: 800, cacheWrite: 50 }), [
      { id: "c1", name: "read" },
    ]),
    toolResult("c1", { usage: usage({ input: 2_000, output: 500 }) }),
    assistant(usage({ output: 100 })),
    overheadEntry("compaction", usage({ input: 100 })),
  ];
}

describe("formatSessionTokenInsights", () => {
  it("says so when the branch is empty", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens([]));
    expect(text).toContain("current branch, local only");
    expect(text).toContain("No entries yet.");
  });

  it("says so when nothing reported usage", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens([userMessage()]));
    expect(text).toContain("No usage recorded yet.");
  });

  it("shows the composition as shares of the provider-reported total", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()));
    // total = 1000 + 100 + 100 = 1200
    expect(text).toContain("Tokens: 1.2K total");
    expect(text).toContain("input 16.7%");
    expect(text).toContain("output 12.5%");
    expect(text).toContain("cache read 66.7%");
    expect(text).toContain("cache write 4.2%");
  });

  it("shows the cache-read ratio of input-side tokens", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()));
    // 800 / (200 input + 800 cacheRead + 50 cacheWrite)
    expect(text).toContain("Cache read: 76.2% of input-side tokens");
  });

  it("shows where the tokens went, and the tool table with its caveat", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()));
    expect(text).toContain("tool-attributed 83.3%");
    expect(text).toContain("unattributed 8.3%");
    expect(text).toContain("session overhead 8.3%");
    expect(text).toContain("attribution convention, not usage by the tool");
    expect(text).toContain("read: 1 calls, 0 errors, 83.3%");
  });

  it("reports nested tokens as a lower bound outside the total", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()));
    expect(text).toContain("Nested tool-model tokens: 2.5K");
    expect(text).toContain("lower bound");
    expect(text).toContain("not included above");
  });

  it("omits the nested line when no tool reported usage", () => {
    const text = formatSessionTokenInsights(
      summarizeSessionTokens([assistant(usage({ input: 10 }))]),
    );
    expect(text).not.toContain("Nested");
  });

  it("reports skipped usage only when something was skipped", () => {
    const clean = formatSessionTokenInsights(
      summarizeSessionTokens([assistant(usage({ input: 10 }))]),
    );
    expect(clean).not.toContain("Skipped");
    const dirty = formatSessionTokenInsights(
      summarizeSessionTokens([assistant(usage({ input: 10 })), assistant("bad")]),
    );
    expect(dirty).toContain("Skipped: 1 usage record");
  });

  it("never shows cost and states that cost is not estimated", () => {
    const text = formatSessionTokenInsights(
      summarizeSessionTokens([assistant(usage({ input: 10, cost: 12.5 }))]),
    );
    expect(text).not.toContain("12.5");
    expect(text).toContain("Cost is not estimated");
  });

  it("lists other and unrecognized tools as separate rows", () => {
    const entries: unknown[] = [];
    for (let index = 0; index < 10; index += 1) {
      entries.push(
        assistant(usage({ input: 100 - index }), [{ id: `c${index}`, name: `tool_${index}` }]),
        toolResult(`c${index}`),
      );
    }
    entries.push(
      assistant(usage({ input: 5 }), [{ id: "bad", name: "made_up" }]),
      toolResult("bad", { isError: true }),
    );
    const text = formatSessionTokenInsights(summarizeSessionTokens(entries));
    expect(text).toContain("other: 2 calls");
    expect(text).toContain("(unrecognized tools): 1 calls, 1 errors");
    expect(text).not.toContain("made_up");
  });

  it("adds the monthly spend as a separate, labelled scope", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()), {
      spend: 12.345,
      maxBudget: 100,
    });
    expect(text).toContain("Month (gateway, all sessions): $12.35 of $100.00 budget");
    expect(text).toContain("different scope");
  });

  it("does not relate monthly spend to session tokens", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()), {
      spend: 12,
      maxBudget: 100,
    });
    expect(text).not.toMatch(/per token|per session|this session cost/i);
  });

  it("omits the month line without a spend figure", () => {
    const text = formatSessionTokenInsights(summarizeSessionTokens(sampleBranch()), null);
    expect(text).not.toContain("Month");
  });

  it("never prints undefined or NaN", () => {
    for (const branch of [[], [userMessage()], sampleBranch()]) {
      const text = formatSessionTokenInsights(summarizeSessionTokens(branch), {
        spend: 1,
        maxBudget: 0,
      });
      expect(text).not.toMatch(/undefined|NaN|Infinity/);
    }
  });
});
