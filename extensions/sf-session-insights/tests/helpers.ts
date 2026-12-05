/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Synthetic Pi session entries for Behavior Proofs. Every value is invented;
 * nothing here comes from a real session.
 */

export interface UsageSeed {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  /** Provider-reported total. Defaults to the sum of the four parts. */
  total?: number;
  /** Include a `cost` object (real gateway sessions report 0). Omit to leave it out. */
  cost?: number;
}

export function usage(seed: UsageSeed = {}): Record<string, unknown> {
  const input = seed.input ?? 0;
  const output = seed.output ?? 0;
  const cacheRead = seed.cacheRead ?? 0;
  const cacheWrite = seed.cacheWrite ?? 0;
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: seed.total ?? input + output + cacheRead + cacheWrite,
    ...(seed.cost === undefined ? {} : { cost: { total: seed.cost } }),
  };
}

export interface ToolCallSeed {
  id: string;
  name: string;
  /** Sensitive argument value; must never be read or shown. */
  args?: Record<string, unknown>;
}

let entryCounter = 0;
function nextId(): string {
  entryCounter += 1;
  return `entry-${entryCounter}`;
}

export function assistant(
  usageValue: unknown,
  calls: ToolCallSeed[] = [],
  text = "assistant text",
): Record<string, unknown> {
  return {
    type: "message",
    id: nextId(),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "private thinking" },
        { type: "text", text },
        ...calls.map((call) => ({
          type: "toolCall",
          id: call.id,
          name: call.name,
          arguments: call.args ?? {},
        })),
      ],
      usage: usageValue,
    },
  };
}

export function toolResult(
  toolCallId: string,
  options: { isError?: boolean; usage?: unknown; text?: string } = {},
): Record<string, unknown> {
  return {
    type: "message",
    id: nextId(),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: {
      role: "toolResult",
      toolCallId,
      toolName: "ignored-by-design",
      content: [{ type: "text", text: options.text ?? "tool output" }],
      isError: options.isError ?? false,
      ...(options.usage === undefined ? {} : { usage: options.usage }),
    },
  };
}

export function userMessage(text = "user prompt"): Record<string, unknown> {
  return {
    type: "message",
    id: nextId(),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    message: { role: "user", content: [{ type: "text", text }] },
  };
}

export function overheadEntry(
  type: "usage" | "compaction" | "branch_summary",
  usageValue: unknown,
): Record<string, unknown> {
  return {
    type,
    id: nextId(),
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    summary: "private summary",
    ...(usageValue === undefined ? {} : { usage: usageValue }),
  };
}
