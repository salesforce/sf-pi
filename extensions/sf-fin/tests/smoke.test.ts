/* SPDX-License-Identifier: Apache-2.0 */
/** Registration smoke test: factory registers its surfaces without network, exec, or credentials. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRegisteredDoctors,
  resetExtensionDoctorRegistry,
} from "../../../lib/common/doctor/registry.ts";
import { addWorkspace, createWorkspaceStore } from "../lib/workspaces.ts";

function fakePi() {
  return {
    on: vi.fn(),
    exec: vi.fn(),
    registerProvider: vi.fn(),
    registerTool: vi.fn(),
    registerCommand: vi.fn(),
    events: { on: vi.fn(), emit: vi.fn() },
  };
}

// The factory registers providers for every saved Fin workspace, so keep the
// developer's real workspace list out of these assertions.
let agentDir: string;

beforeEach(() => {
  agentDir = mkdtempSync(path.join(tmpdir(), "sf-fin-smoke-"));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
});

afterEach(() => {
  resetExtensionDoctorRegistry();
  vi.unstubAllEnvs();
  rmSync(agentDir, { recursive: true, force: true });
});

describe("sf-fin", () => {
  it("registers provider, tool, command, lifecycle hooks, and a /sf-pi doctor provider", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const mod = await import("../index.ts");
    const pi = fakePi();

    mod.default(pi as never);

    expect(pi.registerProvider.mock.calls.map(([provider]) => provider.id)).toEqual([
      "sf-fin",
      "sf-fin-agent",
      "sf-fin-browser",
    ]);
    expect(pi.registerTool.mock.calls.map(([tool]) => tool.name)).toEqual(["sf_fin"]);
    expect(pi.registerCommand.mock.calls.map(([name]) => name)).toEqual(["sf-fin"]);
    expect(pi.on.mock.calls.map(([event]) => event).sort()).toEqual([
      "session_shutdown",
      "session_start",
    ]);
    expect(getRegisteredDoctors().map((entry) => entry.extensionId)).toContain("sf-fin");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pi.exec).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("registers the three sign-in providers for each saved named workspace", async () => {
    expect(addWorkspace(createWorkspaceStore(), "example", "test").ok).toBe(true);
    const mod = await import("../index.ts");
    const pi = fakePi();

    mod.default(pi as never);

    expect(pi.registerProvider.mock.calls.map(([provider]) => provider.id)).toEqual([
      "sf-fin",
      "sf-fin-agent",
      "sf-fin-browser",
      "sf-fin-example",
      "sf-fin-agent-example",
      "sf-fin-browser-example",
    ]);
  });

  it("offers flat subcommand completions including install and debug", async () => {
    const mod = await import("../index.ts");
    const pi = fakePi();
    mod.default(pi as never);
    const command = pi.registerCommand.mock.calls[0]?.[1];
    const values = (prefix: string) =>
      command.getArgumentCompletions(prefix).map((item: { value: string }) => item.value);
    expect(values("ins")).toEqual(["install"]);
    expect(values("deb")).toEqual(["debug"]);
  });

  it("exposes every sf_fin tool action, including setup, workspace, admin, and salesforce", async () => {
    const mod = await import("../index.ts");
    const pi = fakePi();
    mod.default(pi as never);
    const tool = pi.registerTool.mock.calls[0]?.[0];
    expect(tool.parameters.properties.action.enum).toEqual([
      "status",
      "doctor",
      "install",
      "debug",
      "sdk",
      "surfaces",
      "agent",
      "setup",
      "workspace",
      "admin",
      "salesforce",
    ]);
  });

  it("aggregate doctor makes no exec or network call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const mod = await import("../index.ts");
    const pi = fakePi();
    mod.default(pi as never);
    const provider = getRegisteredDoctors().find(
      (entry) => entry.extensionId === "sf-fin",
    )?.provider;
    const report = await provider?.("/tmp");
    expect(report?.checks.map((check) => check.id)).toContain("fin.cli");
    expect(pi.exec).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
