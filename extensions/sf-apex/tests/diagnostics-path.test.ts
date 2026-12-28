/* SPDX-License-Identifier: Apache-2.0 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveToolPath } from "../lib/diagnostics.ts";

describe("resolveToolPath", () => {
  it("resolves relative paths against cwd", () => {
    expect(resolveToolPath("classes/Account.cls", "/home/user/project")).toBe(
      path.resolve("/home/user/project/classes/Account.cls"),
    );
  });

  it("keeps a leading @ as part of the path, as Pi's file tools do", () => {
    expect(resolveToolPath("@team/classes/Account.cls", "/home/user/project")).toBe(
      path.resolve("/home/user/project/@team/classes/Account.cls"),
    );
  });
});
