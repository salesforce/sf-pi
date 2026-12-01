/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Token aggregation over the current Pi session branch.
 *
 * This module is a pure function over entries that are already in memory. It
 * reads numeric usage fields, tool names, `isError` flags, and tool call ids
 * (to pair a call with its result). It never reads prompts, assistant text,
 * thinking, tool arguments, tool results, or bash commands, and it ignores
 * `cost`, so token figures do not depend on a provider reporting cost.
 *
 * Attribution convention (not usage by the tool): the whole usage of an
 * assistant message goes to the first tool call in that message, provided that
 * call has a matching result and has not already received another message's
 * usage. Everything else lands in a separate bucket, so the three buckets add
 * up to the provider-reported total:
 *
 *   attributed + unattributed + overhead === tokens.total
 *
 * Tool-result usage (subagent-style tools that run their own model calls) is
 * summed separately as nested tokens and is NOT part of `tokens.total`. It is a
 * lower bound, because a tool may not report usage at all.
 */

/** Tools shown before the rest are folded into `other`. */
export const MAX_DISPLAYED_TOOLS = 8;
export const OTHER_TOOLS_LABEL = "other";
/** Names that only ever failed, or that are not safe to display. */
export const UNRECOGNIZED_TOOLS_LABEL = "(unrecognized tools)";

/** Conservative display rule; covers built-in and MCP-style names. */
const DISPLAYABLE_TOOL_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,63}$/;

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export interface ToolTokenStat {
  name: string;
  calls: number;
  errors: number;
  tokens: number;
}

export interface SessionTokenInsights {
  /** `empty`: no entries. `no-usage`: entries exist but nothing reported usage. */
  status: "empty" | "no-usage" | "ok";
  /** Main-model usage: attributed + unattributed + overhead. Excludes nested. */
  tokens: TokenUsage;
  attributedTokens: number;
  unattributedTokens: number;
  /** Compaction, branch summary and `usage` entries. */
  overheadTokens: number;
  /** Usage reported by tool results. A lower bound; not part of `tokens`. */
  nestedTokens: number;
  /** Tool results that reported usage. */
  nestedResultCount: number;
  /** Usage objects that failed validation and were left out. */
  skippedUsageCount: number;
  /** Tool calls that have a matching result. */
  toolCallCount: number;
  tools: ToolTokenStat[];
  otherTools?: ToolTokenStat;
  unrecognizedTools?: ToolTokenStat;
}

