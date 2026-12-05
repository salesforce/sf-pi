/* SPDX-License-Identifier: Apache-2.0 */
/**
 * sf-session-insights behavior contract
 *
 * - Enabled by default, but silent until the user asks for the report.
 * - Runs only when the user asks for the report. It registers no tools, no
 *   lifecycle event handlers, no timers, and no status items. The only event-bus
 *   subscription answers the SF Pi Manager's action discovery.
 * - Reports on the current session branch only, from entries already in memory:
 *   token composition, per-tool token share (an attribution convention), and
 *   nested tool-model usage (a lower bound).
 * - For gateway users it adds the cached monthly spend from the shared store, as a
 *   separate scope. It never refreshes that cache, so it makes no network request.
 * - It never reads prompts, assistant text, thinking, tool arguments or results,
 *   or bash commands, and it never persists or sends anything to the model.
 *
 * Behavior matrix:
 *
 *   Command                          | Result
 *   ---------------------------------|---------------------------------------------
 *   /sf-session-insights (UI)        | Open this extension's SF Pi Manager page
 *   /sf-session-insights (headless)  | Print the report as plain text
 *   /sf-session-insights report      | Show the report (popup in the TUI, notify in
 *                                    | RPC, plain stdout when headless)
 *   /sf-session-insights help        | Show command usage
 *   Manager > Show report            | Same as `report`
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import {
  getFirstTokenCompletionsFromActions,
  type SfPiCommandAction,
} from "../../lib/common/command-actions.ts";
import { openInfoPanel } from "../../lib/common/info-panel.ts";
import { registerManagerDetailActions } from "../../lib/common/manager-actions.ts";
import { openExtensionInManager } from "../../lib/common/manager-deep-link.ts";
import { getMonthlyUsageState } from "../../lib/common/monthly-usage/store.ts";
import { requirePiVersion } from "../../lib/common/pi-compat.ts";
import { withSafeCommandHandler } from "../../lib/common/safe-command-handler.ts";
import { summarizeSessionTokens } from "./lib/aggregate.ts";
import { formatSessionTokenInsights, type MonthlySpendView } from "./lib/format.ts";

const COMMAND_NAME = "sf-session-insights";
type SfSessionInsightsAction = "report" | "help";

const SF_SESSION_INSIGHTS_ACTIONS: SfPiCommandAction<SfSessionInsightsAction>[] = [
  {
    value: "report",
    label: "Show report",
    description: "Token composition, per-tool share, and nested usage for this session branch.",
    group: "Report",
  },
  {
    value: "help",
    label: "Show help",
    description: "Print command usage.",
    group: "Reference",
  },
];

export default function (pi: ExtensionAPI) {
  if (!requirePiVersion(pi, "sf-session-insights")) return;

  pi.registerCommand(COMMAND_NAME, {
    description: "Session token insights — composition, per-tool share, nested usage",
    getArgumentCompletions: (prefix: string) =>
      getFirstTokenCompletionsFromActions(SF_SESSION_INSIGHTS_ACTIONS, prefix),
    handler: async (args, ctx) => {
      await withSafeCommandHandler(ctx, COMMAND_NAME, async () => {
        const sub = (args ?? "").trim().toLowerCase();
        if (sub === "" && ctx.hasUI) {
          await openInManager(pi, ctx);
          return;
        }
        if (sub === "" || sub === "report") {
          await showReport(ctx);
          return;
        }
        if (sub === "help") {
          await openInfoPanel(ctx, { title: "SF Session Insights", body: HELP_TEXT });
          return;
        }
        await openInfoPanel(ctx, {
          title: "SF Session Insights",
          body: `Unknown /${COMMAND_NAME} subcommand: ${sub}`,
          severity: "warning",
        });
      });
    },
  });

  registerManagerDetailActions(pi, COMMAND_NAME, [
    {
      id: "report",
      label: "Show report",
      description: "Token composition, per-tool share, and nested usage for this session branch.",
      group: "Report",
      run: (ctx) => showReport(ctx),
    },
  ]);
}

const HELP_TEXT = [
  "Commands:",
  `  /${COMMAND_NAME}          Open this extension in the SF Pi Manager (prints the report when headless)`,
  `  /${COMMAND_NAME} report   Show token insights for the current session branch`,
  `  /${COMMAND_NAME} help     Print this help`,
  "",
  "Reads only usage numbers and tool names from the current branch, in memory.",
  "Nothing is stored or sent, and cost is not estimated.",
].join("\n");

async function openInManager(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const opened = await openExtensionInManager(pi, ctx, {
    extensionId: COMMAND_NAME,
    view: "detail",
  });
  if (!opened) {
    ctx.ui.notify(
      `SF Pi Manager is unavailable. Try /sf-pi open ${COMMAND_NAME}, or /${COMMAND_NAME} report.`,
      "warning",
    );
  }
}

async function showReport(ctx: ExtensionCommandContext): Promise<void> {
  if (typeof ctx.sessionManager?.getBranch !== "function") {
    await openInfoPanel(ctx, {
      title: "SF Session Insights",
      body: "Session data is not available in this mode.",
      severity: "warning",
    });
    return;
  }
  // Capture the branch synchronously, before any await, so entries the agent
  // appends meanwhile cannot change what this report describes.
  const branch = ctx.sessionManager.getBranch();
  const insights = summarizeSessionTokens(branch);
  await openInfoPanel(ctx, {
    title: "SF Session Insights",
    body: formatSessionTokenInsights(insights, readMonthlySpend()),
  });
}

/** Cached gateway spend, only when the shared store holds a clean value. */
function readMonthlySpend(): MonthlySpendView | null {
  const monthly = getMonthlyUsageState().monthlyUsage;
  if (!monthly || monthly.error) return null;
  if (!Number.isFinite(monthly.spend) || !Number.isFinite(monthly.maxBudget)) return null;
  return { spend: monthly.spend, maxBudget: monthly.maxBudget };
}
