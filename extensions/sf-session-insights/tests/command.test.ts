/* SPDX-License-Identifier: Apache-2.0 */
/** Behavior Proof for the `/sf-session-insights` command seam. */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectManagerDetailActions } from "../../../lib/common/manager-actions.ts";
import { SF_PI_MANAGER_OPEN_EVENT } from "../../../lib/common/manager-deep-link.ts";
import {
  __resetMonthlyUsageStoreForTests,
  setMonthlyUsageState,
  type GatewayMonthlyUsage,
} from "../../../lib/common/monthly-usage/store.ts";
import register from "../index.ts";
import { assistant, overheadEntry, toolResult, usage, userMessage } from "./helpers.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = path.resolve(HERE, "..");

const CANARIES = {
  prompt: "PROMPT_CANARY_7f3a",
  thinking: "THINKING_CANARY_7f3a",
  assistantText: "ASSISTANT_TEXT_CANARY_7f3a",
  toolArg: "TOOL_ARG_CANARY_7f3a",
  toolOutput: "TOOL_OUTPUT_CANARY_7f3a",
  bash: "BASH_CANARY_7f3a",
  cwd: "/canary-workspace/CWD_CANARY_7f3a",
  sessionId: "SESSION_ID_CANARY_7f3a",
  callId: "call_CALLID_CANARY_7f3a|fc_CALLID_CANARY_7f3a",
  toolName: "TOOLNAME_CANARY_7f3a",
};

function canaryBranch(): unknown[] {
  const withThinking = assistant(
    usage({ input: 100, output: 40, cacheRead: 700, cacheWrite: 10 }),
    [
      { id: CANARIES.callId, name: "bash", args: { command: CANARIES.bash } },
      { id: "second-call", name: CANARIES.toolName, args: { path: CANARIES.toolArg } },
    ],
    CANARIES.assistantText,
  );
  const message = (withThinking.message ?? {}) as { content: Array<Record<string, unknown>> };
  message.content[0] = { type: "thinking", thinking: CANARIES.thinking };
  return [
    userMessage(CANARIES.prompt),
    withThinking,
    toolResult(CANARIES.callId, { text: CANARIES.toolOutput, usage: usage({ input: 50 }) }),
    toolResult("second-call", { isError: true, text: CANARIES.toolOutput }),
    overheadEntry("compaction", usage({ input: 5 })),
  ];
}

type Listener = (payload: unknown) => void;

function fakePi(options: { managerAccepts?: boolean } = {}) {
  const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
  const listeners = new Map<string, Listener[]>();
  const opened: unknown[] = [];
  const events = {
    on(name: string, listener: Listener) {
      // The only subscription allowed is the Manager's action discovery.
      if (name !== "sf-pi-manager:actions")
        throw new Error(`unexpected event subscription: ${name}`);
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
    },
    emit(name: string, payload: unknown) {
      if (name === SF_PI_MANAGER_OPEN_EVENT) {
        opened.push(payload);
        const request = payload as { accept?: () => void; resolve?: () => void };
        if (options.managerAccepts !== false) request.accept?.();
        request.resolve?.();
        return;
      }
      for (const listener of listeners.get(name) ?? []) listener(payload);
    },
  };
  // Any other API use fails the test: the extension may only register a command
  // and answer the Manager's action discovery.
  const pi = new Proxy(
    {
      events,
      registerCommand: (
        name: string,
        def: { handler: (args: string, ctx: unknown) => Promise<void> },
      ) => {
        commands.set(name, def);
      },
    },
    {
      get(target, prop, receiver) {
        if (prop in target) return Reflect.get(target, prop, receiver);
        throw new Error(`unexpected pi API use: ${String(prop)}`);
      },
    },
  );
  return { pi, commands, opened };
}

function fakeCtx(options: { hasUI?: boolean; mode?: string; branch?: unknown[] } = {}) {
  const branch = options.branch ?? canaryBranch();
  return {
    hasUI: options.hasUI ?? false,
    mode: options.mode,
    cwd: CANARIES.cwd,
    sessionManager: {
      getBranch: () => branch,
      getSessionId: () => CANARIES.sessionId,
    },
    ui: { notify: vi.fn(), setStatus: vi.fn(), custom: vi.fn() },
  };
}

async function run(
  args: string,
  ctx: ReturnType<typeof fakeCtx>,
  options: { managerAccepts?: boolean } = {},
) {
  const harness = fakePi(options);
  register(harness.pi as never);
  await harness.commands.get("sf-session-insights")?.handler(args, ctx);
  return harness;
}

function monthly(overrides: Partial<GatewayMonthlyUsage> = {}): GatewayMonthlyUsage {
  return {
    maxBudget: 100,
    spend: 12.34,
    remaining: 87.66,
    budgetResetAt: "2026-02-01T00:00:00Z",
    budgetDuration: "30d",
    fetchedAt: "2026-01-15T00:00:00Z",
    ...overrides,
  };
}

function publishMonthly(value: GatewayMonthlyUsage | null): void {
  setMonthlyUsageState({
    monthlyUsage: value,
    monthlyUsageError: null,
    keyInfo: null,
    keyInfoError: null,
    health: null,
    healthError: null,
  });
}

let info: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  __resetMonthlyUsageStoreForTests();
  info = vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __resetMonthlyUsageStoreForTests();
});

