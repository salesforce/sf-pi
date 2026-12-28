/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Plain-text report for `/sf-session-insights`.
 *
 * Built only from numbers, fixed labels, and tool names that passed the
 * display rule in `aggregate.ts`. It never contains a path, an id, a time, or
 * content from the session. Shares are relative to the provider-reported
 * total. Pi's `/session` already reports token composition, the cache hit
 * rate, and cost, so this report shows only what it adds: where the tokens
 * went, by tool, and nested tool-model usage.
 */
import type { SessionTokenInsights, ToolTokenStat } from "./aggregate.ts";

const TITLE = "Session token insights (current branch, local only)";

export function formatSessionTokenInsights(insights: SessionTokenInsights): string {
  const lines: string[] = [TITLE];

  if (insights.status === "empty") {
    lines.push("No entries yet.");
  } else if (insights.status === "no-usage") {
    lines.push("No usage recorded yet.");
  } else {
    appendSessionLines(lines, insights);
  }
  return lines.join("\n");
}

function appendSessionLines(lines: string[], insights: SessionTokenInsights): void {
  const total = insights.tokens.total;
  lines.push(`Tokens: ${compact(total)} total (composition, cache, and cost: /session)`);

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
