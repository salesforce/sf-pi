---
id: "0159"
status: accepted
date: 2026-12-27
supersedes: ["0158"]
---

# Pi 1.11.0 floor and Pi 1.12.0 audit edge

## Context

Pi 1.9.0, 1.9.1, 1.10.0, 1.11.0, and 1.12.0 shipped after the Pi 1.8.0 audit
edge (ADR 0158). On Pi 1.12.0, type checking, the clean-home load, and the
native MCP smoke pass. One test fails, so the non-blocking nightly `latest`
canary has failed since Pi 1.11.0. Because the lane is non-blocking, the
nightly run stayed green and nothing reported the failure.

The failing test is the Gateway's real-runtime thinking-ownership proof. Pi
1.11.0 removes `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, and `gpt-5-pro` from its
built-in `openai` catalog. The proof started Pi on `openai/gpt-5` and expected
Pi to clamp `max` thinking to `high`. No production code names a removed ID.

Pi 1.11.0 also changes how file tools read paths. They no longer drop a leading
`@`: `read`, `write`, and `edit` of `@team/Account.cls` use that exact path, and
Pi notes that custom tools no longer need to strip it. SF Pi still stripped it.
SF LSP, SF Apex, and SF Agent Script resolved Pi's `write` and `edit` results
to a different file than Pi wrote. SF Flow, SF Apex, and SF Agent Script
resolved their own file inputs the same way, and skill detection matched
`read` paths the same way.

Pi 1.12.0 updates `semver` to 7.8.6 for GHSA-rfgr-cjwv-66j6. The same advisory
covers `semver` 6.3.1, which Babel reaches through `@lwc/compiler`.

## Decision

Raise the **Pi Runtime Floor** to exact Pi 1.11.0, and make exact Pi 1.12.0
the **Pi Runtime Audit Edge** and recommended runtime. The hard loadable range
becomes stable `>=1.11.0 <2.0.0`, and the audited range becomes
`>=1.11.0 <1.12.1`. Development dependencies pin the coding-agent, AI, and TUI
packages to 1.12.0. Required nightly lanes cover exact Pi 1.11.0 and 1.12.0,
plus the non-blocking `latest` canary. ADR 0079's forward-compatibility
behavior is unchanged.

Treat a leading `@` as part of a path, as Pi's file tools do. Delete the
stripping from SF LSP, SF Apex, SF Agent Script, SF Flow, and shared skill
detection, with no older-runtime path. Path containment checks stay as they
are.

Accept Pi's catalog removals. The Gateway thinking-ownership proof starts on
`openai/gpt-5.1` and asserts up front that Pi's catalog backs it, accepts
`low`, and clamps `max` to `high`.

Report canary failures. A separate nightly job reads the `latest` lane's
conclusion through the Actions API. When the lane fails, the job opens one
issue or comments on the open one. It runs no project code and holds the only
issue-write token, so the lane that installs `latest` packages keeps read-only
access.

Take `semver` 7.8.6 from Pi 1.12.0, and update the lockfile's Babel copies to
`semver` 6.3.2, which their existing `^6.3.1` range admits.

## Consequences

- Users on Pi below 1.11.0 must update Pi. Every SF Pi extension is skipped on
  older runtimes, with repair guidance from `/sf-pi doctor runtime`.
- SF LSP, SF Apex, SF Agent Script, SF Flow, and skill detection resolve the
  same file Pi's tools use when a path starts with `@`.
- A failing `latest` canary produces a visible issue instead of a green run.
- `npm audit` reports no `semver` findings.

## Behavior Proofs

- Exact Pi 1.11.0 and 1.12.0 type checking and complete suites.
- Version-policy and Doctor proofs for the floor, the audit edge, exact pins,
  and forward compatibility above 1.12.0.
- The Gateway thinking-ownership proof on Pi 1.11.0 and 1.12.0, including the
  fixture catalog-backing and clamp checks.
- Leading-`@` path proofs for SF LSP, SF Apex, SF Agent Script, SF Flow, and
  skill detection, and SF Agent Script containment proofs that an `@`-prefixed
  escape is still rejected.
- `actionlint` for the nightly workflow, and the canary job's conclusion lookup
  against a failing and a passing nightly run.
- Clean-home loading, the native MCP smoke, runtime-surface attestation, and
  `npm audit`.
