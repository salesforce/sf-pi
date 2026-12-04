---
title: Privacy & telemetry
description: SF Pi telemetry behavior, Pi runtime controls, and aggregate project metrics.
---

# Privacy & telemetry

SF Pi does **not** collect active runtime telemetry. Installed copies do not
send SF Pi usage events, and SF Pi has no telemetry endpoint.

## What SF Pi does not collect

SF Pi does not collect or transmit:

- prompts, assistant responses, tool calls, or tool results;
- file contents, filenames, local paths, Git remotes, or branch names;
- Salesforce org aliases, org IDs, instance URLs, usernames, or emails;
- Slack workspace, channel, user, or message information;
- provider keys, Salesforce tokens, Slack tokens, or environment variables;
- command-level usage from installed copies;
- persistent user, device, or installation identifiers.

## Pi runtime settings

The upstream Pi runtime is separate from SF Pi. SF Pi does not write Pi's
privacy or network settings; change them yourself in Pi's `settings.json` or
through Pi's own commands.

Pi 1.7.0 and later send no install/update telemetry. The
`enableInstallTelemetry` setting and the `PI_TELEMETRY` environment variable no
longer have any effect.

Earlier SF Pi releases wrote `enableInstallTelemetry: false` to Pi's global
`settings.json` and offered `/sf-pi telemetry`. That command is gone, and SF Pi
leaves the existing key in place. To clean it up, edit the file by hand:

1. Quit every running Pi session.
2. Open Pi's global `settings.json` (`~/.pi/agent/settings.json`, or the
   folder set by `PI_CODING_AGENT_DIR` or `--agent-dir`).
3. Delete the `"enableInstallTelemetry": false` line, and the comma on the line
   before it if that line is now the last entry in the object.
4. Check that the file is still valid JSON, for example with
   `node -e "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))" <path>`.
5. Start Pi and run `/sf-pi doctor`.

Leaving the key is harmless. You can also remove a `PI_TELEMETRY` line from
your shell profile.

Pi's latest-version check is a separate Pi setting. Disable it with
`PI_SKIP_VERSION_CHECK=1`, or limit all Pi network use with Pi's documented
offline mode.

## Aggregate repository metrics

Repository automation archives aggregate GitHub metrics through
[`.github/workflows/metrics-archive.yml`](https://github.com/salesforce/sf-pi/blob/main/.github/workflows/metrics-archive.yml).
This runs on GitHub-hosted infrastructure, not on user machines.

Archived aggregate signals can include:

- repository views and unique visitors;
- repository clones and unique cloners;
- popular referrers and paths;
- release asset download counts.

These metrics measure project discovery and distribution without adding
client-side telemetry.

## Policy for any future active telemetry

If active SF Pi telemetry is ever proposed, it requires a separate
privacy-sensitive design and must be:

1. off by default;
2. documented before release;
3. previewable before an event is sent;
4. easy to disable;
5. free of prompts, responses, tool payloads, paths, org/workspace identifiers,
   customer details, emails, tokens, and credentials;
6. free of persistent identifiers unless users explicitly opt in and can reset
   them.

Until such a feature is explicitly reviewed, documented, and released, assume
SF Pi collects no active runtime telemetry.

## Related controls

- User-facing commands: [`/sf-pi`](./commands.md#manager)
- Security model: [Security model](./security-model.md)
- Public artifact rules: [Public sanitization](./public-sanitization.md)