interface AssistantTurn {
  usage?: TokenUsage;
  /** Id of the first toolCall block, when that block is well-formed. */
  firstCallId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Pi `Usage` to token counts. `reasoning` is already part of `output` and
 * `cacheWrite1h` is part of `cacheWrite`, so neither is added. `cost` is ignored.
 */
export function parseUsage(value: unknown): TokenUsage | undefined {
  if (!isRecord(value)) return undefined;
  const { input, output, cacheRead, cacheWrite, totalTokens } = value;
  if (
    !isTokenCount(input) ||
    !isTokenCount(output) ||
    !isTokenCount(cacheRead) ||
    !isTokenCount(cacheWrite) ||
    !isTokenCount(totalTokens)
  ) {
    return undefined;
  }
  return { input, output, cacheRead, cacheWrite, total: totalTokens };
}

function addUsage(target: TokenUsage, usage: TokenUsage): void {
  target.input += usage.input;
  target.output += usage.output;
  target.cacheRead += usage.cacheRead;
  target.cacheWrite += usage.cacheWrite;
  target.total += usage.total;
}

export function isDisplayableToolName(name: string): boolean {
  return DISPLAYABLE_TOOL_NAME.test(name);
}

export function summarizeSessionTokens(branch: readonly unknown[]): SessionTokenInsights {
  const tokens: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  if (branch.length === 0) return finish("empty", tokens, emptyBuckets());

  const turns: AssistantTurn[] = [];
  const callNames = new Map<string, string>();
  const resultErrors = new Map<string, boolean>();
  let overheadTokens = 0;
  let nestedTokens = 0;
  let nestedResultCount = 0;
  let skippedUsageCount = 0;

  for (const entry of branch) {
    if (!isRecord(entry)) continue;

    if (entry.type === "message" && isRecord(entry.message)) {
      const message = entry.message;
      if (message.role === "assistant") {
        const usage = parseUsage(message.usage);
        if (!usage) skippedUsageCount += 1;
        const turn: AssistantTurn = usage ? { usage } : {};
        let firstSeen = false;
        if (Array.isArray(message.content)) {
          for (const block of message.content) {
            if (!isRecord(block) || block.type !== "toolCall") continue;
            const valid = typeof block.id === "string" && typeof block.name === "string";
            if (!firstSeen) {
              firstSeen = true;
              if (valid) turn.firstCallId = block.id as string;
            }
            if (valid && !callNames.has(block.id as string)) {
              callNames.set(block.id as string, block.name as string);
            }
          }
        }
        turns.push(turn);
      } else if (message.role === "toolResult") {
        if (typeof message.toolCallId === "string" && !resultErrors.has(message.toolCallId)) {
          resultErrors.set(message.toolCallId, message.isError === true);
        }
        if (message.usage !== undefined) {
          const nested = parseUsage(message.usage);
          if (nested) {
            nestedTokens += nested.total;
            nestedResultCount += 1;
          } else {
            skippedUsageCount += 1;
          }
        }
      }
      continue;
    }

    if (entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary") {
      // `usage` entries always carry usage; compaction and branch summaries only sometimes.
      if (entry.type !== "usage" && entry.usage === undefined) continue;
      const usage = parseUsage(entry.usage);
      if (usage) {
        addUsage(tokens, usage);
        overheadTokens += usage.total;
      } else {
        skippedUsageCount += 1;
      }
    }
  }

  // One fact per call that has both a call block and a result.
  const stats = new Map<string, ToolTokenStat>();
  const succeeded = new Set<string>();
  const statFor = (id: string): ToolTokenStat | undefined => {
    const name = callNames.get(id);
    if (name === undefined || !resultErrors.has(id)) return undefined;
    let stat = stats.get(name);
    if (!stat) {
      stat = { name, calls: 0, errors: 0, tokens: 0 };
      stats.set(name, stat);
    }
    return stat;
  };
  let toolCallCount = 0;
  for (const [id, name] of callNames) {
    const stat = statFor(id);
    if (!stat) continue;
    toolCallCount += 1;
    stat.calls += 1;
    if (resultErrors.get(id)) stat.errors += 1;
    else succeeded.add(name);
  }

  let attributedTokens = 0;
  let unattributedTokens = 0;
  const attributedIds = new Set<string>();
  for (const turn of turns) {
    if (!turn.usage) continue;
    addUsage(tokens, turn.usage);
    const stat =
      turn.firstCallId !== undefined && !attributedIds.has(turn.firstCallId)
        ? statFor(turn.firstCallId)
        : undefined;
    if (stat && turn.firstCallId !== undefined) {
      attributedIds.add(turn.firstCallId);
      stat.tokens += turn.usage.total;
      attributedTokens += turn.usage.total;
    } else {
      unattributedTokens += turn.usage.total;
    }
  }

  const recognized: ToolTokenStat[] = [];
  const unrecognized: ToolTokenStat[] = [];
  for (const stat of stats.values()) {
    (succeeded.has(stat.name) && isDisplayableToolName(stat.name) ? recognized : unrecognized).push(
      stat,
    );
  }
  recognized.sort(
    (a, b) => b.tokens - a.tokens || b.calls - a.calls || a.name.localeCompare(b.name),
  );

  const rest = recognized.slice(MAX_DISPLAYED_TOOLS);
  const buckets = {
    attributedTokens,
    unattributedTokens,
    overheadTokens,
    nestedTokens,
    nestedResultCount,
    skippedUsageCount,
    toolCallCount,
    tools: recognized.slice(0, MAX_DISPLAYED_TOOLS),
    ...(rest.length > 0 ? { otherTools: fold(OTHER_TOOLS_LABEL, rest) } : {}),
    ...(unrecognized.length > 0
      ? { unrecognizedTools: fold(UNRECOGNIZED_TOOLS_LABEL, unrecognized) }
      : {}),
  };
  const hasAnything = tokens.total > 0 || toolCallCount > 0 || nestedTokens > 0;
  return finish(hasAnything ? "ok" : "no-usage", tokens, buckets);
}

type Buckets = Omit<SessionTokenInsights, "status" | "tokens">;

function emptyBuckets(): Buckets {
  return {
    attributedTokens: 0,
    unattributedTokens: 0,
    overheadTokens: 0,
    nestedTokens: 0,
    nestedResultCount: 0,
    skippedUsageCount: 0,
    toolCallCount: 0,
    tools: [],
  };
}

function finish(
  status: SessionTokenInsights["status"],
  tokens: TokenUsage,
  buckets: Buckets,
): SessionTokenInsights {
  return { status, tokens, ...buckets };
}

function fold(name: string, stats: ToolTokenStat[]): ToolTokenStat {
  return stats.reduce<ToolTokenStat>(
    (folded, stat) => ({
      name,
      calls: folded.calls + stat.calls,
      errors: folded.errors + stat.errors,
      tokens: folded.tokens + stat.tokens,
    }),
    { name, calls: 0, errors: 0, tokens: 0 },
  );
}