describe("/sf-session-insights", () => {
  it("registers exactly one command and only answers the Manager's action discovery", () => {
    const { pi, commands } = fakePi();
    expect(() => register(pi as never)).not.toThrow();
    expect([...commands.keys()]).toEqual(["sf-session-insights"]);
  });

  it("prints the report headlessly", async () => {
    await run("", fakeCtx());
    const text = String(info.mock.calls[0]?.[0]);
    expect(text).toContain("Session token insights (current branch, local only)");
    expect(text).toContain("Tokens: 855 total");
    expect(text).toContain("Nested tool-model tokens: 50");
  });

  it("sends the report to notify in rpc mode", async () => {
    const ctx = fakeCtx({ hasUI: true, mode: "rpc" });
    await run("report", ctx);
    expect(ctx.ui.notify).toHaveBeenCalledTimes(1);
    expect(String(ctx.ui.notify.mock.calls[0]?.[0])).toContain("Session token insights");
  });

  it("opens its Manager detail page for no-args in an interactive session", async () => {
    const ctx = fakeCtx({ hasUI: true, mode: "tui" });
    const { opened } = await run("", ctx);
    const route = (opened[0] as { route?: { extensionId?: string; view?: string } }).route;
    expect(route).toMatchObject({ extensionId: "sf-session-insights", view: "detail" });
    expect(info).not.toHaveBeenCalled();
    expect(ctx.ui.notify).not.toHaveBeenCalled();
  });

  it("says so when the Manager is unavailable, instead of failing", async () => {
    const ctx = fakeCtx({ hasUI: true, mode: "tui" });
    await run("", ctx, { managerAccepts: false });
    expect(String(ctx.ui.notify.mock.calls[0]?.[0])).toContain("/sf-pi open sf-session-insights");
  });

  it("shows the report from the Manager detail action", async () => {
    const harness = fakePi();
    register(harness.pi as never);
    const actions = collectManagerDetailActions(harness.pi as never, "sf-session-insights");
    expect(actions.map((action) => action.id)).toEqual(["report"]);
    const ctx = fakeCtx({ hasUI: true, mode: "rpc" });
    await actions[0]?.run(ctx as never, "global");
    expect(String(ctx.ui.notify.mock.calls[0]?.[0])).toContain("Session token insights");
  });

  it("explains when the session cannot be read in this mode", async () => {
    const ctx = fakeCtx();
    (ctx as { sessionManager?: unknown }).sessionManager = undefined;
    await run("report", ctx);
    expect(String(info.mock.calls[0]?.[0])).toContain("Session data is not available");
  });

  it("never prints prompts, thinking, text, arguments, outputs, commands, paths, ids or tool names", async () => {
    await run("", fakeCtx());
    const text = String(info.mock.calls[0]?.[0]);
    for (const canary of Object.values(CANARIES)) {
      expect(text, canary).not.toContain(canary);
    }
    expect(text).not.toContain("fc_");
  });

  it("shows the monthly spend only when the shared store has a clean value", async () => {
    publishMonthly(monthly());
    await run("", fakeCtx());
    expect(String(info.mock.calls[0]?.[0])).toContain(
      "Month (gateway, all sessions): $12.34 of $100.00 budget",
    );
  });

  it("omits the monthly spend without a gateway value", async () => {
    await run("", fakeCtx());
    expect(String(info.mock.calls[0]?.[0])).not.toContain("Month");
  });

  it("omits the monthly spend when the cached value carries an error", async () => {
    publishMonthly(monthly({ error: "upstream failure" }));
    await run("", fakeCtx());
    const text = String(info.mock.calls[0]?.[0]);
    expect(text).not.toContain("Month");
    expect(text).not.toContain("upstream failure");
  });

  it("makes no network request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    publishMonthly(monthly());
    await run("", fakeCtx());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reads the branch before doing anything else, so a later change does not matter", async () => {
    const entries = canaryBranch();
    const ctx = fakeCtx({ branch: entries });
    const reads: string[] = [];
    ctx.sessionManager.getBranch = () => {
      reads.push("branch");
      return entries;
    };
    await run("", ctx);
    expect(reads).toEqual(["branch"]);
  });

  it("prints help and flags unknown subcommands", async () => {
    await run("help", fakeCtx());
    expect(String(info.mock.calls[0]?.[0])).toContain("/sf-session-insights");
    info.mockClear();
    await run("bogus", fakeCtx());
    expect(String(info.mock.calls[0]?.[0])).toContain("Unknown /sf-session-insights subcommand");
  });
});

describe("sf-session-insights source boundaries", () => {
  const FORBIDDEN = [
    /from\s+["']node:(fs|fs\/promises|child_process|net|http|https|dns|worker_threads)["']/,
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bsetInterval\s*\(/,
    /\bsetTimeout\s*\(/,
    /refreshMonthlyUsage/,
    /\bpi\.on\s*\(/,
    /\bregisterTool\s*\(/,
    /\bappendEntry\s*\(/,
    /\bsendMessage\s*\(/,
    /\bsendUserMessage\s*\(/,
  ];

  function sourceFiles(): string[] {
    const files = ["index.ts"];
    for (const name of readdirSync(path.join(EXTENSION_ROOT, "lib"))) {
      if (name.endsWith(".ts")) files.push(path.join("lib", name));
    }
    return files;
  }

  it("imports no write, network, timer or subprocess API and never refreshes or persists", () => {
    for (const file of sourceFiles()) {
      const source = readFileSync(path.join(EXTENSION_ROOT, file), "utf8");
      for (const pattern of FORBIDDEN) {
        expect(source, `${file} ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
