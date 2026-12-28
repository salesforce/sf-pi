/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Human-in-the-loop confirmation for sf-guardrail.
 *
 * Single shared primitive modeled on sf-slack/recipient-confirm.ts:
 *   - Interactive mode → ctx.ui.select with two or three options:
 *       • Allow once
 *       • Allow for this session  (persisted via pi.appendEntry, when allowed)
 *       • Block
 *     Timeout equals block.
 *   - Operator auto-approve mode → env-only process opt-in allows confirm-class
 *     decisions with audit in both interactive and headless sessions.
 *   - Headless mode → env escape hatch allows pass-through with an audit
 *     warning; otherwise block. Never fail-open silently.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type ConfirmResult =
  | { outcome: "allow_once" }
  | { outcome: "allow_session" }
  | { outcome: "operator_auto_approve" }
  | { outcome: "block"; reason: string }
  | { outcome: "timeout"; reason: string }
  | { outcome: "cancel"; reason: string }
  | { outcome: "headless_pass" }
  | { outcome: "headless_block"; reason: string };

export interface ConfirmOptions {
  title: string;
  detail: string;
  timeoutMs: number;
  escapeHatchEnv: string;
  signal?: AbortSignal;
  allowSession?: boolean;
}

export const OPERATOR_AUTO_APPROVE_ENV = "SF_GUARDRAIL_OPERATOR_AUTO_APPROVE";
export const OPERATOR_AUTO_APPROVE_VALUE = "allow-confirm-actions-for-this-process";

const ALLOW_ONCE_LABEL = "Allow once";
const ALLOW_SESSION_LABEL = "Allow for this session";
const BLOCK_LABEL = "Block";

export async function confirmDecision(
  ctx: ExtensionContext,
  options: ConfirmOptions,
): Promise<ConfirmResult> {
  if (isOperatorAutoApproveEnabled()) {
    return { outcome: "operator_auto_approve" };
  }

  if (!ctx.hasUI) {
    const envValue = process.env[options.escapeHatchEnv];
    if (envValue && envValue !== "0" && envValue.toLowerCase() !== "false") {
      return { outcome: "headless_pass" };
    }
    return {
      outcome: "headless_block",
      reason:
        `${options.title}\n\n${options.detail}\n\n` +
        `Blocked by sf-guardrail in headless mode. Set ${options.escapeHatchEnv}=1 to opt in.`,
    };
  }

  const timeoutSeconds = Math.ceil(options.timeoutMs / 1000);
  const header = `${options.title}\n\n${options.detail}\n\nApproval timeout: ${timeoutSeconds}s.`;
  const startedAt = Date.now();
  ctx.ui.setStatus?.("sf-guardrail", `Approval required: ${options.title}`);
  ctx.ui.notify?.(`sf-guardrail approval required: ${options.title}`, "warning");

  try {
    const choices =
      options.allowSession === false
        ? [ALLOW_ONCE_LABEL, BLOCK_LABEL]
        : [ALLOW_ONCE_LABEL, ALLOW_SESSION_LABEL, BLOCK_LABEL];
    const picked = await ctx.ui.select(header, choices, {
      timeout: options.timeoutMs,
      signal: options.signal,
      // Terminals with program status show this as an approval, not a question.
      blockedKind: "permission",
    });

    if (picked === ALLOW_ONCE_LABEL) return { outcome: "allow_once" };
    if (picked === ALLOW_SESSION_LABEL) return { outcome: "allow_session" };
    if (picked === BLOCK_LABEL) {
      return { outcome: "block", reason: detailedBlockReason("Blocked by user", options) };
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed >= options.timeoutMs - 250) {
      return {
        outcome: "timeout",
        reason: detailedBlockReason(
          `Approval expired after ${timeoutSeconds}s with no response`,
          options,
        ),
      };
    }
    return {
      outcome: "cancel",
      reason: detailedBlockReason("Approval was cancelled", options),
    };
  } finally {
    ctx.ui.setStatus?.("sf-guardrail", undefined);
  }
}

export function isOperatorAutoApproveEnabled(): boolean {
  return process.env[OPERATOR_AUTO_APPROVE_ENV] === OPERATOR_AUTO_APPROVE_VALUE;
}

function detailedBlockReason(summary: string, options: ConfirmOptions): string {
  return `${summary} by sf-guardrail.\n\n${options.title}\n\n${options.detail}\n\nRun /sf-guardrail audit to inspect recent decisions, then retry if appropriate.`;
}
