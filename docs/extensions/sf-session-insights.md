---
title: "SF Session Insights"
description: "On-demand token report for the current session: where tokens went, per-tool share, and nested usage"
editLink: false
---

# SF Session Insights

<p class="sfpi-page-lead">On-demand token report for the current session: where tokens went, per-tool share, and nested usage</p>

## What it does

On-demand command that reports where the current session branch's tokens went: the split into tool-attributed, unattributed, and session overhead, the share and errors of each tool (an attribution convention, not usage by the tool), and usage reported by tools that run their own model calls (a lower bound). Token composition, the cache hit rate, and cost stay in Pi's /session. It reads only usage numbers and tool names from entries already in memory, makes no network request, and stores nothing.

## Start

Open the extension from its primary command:

```text
/sf-session-insights
```

Open its Manager detail or change its package state with:

```text
/sf-pi open sf-session-insights
/sf-pi enable sf-session-insights
/sf-pi disable sf-session-insights
```

## Safety notes

- Reads only numeric usage fields, tool names, error flags, and tool call ids from the current branch, in memory.
- Never reads prompts, assistant text, thinking, tool arguments or results, or bash commands.
- Registers no tools, lifecycle event handlers, timers, or status items; persists nothing and sends nothing to the model.
- Makes no network request.
- Does not show or estimate cost; Pi's /session reports it.

## Exact reference

<details>
<summary>Show commands, tools, providers, and hooks</summary>

- **Extension id:** `sf-session-insights`
- **Intent:** Personalize pi
- **Category:** Assistive
- **Maturity:** experimental
- **Default state:** on
- **Commands:** `/sf-session-insights`
- **LLM tools:** _none_
- **Providers:** _none_
- **Events/hooks:** _none_

</details>

## For contributors

- [Full extension README](https://github.com/salesforce/sf-pi/blob/main/extensions/sf-session-insights/README.md)
- [Source folder](https://github.com/salesforce/sf-pi/tree/main/extensions/sf-session-insights)

## Troubleshooting

See the [Troubleshooting section in the full README](https://github.com/salesforce/sf-pi/blob/main/extensions/sf-session-insights/README.md#troubleshooting) for extension-specific recovery steps.
