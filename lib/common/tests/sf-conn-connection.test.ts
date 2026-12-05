/* SPDX-License-Identifier: Apache-2.0 */
/**
 * Tests for the cached Org/Connection lookup.
 *
 * We mock @salesforce/core's Org so the suite stays in-process — no real
 * sf-CLI auth files, no network. The contract we pin:
 *   - Two calls with the same alias share one promise (single Org.create).
 *   - Different aliases get different promises.
 *   - clearConnectionCache drops the cache.
 *   - A failing Org.create does NOT poison the cache; the next call retries.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import type { Connection } from "@salesforce/core";

const createMock = vi.fn();

vi.mock("@salesforce/core", () => ({
  Org: {
    create: (opts: unknown) => createMock(opts),
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  createMock.mockReset();
});

describe("orgFromAlias", () => {
  test("caches the same Org promise across calls for the same alias", async () => {
    const fakeOrg = { id: "fake" };
    createMock.mockResolvedValue(fakeOrg);

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    const a = await mod.orgFromAlias("example-dev");
    const b = await mod.orgFromAlias("example-dev");

    expect(a).toBe(fakeOrg);
    expect(b).toBe(fakeOrg);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(mod.cacheSize()).toBe(1);
  });

  test("caches separately per alias and uses <default> for undefined", async () => {
    createMock.mockResolvedValueOnce({ tag: "default" });
    createMock.mockResolvedValueOnce({ tag: "explicit" });

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    await mod.orgFromAlias();
    await mod.orgFromAlias("explicit");

    expect(createMock).toHaveBeenCalledTimes(2);
    expect(mod.cacheSize()).toBe(2);
  });

  test("clearConnectionCache drops every entry", async () => {
    createMock.mockResolvedValue({ id: "x" });

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    await mod.orgFromAlias("a");
    await mod.orgFromAlias("b");
    expect(mod.cacheSize()).toBe(2);

    mod.clearConnectionCache();
    expect(mod.cacheSize()).toBe(0);
  });

  test("fresh lookup replaces only the requested alias", async () => {
    createMock
      .mockResolvedValueOnce({ id: "a-old" })
      .mockResolvedValueOnce({ id: "b" })
      .mockResolvedValueOnce({ id: "a-fresh" });

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    await mod.orgFromAlias("a");
    const b = await mod.orgFromAlias("b");
    const freshA = await mod.orgFromAlias("a", { fresh: true });
    const cachedB = await mod.orgFromAlias("b");

    expect(freshA).toEqual({ id: "a-fresh" });
    expect(cachedB).toBe(b);
    expect(createMock).toHaveBeenCalledTimes(3);
    expect(mod.cacheSize()).toBe(2);
  });

  test("a superseded rejection cannot evict its fresh replacement", async () => {
    let rejectOld: ((error: Error) => void) | undefined;
    createMock
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOld = reject;
          }),
      )
      .mockResolvedValueOnce({ id: "fresh" });

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    const old = mod.orgFromAlias("a").catch((error: unknown) => error);
    await vi.waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const fresh = await mod.orgFromAlias("a", { fresh: true });
    rejectOld?.(new Error("old failed"));
    await old;
    const cached = await mod.orgFromAlias("a");

    expect(cached).toBe(fresh);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(mod.cacheSize()).toBe(1);
  });

  test("a failing Org.create does NOT poison the cache", async () => {
    createMock.mockRejectedValueOnce(new Error("auth expired")).mockResolvedValueOnce({ id: "ok" });

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    await expect(mod.orgFromAlias("bad")).rejects.toThrow(/auth expired/);
    // The failed promise should have been removed from the cache, so a retry
    // re-invokes Org.create.
    const second = await mod.orgFromAlias("bad");
    expect(second).toEqual({ id: "ok" });
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  test("bounded Org.create times out and clears the cache for retry", async () => {
    vi.useFakeTimers();
    createMock.mockImplementationOnce(() => new Promise(() => undefined));

    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();

    const pending = mod.orgFromAlias("slow", { timeoutMs: 25 }).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(25);

    await expect(pending).resolves.toMatchObject({
      name: "OrgConnectionTimeoutError",
      timedOutAfterMs: 25,
    });
    expect(mod.cacheSize()).toBe(0);
  });

  test("bounded Org.create respects pre-aborted signals", async () => {
    const mod = await import("../sf-conn/connection.ts");
    mod.clearConnectionCache();
    const controller = new AbortController();
    controller.abort();

    await expect(mod.orgFromAlias("aborted", { signal: controller.signal })).rejects.toMatchObject({
      name: "OrgConnectionAbortedError",
    });
    expect(createMock).not.toHaveBeenCalled();
    expect(mod.cacheSize()).toBe(0);
  });
});

describe("resolveOrgIdentity", () => {
  test("uses bounded native userinfo fetch when an access token is available", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          user_id: "005000000000001",
          organization_id: "00D000000000001",
        }),
        { status: 200 },
      ),
    );
    const conn = {
      accessToken: "JWT",
      instanceUrl: "https://example.my.salesforce.com",
      identity: vi.fn().mockResolvedValue({}),
    } as unknown as Connection;

    await expect(mod.resolveOrgIdentity(conn, { fetchImpl })).resolves.toEqual({
      org_id: "00D000000000001",
      instance_url: "https://example.my.salesforce.com",
      user_id: "005000000000001",
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.my.salesforce.com/services/oauth2/userinfo",
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer JWT" },
      }),
    );
    expect(conn.identity).not.toHaveBeenCalled();
  });

  test("refreshes auth once when bounded userinfo returns 401", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user_id: "005000000000001",
            organization_id: "00D000000000001",
          }),
          { status: 200 },
        ),
      );
    const conn = {
      accessToken: "OLD",
      instanceUrl: "https://example.my.salesforce.com",
      refreshAuth: vi.fn().mockImplementation(function (this: { accessToken: string }) {
        this.accessToken = "NEW";
        return Promise.resolve();
      }),
      identity: vi.fn().mockResolvedValue({}),
    } as unknown as Connection;

    await expect(mod.resolveOrgIdentity(conn, { fetchImpl })).resolves.toEqual({
      org_id: "00D000000000001",
      instance_url: "https://example.my.salesforce.com",
      user_id: "005000000000001",
    });
    expect(
      (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
    ).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][1]).toEqual(
      expect.objectContaining({ headers: { Authorization: "Bearer OLD" } }),
    );
    expect(fetchImpl.mock.calls[1][1]).toEqual(
      expect.objectContaining({ headers: { Authorization: "Bearer NEW" } }),
    );
  });

  test("shares one auth refresh with a concurrent REST request", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const { connRequest } = await import("../sf-conn/request.ts");
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    const requestFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const token = new Headers(init?.headers).get("Authorization");
      return token === "Bearer OLD"
        ? new Response(JSON.stringify([{ errorCode: "INVALID_SESSION_ID" }]), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        : new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
    });
    const identityFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const token = new Headers(init?.headers).get("Authorization");
      return token === "Bearer OLD"
        ? new Response("", { status: 401 })
        : new Response(
            JSON.stringify({
              user_id: "005000000000001",
              organization_id: "00D000000000001",
            }),
            { status: 200 },
          );
    });
    vi.stubGlobal("fetch", requestFetch);
    const conn = {
      accessToken: "OLD",
      instanceUrl: "https://example.my.salesforce.com",
      refreshAuth: vi.fn().mockImplementation(async function (this: { accessToken: string }) {
        await refreshGate;
        this.accessToken = "NEW";
      }),
      request: vi.fn(),
      identity: vi.fn(),
    } as unknown as Connection;

    const request = connRequest(conn, { method: "GET", url: "/services/data/v67.0/limits" });
    const identity = mod.resolveOrgIdentity(conn, { fetchImpl: identityFetch });
    await vi.waitFor(() => {
      expect(requestFetch).toHaveBeenCalledTimes(1);
      expect(identityFetch).toHaveBeenCalledTimes(1);
      expect(
        (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
      ).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
    ).toHaveBeenCalledTimes(1);

    releaseRefresh();
    await expect(request).resolves.toEqual({ status: 200, body: { ok: true } });
    await expect(identity).resolves.toMatchObject({
      org_id: "00D000000000001",
      user_id: "005000000000001",
    });
    expect(
      (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
    ).toHaveBeenCalledTimes(1);
  });

  test("uses one total timeout across userinfo, auth refresh, and retry", async () => {
    vi.useFakeTimers();
    const mod = await import("../sf-conn/connection.ts");
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          setTimeout(() => resolve(new Response("", { status: 401 })), 60);
        }),
    );
    const conn = {
      accessToken: "OLD",
      instanceUrl: "https://example.my.salesforce.com",
      refreshAuth: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 60);
          }),
      ),
      identity: vi.fn(),
    } as unknown as Connection;

    let settled = false;
    const pending = mod
      .resolveOrgIdentity(conn, { fetchImpl, timeoutMs: 100 })
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    await vi.advanceTimersByTimeAsync(60);
    await vi.advanceTimersByTimeAsync(40);
    const settledAtDeadline = settled;
    await vi.advanceTimersByTimeAsync(100);

    await expect(pending).resolves.toMatchObject({
      name: "OrgIdentityTimeoutError",
      timedOutAfterMs: 100,
    });
    expect(settledAtDeadline).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  test("does not refresh bounded userinfo after a permission 403", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const fetchImpl = vi.fn().mockResolvedValue(new Response("", { status: 403 }));
    const conn = {
      accessToken: "TOKEN",
      instanceUrl: "https://example.my.salesforce.com",
      refreshAuth: vi.fn(),
      identity: vi.fn().mockResolvedValue({}),
    } as unknown as Connection;

    await expect(mod.resolveOrgIdentity(conn, { fetchImpl })).rejects.toMatchObject({
      name: "OrgIdentityHttpError",
      status: 403,
    });
    expect(
      (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
    ).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe("when userinfo returns 403", () => {
    const ORG = "00D000000000001AAA";
    const USER = "005000000000001AAA";
    const restRoot = (identity: string) =>
      new Response(JSON.stringify({ identity, sobjects: "/services/data/v68.0/sobjects" }), {
        status: 200,
      });
    const denied = () =>
      new Response(
        JSON.stringify({ error: "example_code", error_description: "example denial reason" }),
        {
          status: 403,
          headers: { "WWW-Authenticate": 'Bearer error="example_code"' },
        },
      );
    const connWithStoredOrg = (orgId: string | undefined) =>
      ({
        accessToken: "TOKEN",
        instanceUrl: "https://example.my.salesforce.com",
        getApiVersion: () => "68.0",
        getAuthInfoFields: () => ({ orgId }),
        refreshAuth: vi.fn(),
        identity: vi.fn(),
      }) as unknown as Connection;

    test("resolves identity from the REST root identity URL for the stored org", async () => {
      const mod = await import("../sf-conn/connection.ts");
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(denied())
        .mockResolvedValueOnce(restRoot(`https://login.example.com/id/${ORG}/${USER}`));
      const conn = connWithStoredOrg(ORG);

      await expect(mod.resolveOrgIdentity(conn, { fetchImpl })).resolves.toEqual({
        org_id: ORG,
        instance_url: "https://example.my.salesforce.com",
        user_id: USER,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(fetchImpl.mock.calls[1][0]).toBe(
        "https://example.my.salesforce.com/services/data/v68.0/",
      );
      expect(fetchImpl.mock.calls[1][1]).toEqual(
        expect.objectContaining({ method: "GET", headers: { Authorization: "Bearer TOKEN" } }),
      );
      expect(
        (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
      ).not.toHaveBeenCalled();
    });

    test("refreshes a stale token once when the REST fallback returns 401", async () => {
      const mod = await import("../sf-conn/connection.ts");
      const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
        const token = new Headers(init?.headers).get("Authorization");
        if (url.endsWith("/services/oauth2/userinfo")) return denied();
        return token === "Bearer OLD"
          ? new Response("", { status: 401 })
          : restRoot(`https://login.example.com/id/${ORG}/${USER}`);
      });
      const conn = {
        accessToken: "OLD",
        instanceUrl: "https://example.my.salesforce.com",
        getApiVersion: () => "68.0",
        getAuthInfoFields: () => ({ orgId: ORG }),
        refreshAuth: vi.fn().mockImplementation(function (this: { accessToken: string }) {
          this.accessToken = "NEW";
          return Promise.resolve();
        }),
        identity: vi.fn(),
      } as unknown as Connection;

      await expect(mod.resolveOrgIdentity(conn, { fetchImpl })).resolves.toMatchObject({
        org_id: ORG,
        user_id: USER,
      });
      expect(
        (conn as unknown as { refreshAuth: ReturnType<typeof vi.fn> }).refreshAuth,
      ).toHaveBeenCalledTimes(1);
    });

    test("fails closed when the identity URL names a different org", async () => {
      const mod = await import("../sf-conn/connection.ts");
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(denied())
        .mockResolvedValueOnce(restRoot(`https://login.example.com/id/00D000000000011AAA/${USER}`));

      await expect(
        mod.resolveOrgIdentity(connWithStoredOrg(ORG), { fetchImpl }),
      ).rejects.toMatchObject({
        name: "OrgIdentityHttpError",
        status: 403,
        message: expect.stringContaining("does not match the authenticated org"),
      });
    });

    test("fails closed without a stored org to verify against", async () => {
      const mod = await import("../sf-conn/connection.ts");
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(denied())
        .mockResolvedValueOnce(restRoot(`https://login.example.com/id/${ORG}/${USER}`));

      await expect(
        mod.resolveOrgIdentity(connWithStoredOrg(undefined), { fetchImpl }),
      ).rejects.toMatchObject({ name: "OrgIdentityHttpError", status: 403 });
    });

    test("reports the Salesforce reason, not the token, when the fallback also fails", async () => {
      const mod = await import("../sf-conn/connection.ts");
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(denied())
        .mockResolvedValueOnce(new Response("", { status: 403 }));

      const error = (await mod
        .resolveOrgIdentity(connWithStoredOrg(ORG), { fetchImpl })
        .catch((err: unknown) => err)) as Error & { status?: number };

      expect(error).toMatchObject({ name: "OrgIdentityHttpError", status: 403 });
      expect(error.message).toContain("userinfo request failed with HTTP 403");
      expect(error.message).toContain("example_code");
      expect(error.message).toContain("example denial reason");
      expect(error.message).not.toContain("TOKEN");
    });
  });

  test("falls back to bounded conn.identity when no access token is available", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const conn = {
      instanceUrl: "https://example.my.salesforce.com",
      identity: vi.fn().mockResolvedValue({
        user_id: "005000000000001",
        organization_id: "00D000000000001",
      }),
    } as unknown as Connection;

    await expect(mod.resolveOrgIdentity(conn)).resolves.toEqual({
      org_id: "00D000000000001",
      instance_url: "https://example.my.salesforce.com",
      user_id: "005000000000001",
    });
  });

  test("times out a never-resolving conn.identity", async () => {
    vi.useFakeTimers();
    const mod = await import("../sf-conn/connection.ts");
    const conn = {
      instanceUrl: "https://example.my.salesforce.com",
      identity: vi.fn(() => new Promise(() => undefined)),
    } as unknown as Connection;

    const caught = mod.resolveOrgIdentity(conn, { timeoutMs: 100 }).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(100);

    await expect(caught).resolves.toMatchObject({
      name: "OrgIdentityTimeoutError",
      timedOutAfterMs: 100,
    });
  });

  test("pre-aborted signal rejects without starting conn.identity", async () => {
    const mod = await import("../sf-conn/connection.ts");
    const controller = new AbortController();
    controller.abort();
    const conn = {
      instanceUrl: "https://example.my.salesforce.com",
      identity: vi.fn().mockResolvedValue({}),
    } as unknown as Connection;

    await expect(mod.resolveOrgIdentity(conn, { signal: controller.signal })).rejects.toMatchObject(
      {
        name: "OrgIdentityAbortedError",
      },
    );
    expect(conn.identity).not.toHaveBeenCalled();
  });
});
