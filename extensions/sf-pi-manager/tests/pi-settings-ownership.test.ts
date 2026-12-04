/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Behavior Proof: SF Pi Manager startup never rewrites Pi's global settings.
 *
 * Pi 1.7.0 removed install telemetry, so SF Pi no longer writes a telemetry
 * opt-out. Startup must leave Pi's settings.json byte-for-byte unchanged,
 * including a key Pi no longer reads, and must not offer a telemetry command.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import sfPiManagerExtension, { getSfPiArgumentCompletions, parseCommandArgs } from "../index.ts";

const PI_AGENT_ENV = "PI_CODING_AGENT_DIR";
type Handler = (event: Record<string, unknown>, ctx: ExtensionContext) => Promise<void> | void;

let tmpDir: string;
let previousAgentDir: string | undefined;

beforeEach(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "sf-pi-settings-ownership-"));
  previousAgentDir = process.env[PI_AGENT_ENV];
  process.env[PI_AGENT_ENV] = tmpDir;
});

afterEach(() => {
  if (previousAgentDir === undefined) delete process.env[PI_AGENT_ENV];
  else process.env[PI_AGENT_ENV] = previousAgentDir;
  rmSync(tmpDir, { recursive: true, force: true });
});

function context(): ExtensionContext {
  return {
    cwd: tmpDir,
    hasUI: true,
    mode: "tui",
    isIdle: () => true,
    signal: new AbortController().signal,
    ui: { setStatus: vi.fn(), notify: vi.fn(), setWorkingVisible: vi.fn() },
  } as unknown as ExtensionContext;
}

async function startManager(): Promise<{ notify: ReturnType<typeof vi.fn> }> {
  const handlers = new Map<string, Handler>();
  const pi = {
    events: { on: vi.fn(), emit: vi.fn() },
    on: vi.fn((event: string, handler: Handler) => handlers.set(event, handler)),
    registerCommand: vi.fn(),
    registerEntryRenderer: vi.fn(),
    appendEntry: vi.fn(),
    exec: vi.fn(async () => ({ stdout: "", stderr: "", code: 0, killed: false })),
  };
  sfPiManagerExtension(pi as never);
  const ctx = context();
  await handlers.get("session_start")?.({ reason: "startup" }, ctx);
  await handlers.get("session_shutdown")?.({ reason: "quit" }, ctx);
  return { notify: ctx.ui.notify as ReturnType<typeof vi.fn> };
}

describe("SF Pi Manager and Pi settings ownership", () => {
  it.each([
    ["without the retired telemetry key", { defaultProvider: "openai" }],
    ["with enableInstallTelemetry: false", { enableInstallTelemetry: false }],
    ["with enableInstallTelemetry: true", { enableInstallTelemetry: true }],
  ])("leaves settings.json unchanged at startup %s", async (_label, settings) => {
    const settingsPath = path.join(tmpDir, "settings.json");
    const original = `${JSON.stringify(settings, null, 2)}\n`;
    writeFileSync(settingsPath, original);

    const { notify } = await startManager();

    expect(readFileSync(settingsPath, "utf8")).toBe(original);
    expect(notify.mock.calls.flat().join("\n")).not.toMatch(/telemetry/i);
  });

  it("no longer routes or completes a telemetry subcommand", () => {
    expect(parseCommandArgs("telemetry").subcommand).toBe("help");
    expect(parseCommandArgs("telemetry off").subcommand).toBe("help");
    expect(getSfPiArgumentCompletions("tele") ?? []).toEqual([]);
  });
});
