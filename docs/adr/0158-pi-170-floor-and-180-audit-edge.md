---
id: "0158"
status: superseded
date: 2026-12-04
supersedes: ["0156"]
supersededBy: ["0159"]
---

# Pi 1.7.0 floor and Pi 1.8.0 audit edge

## Context

Pi 1.6.1, 1.7.0, and 1.8.0 shipped after the Pi 1.6.0 audit edge (ADR 0156).
The non-blocking nightly `latest` canary has failed since Pi 1.6.1 was released.
Type checking, the clean-home load, and the native MCP smoke pass on Pi 1.7.0
and 1.8.0. Only the Gateway's real-runtime thinking-ownership proof fails.

The cause is Pi's model catalog. Pi 1.7.0 and 1.8.0 remove retired model IDs,
including `gpt-4` and `gpt-4-turbo`. The Gateway lists only IDs that Pi's
built-in catalog backs, so a Gateway that reports a retired ID no longer shows
it. The proof used `gpt-4` as a fixture model. No production code names a
removed ID.

Pi 1.7.0 also removes install telemetry, the `enableInstallTelemetry` setting,
and `PI_TELEMETRY`. Since then SF Pi's opt-out has done nothing useful: on
every startup it added an unused key to Pi's global `settings.json`, and it
offered a `/sf-pi telemetry` command plus status rows for a setting Pi no
longer reads.

Pi 1.6.1 adds `blockedKind` to `ctx.ui.select()`, `confirm()`, and `input()`,
so terminals with program status can show a dialog as a permission request.
Pi 1.8.0 updates `cross-spawn` and `minimatch` for published advisories. Pi has
pinned `undici` 8.12.4 since 1.6.0, but an older SF Pi override still resolved
8.12.3.

## Decision

Raise the **Pi Runtime Floor** to exact Pi 1.7.0, and make exact Pi 1.8.0 the
**Pi Runtime Audit Edge** and recommended runtime. The hard loadable range
becomes stable `>=1.7.0 <2.0.0`, and the audited range becomes
`>=1.7.0 <1.8.1`. Development dependencies pin the coding-agent, AI, and TUI
packages to 1.8.0. Required nightly lanes cover exact Pi 1.7.0 and 1.8.0, plus
the non-blocking `latest` canary. ADR 0079's forward-compatibility behavior is
unchanged.

Accept Pi's catalog removals. The Gateway keeps its rule that only
catalog-backed IDs are listed. Runtime proofs use fixture IDs that every
audited runtime backs, and they assert that up front so the next catalog change
fails with a clear message.

Delete SF Pi's install-telemetry opt-out: the startup writer and its one-time
notice, the shared `privacy` state module, `/sf-pi telemetry`, the status line,
and the SF Welcome Privacy row. SF Pi no longer writes Pi's privacy or network
settings. It does not delete the leftover `enableInstallTelemetry` key, because
editing a user's settings without being asked risks damaging that file. The
privacy guide explains how to remove the key by hand.

Report the SF Guardrail approval dialog with `blockedKind: "permission"`.

Remove the `undici` override so Pi's own patched pin applies. Raise the
`minimatch` override to `^11.0.9`. Drop the lifecycle-script allowlist entries
for `@google/genai`, whose 3.6.1 release (used by Pi 1.7.0 and later) has no
install script.

## Consequences

- Users on Pi below 1.7.0 must update Pi. Every SF Pi extension is skipped on
  older runtimes, with repair guidance from `/sf-pi doctor runtime`.
- Gateway users stop seeing model IDs that Pi has retired from its catalog.
- SF Pi startup leaves Pi's `settings.json` unchanged. Users who want the
  leftover key gone remove it themselves.
- Terminals that report program status show SF Guardrail approvals as
  permission requests.
- The Pi-introduced `cross-spawn` and `minimatch` audit findings are cleared,
  and `undici` resolves to Pi's patched pin.

## Behavior Proofs

- Exact Pi 1.7.0 and 1.8.0 type checking and complete suites.
- Version-policy and Doctor proofs for the floor, the audit edge, exact pins,
  and forward compatibility above 1.8.0.
- The Gateway thinking-ownership proof on Pi 1.7.0 and 1.8.0, including the
  fixture catalog-backing check.
- An SF Pi Manager startup proof that leaves `settings.json` byte-for-byte
  unchanged with the key missing, `false`, or `true`, sends no telemetry
  notice, and no longer routes or completes `/sf-pi telemetry`.
- A Guardrail approval proof for `blockedKind: "permission"`.
- Clean-home loading, the native MCP smoke, runtime-surface attestation, and
  the lifecycle-script allowlist check.
