/* SPDX-License-Identifier: Apache-2.0 */
/** Tests for gateway discovery HTTP fetchers. */
import { calculateCost } from "@earendil-works/pi-ai/models";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDiscoveredModelList,
  fetchGatewayModelIdDiscovery,
  fetchGatewayModelIds,
  fetchGatewayModelInfoMap,
} from "../lib/models.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("gateway discovery fetchers", () => {
  it("filters non-callable sentinel IDs", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: "no-default-models", mode: "chat", max_input_tokens: 999 },
              {
                id: "example-chat-model",
                mode: "chat",
                max_input_tokens: 128_000,
                max_output_tokens: 8_000,
              },
              {
                id: "example-responses-model",
                mode: "responses",
                max_input_tokens: 256_000,
                max_output_tokens: 16_000,
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ) as typeof fetch;

    await expect(
      fetchGatewayModelIdDiscovery("https://gateway.example.test", "test-key"),
    ).resolves.toEqual({
      ids: ["example-chat-model", "example-responses-model"],
      filteredIds: ["no-default-models"],
      modelInfo: {
        "example-chat-model": {
          id: "example-chat-model",
          mode: "chat",
          maxInputTokens: 128_000,
          maxOutputTokens: 8_000,
        },
        "example-responses-model": {
          id: "example-responses-model",
          mode: "responses",
          maxInputTokens: 256_000,
          maxOutputTokens: 16_000,
        },
      },
    });
    await expect(fetchGatewayModelIds("https://gateway.example.test", "test-key")).resolves.toEqual(
      ["example-chat-model", "example-responses-model"],
    );
  });

  it.each([
    [
      "complete",
      {
        input_token_cost: 0.000002,
        output_token_cost: 0.00001,
        cache_read_cost: 0.0000001,
        cache_write_cost: 0.0000025,
      },
      { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    ],
    [
      "nullable cache rates",
      {
        input_token_cost: 0.000002,
        output_token_cost: 0.00001,
        cache_read_cost: null,
        cache_write_cost: null,
      },
      { input: 2, output: 10, cacheRead: 0, cacheWrite: 0 },
    ],
    [
      "explicit zero",
      { input_token_cost: 0, output_token_cost: 0 },
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    ],
    ["missing", undefined, undefined],
    ["partial", { input_token_cost: 0.000002 }, undefined],
    ["null input", { input_token_cost: null, output_token_cost: 0.00001 }, undefined],
    ["negative", { input_token_cost: -1, output_token_cost: 0.00001 }, undefined],
    ["string", { input_token_cost: "0.000002", output_token_cost: 0.00001 }, undefined],
    ["overflow", { input_token_cost: Number.MAX_VALUE, output_token_cost: 0.00001 }, undefined],
    [
      "invalid cache",
      { input_token_cost: 0.000002, output_token_cost: 0.00001, cache_read_cost: -1 },
      undefined,
    ],
  ])(
    "preserves %s discovery pricing through Pi's cost calculation",
    async (_label, cost, expected) => {
      globalThis.fetch = vi.fn(
        async () => new Response(JSON.stringify({ data: [{ id: "example-priced-model", cost }] })),
      ) as typeof fetch;
      const discovery = await fetchGatewayModelIdDiscovery(
        "https://gateway.example.test",
        "test-key",
      );
      const discoveredCost = discovery.modelInfo["example-priced-model"]?.cost;
      if (expected) {
        for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
          expect(discoveredCost?.[key]).toBeCloseTo(expected[key]);
        }
      } else {
        expect(discoveredCost).toBeUndefined();
      }
      const [model] = buildDiscoveredModelList(discovery.ids, discovery.modelInfo);
      expect(model.cost).toEqual(
        discoveredCost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      );
      const usage = {
        input: 1_000_000,
        output: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite: 1_000_000,
        totalTokens: 4_000_000,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      };
      const calculated = calculateCost(
        { ...model, provider: "sf-llm-gateway", baseUrl: "https://gateway.example.test" },
        usage,
      );
      expect(calculated.total).toBeCloseTo(
        expected ? expected.input + expected.output + expected.cacheRead + expected.cacheWrite : 0,
      );
    },
  );

  it("returns zero models when discovery only returns sentinels", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: [{ id: "no-default-models" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ) as typeof fetch;

    await expect(fetchGatewayModelIds("https://gateway.example.test", "test-key")).resolves.toEqual(
      [],
    );
  });

  it.each([
    [401, "authentication failed (401)"],
    [404, "endpoint was not found (404)"],
    [503, "service failed (503)"],
  ] as const)("classifies HTTP %s without exposing response content", async (status, expected) => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "private upstream detail" }), {
          status,
          headers: { "content-type": "application/json" },
        }),
    ) as typeof fetch;

    await expect(fetchGatewayModelIds("https://gateway.example.test", "test-key")).rejects.toThrow(
      expected,
    );
  });

  it("sanitizes network failures with an actionable doctor handoff", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("private host and credential-shaped detail");
    }) as typeof fetch;

    const error = await fetchGatewayModelIds("https://gateway.example.test", "test-key").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("/sf-llm-gateway doctor");
    expect((error as Error).message).not.toContain("private host");
    expect((error as Error).message).not.toContain("credential-shaped");
  });

  it("propagates outer cancellation through required and optional fetches", async () => {
    const receivedSignals: AbortSignal[] = [];
    globalThis.fetch = vi.fn(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return reject(new Error("missing signal"));
          receivedSignals.push(signal);
          signal.addEventListener("abort", () => reject(new Error("outer abort")), { once: true });
        }),
    ) as typeof fetch;
    const controller = new AbortController();

    const required = fetchGatewayModelIdDiscovery(
      "https://gateway.example.test",
      "test-key",
      controller.signal,
    );
    const optionalInfo = fetchGatewayModelInfoMap(
      "https://gateway.example.test",
      "test-key",
      controller.signal,
    );
    controller.abort();

    await expect(required).rejects.toThrow("outer abort");
    await expect(optionalInfo).rejects.toThrow("outer abort");
    expect(receivedSignals).toHaveLength(2);
    expect(receivedSignals.every((signal) => signal.aborted)).toBe(true);
  });

  it("returns only neutral client-facing model metadata", async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              { model_name: "no-default-models", model_info: { max_input_tokens: 999 } },
              {
                model_name: "example-responses-model",
                model_info: {
                  mode: "responses",
                  max_input_tokens: 256_000,
                  max_output_tokens: 16_000,
                  supports_reasoning: true,
                  supports_vision: false,
                  supports_function_calling: true,
                  supports_prompt_caching: false,
                  litellm_provider: "unpublished-provider",
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    ) as typeof fetch;

    const info = await fetchGatewayModelInfoMap("https://gateway.example.test", "test-key");
    expect(info).toEqual({
      "example-responses-model": {
        id: "example-responses-model",
        mode: "responses",
        maxInputTokens: 256_000,
        maxOutputTokens: 16_000,
        supportsReasoning: true,
        supportsVision: false,
        supportsFunctionCalling: true,
        supportsPromptCaching: false,
      },
    });
    expect(JSON.stringify(info)).not.toContain("unpublished-provider");
  });
});
