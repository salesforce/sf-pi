# SF Session Insights

## What It Does

SF Session Insights answers one question about the current session branch: where did the tokens go? It runs only when you invoke the command and stays silent otherwise.

The report has these parts:

- **Where it went.** The total split into tool-attributed, unattributed, and session overhead (compaction, branch summaries, and `usage` entries). The three parts add up to the total.
- **By tool.** Calls, errors, and share of the total for each tool. This is an attribution convention, not usage by the tool: the whole usage of an assistant message goes to the first tool call in that message. Names beyond the top eight are folded into `other`. A name appears only if at least one of its calls succeeded and it passes a conservative display rule; the rest are folded into `(unrecognized tools)`.
- **Nested tokens.** Usage that tool results report for their own model calls, such as subagent-style tools. It is a lower bound, because a tool may not report usage, and it is not part of the total.

Pi's built-in `/session` already reports token composition (input, output, cache read, and cache write), the cache hit rate, and cost, so this report leaves them there and shows only the provider-reported total that its shares are relative to. SF DevBar and SF Welcome show the monthly gateway spend. Token figures here never depend on cost.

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
- Makes no network request.
- Reports only the current branch. Entries on other branches are not counted.

## Troubleshooting

**Why is the nested total smaller than I expect?** Only tool results that carry a usage object are counted. Tools that do not report usage add nothing, so the figure is a lower bound.

**Why does a tool I used not appear?** A name is shown only if one of its calls succeeded and it passes the display rule. Failed-only or unusual names are folded into `(unrecognized tools)`.

**Where are input, output, cache, and cost?** In Pi's `/session`. This report adds the per-tool view that `/session` does not have.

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
