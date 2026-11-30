# Session summaries

**Date:** 2026-11-30
**Status:** Implemented, in review
**Branch:** `feat/session-summaries`, on top of `feat/find-and-view`

## Problem

A log is named and titled after its first prompt. First prompts are often
poor names: "continue", "look at this error", "hi". And to learn what a
session achieved you read the whole conversation.

## What we want

When a session ends, a small model (Haiku) reads the log and writes:

- **A title** for the whole session, 3 to 8 words, used for the file name,
  `INDEX.md`, `recent`, `find` and the viewer.
- **A summary**, 1 to 3 sentences.
- **A task list**: each thing you asked, what was done about it, and its
  status (done, partly done, not done, answered).

At the top of the log:

```markdown
## Summary

Set up a login page with OAuth, then fixed the flaky test it broke.

| You asked | What was done | Status |
| --- | --- | --- |
| Add a login page | Added `/login` with OAuth and PKCE | done |
| Fix the flaky test | Found a race in the token refresh; fixed it | done |
| Deploy to staging | Not started: no credentials | not done |
```

## What we learned (spike, 2026-11-30)

Run against a real log on Claude Code 2.1.332:

```
claude -p --model haiku --tools "" --strict-mcp-config --setting-sources "" \
  --no-session-persistence --output-format json --json-schema <schema> \
  --system-prompt <instructions> < log.md
```

- 5.3 s, $0.0005, model `claude-haiku-5-5`. Correct title, summary and tasks.
- **Uses your existing Claude Code login**, subscription or API key. No key
  to set up. With a subscription it counts toward your usage, as a very small
  request.
- `--bare` would be lighter but accepts only `ANTHROPIC_API_KEY`, not a
  subscription login, so it isn't used.
- `--setting-sources ""` loads no plugins or hooks, and `SESSION_LOGGER_DISABLE=1`
  is set too, so the summary run doesn't log itself. Verified: no new log.
- `--tools ""` and `--strict-mcp-config`: the model can't run anything. A log
  can hold text that tries to instruct a model (a pasted web page, say); the
  worst it can do is write a wrong summary, which is checked before use.
- `--json-schema` returns the result as JSON in `structured_output`, so no
  parsing of free text.

## Design

### When it runs

- **At session end** (the `SessionEnd` hook: `/exit`, `/clear`, logout).
  The hook starts the summary as a **detached background process** and
  returns at once, so quitting Claude Code is never slowed down.
- **Catch-up:** a session closed without a clean end (terminal closed,
  crash) has no summary. At the next session start (at most once every ten
  minutes), the hook summarizes up to 3 such sessions in the background: idle
  for over an hour and started in the last 3 days. The window stops an
  upgrade from sending weeks of old sessions to the model; a live test caught
  it summarizing 3-day-old sessions before it was added.
- Sessions with no prompts, or only this plugin's commands, aren't summarized.
- A log already summarized isn't summarized again, unless the session was
  continued (resumed) afterwards and has new turns.

### What it writes

- Front matter: `title` becomes the summary title; new `summary` field;
  `first_prompt` keeps the old title.
- A `## Summary` section (summary + task table) above the conversation,
  rendered from the stored JSON, so a resumed session re-renders it.
- The file is renamed once more to use the new title:
  `2026-11-30_0708_login-page-with-oauth_e3d6f0c4.md`. `INDEX.md` is rebuilt.
- `find` searches the summary and tasks too; `recent` and the viewer show the
  summary title, and the viewer shows the summary and tasks above the
  conversation.

### Input to the model

- The conversation part of the log. In `full` mode, also the files touched
  and commands run, which make "what was done" more accurate.
- Capped at about 100,000 characters: every prompt is kept; long replies are
  shortened in the middle first.

### Failures

No `claude` on the PATH, not logged in, offline, over the usage limit, or no
answer within 90 s: the log keeps its first-prompt title, nothing breaks,
and an `ERROR` line goes to the debug log. It's tried again at the next
catch-up, at most 3 times per log.

### Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `SESSION_LOGGER_SUMMARY` | `on` | `off` turns summaries off. No model is called. |
| `SESSION_LOGGER_SUMMARY_MODEL` | `haiku` | Any model name `claude --model` accepts. |
| `SESSION_LOGGER_CLAUDE` | Claude Code itself (`CLAUDE_CODE_EXECPATH`), else `claude` on the PATH | Path to `claude`. On Windows only an `.exe` is used: a `.cmd` needs a shell, which would re-parse the arguments. |

## Privacy and security

| Question | Answer |
| --- | --- |
| Where does the log go? | To the same Claude account and provider your session already used (Anthropic, or Bedrock/Vertex if you set those up). Nowhere else. |
| Is anything new sent? | Only the text of the session you just had, which that provider already received. |
| Is the result stored remotely? | No: `--no-session-persistence`, and the summary is written only into your local log. |
| Can a log make the model do something? | No tools, no MCP servers, no plugins. Output is checked: title length and characters, known status values. |
| Can I turn it off? | `SESSION_LOGGER_SUMMARY=off`. The README says plainly that summaries are on and what they send. |

## Plan

| Step | Work | Tests |
| --- | --- | --- |
| 1 | `lib/summary.ts`: build the model input (cap, full-mode extras), run `claude`, validate the JSON. Find the `claude` executable on Windows, macOS, Linux. | Input capping keeps prompts; bad JSON, overlong titles, unknown statuses rejected; a fake `claude` on the PATH for success, failure and timeout |
| 2 | `summary` event in the events file; `render.ts` writes the Summary section and front matter; rename and `INDEX.md` rebuild. | Rendering, escaping in the table, rename once, resumed session re-renders |
| 3 | `SessionEnd` starts a detached `hook.mjs summarize <id>`; `SessionStart` catch-up (idle, attempts). Settings. | Hook returns at once; detached run writes the summary; catch-up limits; `off` calls nothing |
| 4 | `find`, `recent`, viewer use the summary and tasks. | Find matches summary words; viewer shows the table, escaped |
| — | Docs (README privacy note, settings, CHANGELOG); live sessions on Windows: quit, `/clear`, closed terminal, then catch-up. | `npm run check`, `claude plugin validate`, live runs |

## Risks to check early

- **Windows background process:** does a detached child survive Claude Code
  exiting? Checked first in step 3, with a live `/exit`.
- **Finding `claude`:** hooks may run without `claude` on the PATH (for
  example the desktop app). If it can't be found, summaries are skipped and
  the README says how to fix it.

## Open questions

- Decided: on by default (2026-11-30), because it's cheap and it's the
  main way logs become findable, with a clear note and an off switch.

## Results (2026-11-30)

- 79 tests pass, including 16 for summaries with a fake `claude`, which
  checks the flags, the environment and the working folder of each call.
- Mutation checks: dropping `SESSION_LOGGER_DISABLE`, the `--tools ""` flag,
  the three-day window, the three-attempt limit, the run's own working folder,
  or the session-variable scrub each fails a test.
- Live on Windows, Claude Code 2.1.332: a `claude -p` session exited, and its
  log was renamed and summarized 5 s later, so the detached run survives
  Claude Code exiting. The summary run left no log of its own.
- Not yet tried live: an interactive `/exit` and `/clear`, macOS and Linux
  (CI covers them with the fake `claude`), and the desktop app.
