# SF Session Insights

## What It Does

SF Session Insights answers one question about the current session branch: where did the tokens go? It runs only when you invoke the command and stays silent otherwise.

The report has these parts:

- **Token composition.** Input, output, cache read, and cache write as shares of the provider-reported total, plus the cache-read share of input-side tokens (input + cache read + cache write).
- **Where it went.** The total split into tool-attributed, unattributed, and session overhead (compaction, branch summaries, and `usage` entries). The three parts add up to the total.
- **By tool.** Calls, errors, and share of the total for each tool. This is an attribution convention, not usage by the tool: the whole usage of an assistant message goes to the first tool call in that message. Names beyond the top eight are folded into `other`. A name appears only if at least one of its calls succeeded and it passes a conservative display rule; the rest are folded into `(unrecognized tools)`.
- **Nested tokens.** Usage that tool results report for their own model calls, such as subagent-style tools. It is a lower bound, because a tool may not report usage, and it is not part of the total.
- **Month (gateway users only).** The cached monthly spend that SF Pi already shows, labelled as a separate scope (all sessions this month). It is not related to the session figures: there is no cost per token and no spend per session or tool.

Cost is not estimated. Gateway-routed sessions report a cost of 0, so token figures never depend on cost.

## Commands

| Command                       | Purpose                                        |
| ----------------------------- | ---------------------------------------------- |
| `/sf-session-insights`        | Show the report for the current session branch |
| `/sf-session-insights report` | Same as above                                  |
| `/sf-session-insights help`   | Print command usage                            |

The report opens in a popup in the TUI, goes to a notification in RPC mode, and prints to stdout when headless.

## Safety and Data Boundaries

- Reads only numeric usage fields, tool names, error flags, and tool call ids from the current branch, in memory.
- Never reads prompts, assistant text, thinking, tool arguments or results, or bash commands.
- Registers no tools, lifecycle event handlers, timers, or status items; the only event-bus subscription answers the SF Pi Manager's action discovery. It stores nothing and sends nothing to the model.
- Makes no network request. The monthly spend is read from the shared cache and is never refreshed by this command, so it can be about a minute old.
- Reports only the current branch. Entries on other branches are not counted.

## Troubleshooting

**Why is the nested total smaller than I expect?** Only tool results that carry a usage object are counted. Tools that do not report usage add nothing, so the figure is a lower bound.

**Why does a tool I used not appear?** A name is shown only if one of its calls succeeded and it passes the display rule. Failed-only or unusual names are folded into `(unrecognized tools)`.

**Why is there no Month line?** The line appears only for gateway users when the shared cache holds a clean value. Without a gateway, or after a failed refresh, it is omitted.

## File Structure

<!-- GENERATED:file-structure:start -->

```
extensions/sf-session-insights/
  lib/                        ← implementation modules
  tests/                      ← Behavior Proofs and test fixtures
  index.ts                    ← Pi extension entry point
  manifest.json               ← source-of-truth extension metadata
  README.md                   ← human behavior and usage
```

<!-- GENERATED:file-structure:end -->
