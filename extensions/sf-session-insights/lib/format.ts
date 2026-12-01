/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Plain-text report for `/sf-session-insights`.
 *
 * Built only from numbers, fixed labels, and tool names that passed the
 * display rule in `aggregate.ts`. It never contains a path, an id, a time, or
 * content from the session. Shares are relative to the provider-reported
 * total. Cost is deliberately not shown or estimated.
 */
import type { SessionTokenInsights, ToolTokenStat } from "./aggregate.ts";

/** Cached monthly gateway spend: a different scope than the session figures. */
export interface MonthlySpendView {
  spend: number;
  maxBudget: number;
}

const TITLE = "Session token insights (current branch, local only)";

export function formatSessionTokenInsights(
  insights: SessionTokenInsights,
  monthly?: MonthlySpendView | null,
): string {
  const lines: string[] = [TITLE];

  if (insights.status === "empty") {
    lines.push("No entries yet.");
  } else if (insights.status === "no-usage") {
    lines.push("No usage recorded yet.");
  } else {
    appendSessionLines(lines, insights);
  }

  if (monthly) {
    lines.push(
      `Month (gateway, all sessions): ${money(monthly.spend)} of ${money(monthly.maxBudget)} budget (cached; a different scope than the session figures above)`,
    );
  }
  if (insights.status === "ok") lines.push("Cost is not estimated.");
  return lines.join("\n");
}

function appendSessionLines(lines: string[], insights: SessionTokenInsights): void {
  const { tokens } = insights;
  const total = tokens.total;
  lines.push(
    `Tokens: ${compact(total)} total — input ${share(tokens.input, total)}, output ${share(tokens.output, total)}, cache read ${share(tokens.cacheRead, total)}, cache write ${share(tokens.cacheWrite, total)}`,
  );

  const inputSide = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  if (inputSide > 0) {
    lines.push(
      `Cache read: ${share(tokens.cacheRead, inputSide)} of input-side tokens (input + cache read + cache write)`,
    );
  }

  lines.push(
    `Where it went (share of total): tool-attributed ${share(insights.attributedTokens, total)}, unattributed ${share(insights.unattributedTokens, total)}, session overhead ${share(insights.overheadTokens, total)}`,
  );

  lines.push(
    `By tool (calls, errors, share of total; attribution convention, not usage by the tool): ${insights.toolCallCount} calls`,
  );
  const rows: ToolTokenStat[] = [
    ...insights.tools,
    ...(insights.otherTools ? [insights.otherTools] : []),
    ...(insights.unrecognizedTools ? [insights.unrecognizedTools] : []),
  ];
  for (const row of rows) {
    lines.push(
      `  ${row.name}: ${row.calls} calls, ${row.errors} errors, ${share(row.tokens, total)}`,
    );
  }

  if (insights.nestedTokens > 0) {
    lines.push(
      `Nested tool-model tokens: ${compact(insights.nestedTokens)} (lower bound from ${insights.nestedResultCount} tool result${insights.nestedResultCount === 1 ? "" : "s"} that reported usage; not included above)`,
    );
  }
  if (insights.skippedUsageCount > 0) {
    lines.push(
      `Skipped: ${insights.skippedUsageCount} usage record${insights.skippedUsageCount === 1 ? "" : "s"} that failed validation.`,
    );
  }
}

function share(part: number, total: number): string {
  if (!(total > 0)) return "-";
  return `${((part / total) * 100).toFixed(1)}%`;
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

function money(value: number): string {
  return `$${(Number.isFinite(value) ? value : 0).toFixed(2)}`;
}
