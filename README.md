# session-logger

[![CI](https://github.com/Crescentic/claude-logger-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/Crescentic/claude-logger-lite/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A Claude Code plugin that keeps a Markdown log of each session: **what you
asked Claude, and what Claude replied**. One file per session, written as the
session goes, so a crashed or still-running session still has a log.

When a session ends, a small model (Haiku) adds a **title, a short summary and
a task list**: each thing you asked, what was done, and whether it got done.
The log file is named after that title.

Logs are kept outside your projects, in `~/.claude/session-logger/logs/`, so
they can't be committed or pushed by accident.

Use it to:

- **Keep a record of your conversations** with Claude, per project, as plain
  Markdown you can read, search and keep.
- **Hand work over**: attach a session log to a pull request so reviewers see
  what was asked and what Claude said it did.
- **Review what an agent did**, with the [full log](#full-log), which also
  lists the files Claude touched, the commands it ran and the final git status.

Find a past conversation by asking Claude (`/session-logger:find`), or read
them all in your browser (`/session-logger:view`). See
[Finding and reading past conversations](#finding-and-reading-past-conversations).

No dependencies. Logs stay on your machine. The only thing sent anywhere is
each finished session, to your own Claude account for its summary; see
[Summaries](#summaries) to turn that off.

```
~/.claude/session-logger/logs/my-app-3f2a91c4/2026-11-13_0714_email-and-password-login-page_de810c3a.md
```

~~~markdown
---
session_id: "de810c3a-05d0-453e-ad4b-df24433d92b4"
title: "Email and password login page"
summary: "Added a login page that validates email and password, with passing tests."
first_prompt: "Add a login page with email and password."
project: "D:\\work\\my-app"
started: "2026-11-13T07:14:25.937Z"
ended: "2026-11-13T07:31:02.118Z"
prompts: 1
---

# Claude Code Session: my-app

## Summary

Added a login page that validates email and password, with passing tests.

| You asked | What was done | Status |
| --- | --- | --- |
| Add a login page with email and password | Added `src/login.ts` with a validated form; tests pass | done |

### 07:14 — You

Add a login page with email and password.

### 07:18 — Claude

I've added `src/login.ts` with a form that validates both fields, and the
tests pass.
~~~

Times are UTC.

## Install

Needs Node.js 22.18 or later on your `PATH`. The plugin is written in
TypeScript, and Node runs it directly, so there's nothing to install or build.
On an older Node the plugin does nothing and writes the reason to its debug log
(see below).

Inside Claude Code:

```
/plugin marketplace add Crescentic/claude-logger-lite
/plugin install session-logger@session-logger
```

Or from a shell:

```
claude plugin marketplace add Crescentic/claude-logger-lite
claude plugin install session-logger@session-logger
```

You'll be asked to pick a scope. User scope logs every project you open;
project scope logs only that project, and is written to the project's
`.claude/settings.json` so teammates get it too.

To install from a local clone instead, pass its path to
`marketplace add` in place of `Crescentic/claude-logger-lite`.

## Finding and reading past conversations

| Command | What it does |
| --- | --- |
| `/session-logger:find <words>` | Finds sessions that contain every word, across all your projects, and answers from them, with links to the logs. |
| `/session-logger:recent [n]` | Lists your last `n` sessions (10 by default): when, which project, the first prompt. |
| `/session-logger:view` | Opens every conversation in your browser, as one page you can search. |

You don't have to use the commands: ask "what did we decide about auth last
week?" or "find the session where we fixed the login bug", and Claude
searches your logs itself. The first time, Claude Code asks you to allow the
skill.

Searches are word matches, not AI guesses: a session matches if it contains
every word, in any case, and words match inside longer words ("auth" finds
"OAuth"). Say "in this project" to search only the current one. Sessions
that only ran these commands are left out of `find`, `recent` and `view`.

**What gets sent where.** `find` and `recent` print the matching parts of
your logs into the conversation, so, like any file Claude reads, they are sent
to Claude. They print only the matching turns, and Claude's reply to each matching
prompt, shortened, never a whole log.
`view` sends nothing anywhere: see below.

### The browser view

`/session-logger:view` writes one page, `~/.claude/session-logger/logs/sessions.html`,
and opens it in your default browser. It has your projects on the left, their
sessions newest first, and the conversation you pick, with search across
everything as you type (press `/` to jump to the search box).

- **No server.** The page is a file on your disk. Nothing listens on a port,
  and nothing keeps running after the command.
- **No network.** The page's Content Security Policy blocks it from loading
  or sending anything. Text from prompts and replies is shown as text and
  can't run as code.
- **A snapshot.** Run the command again to see newer sessions.
- **Where there's no browser** (over SSH, in a Linux shell with no desktop,
  or in Claude Code on the web), the command prints a `file://` link instead.
  Set `SESSION_LOGGER_NO_OPEN=1` to never open a browser.

## Settings

Set these as environment variables, or in the `env` block of
`~/.claude/settings.json` (or a project's `.claude/settings.json`).

| Variable | Default | What it does |
| --- | --- | --- |
| `SESSION_LOGGER_MODE` | `conversation` | `conversation` logs your prompts and Claude's replies. `full` also logs files touched, commands run and the final git status; see [Full log](#full-log). |
| `SESSION_LOGGER_REPLIES` | `final` | `final` keeps Claude's final message for each turn. `all` keeps every message Claude wrote during the turn, such as "Let me check the tests" before running them. |
| `SESSION_LOGGER_DIR` | `~/.claude/session-logger/logs/<project>/` | Where logs go. A relative path is taken from the project's git root (or the working directory outside git); an absolute one is used as given. See [Where logs go](#where-logs-go). |
| `SESSION_LOGGER_MAX_COMMAND` | `500` | Longest command text kept in a full log, in characters. |
| `SESSION_LOGGER_SUMMARY` | `on` | `off` turns [summaries](#summaries) off: no model is called. |
| `SESSION_LOGGER_SUMMARY_MODEL` | `haiku` | The model that writes summaries: any name `claude --model` accepts. |
| `SESSION_LOGGER_CLAUDE` | Claude Code itself | Path to the `claude` executable for summaries, if they report that Claude Code can't be found. |
| `SESSION_LOGGER_NO_OPEN` | off | Set to `1` so `/session-logger:view` prints the page's link instead of opening a browser. |
| `SESSION_LOGGER_DISABLE` | off | Set to `1` to turn logging off. |

For example, to get the full log in every project:

```json
{
  "env": { "SESSION_LOGGER_MODE": "full" }
}
```

## Full log

With `SESSION_LOGGER_MODE=full`, the log keeps the conversation and adds what
Claude did:

~~~markdown
---
session_id: "de810c3a-05d0-453e-ad4b-df24433d92b4"
cwd: "D:\\work\\my-app"
git_repo: "acme/my-app"
git_branch: "feat/login"
started: "2026-11-13T07:14:25.937Z"
ended: "2026-11-13T07:31:02.118Z"
last_activity: "2026-11-13T07:31:02.118Z"
---

# Claude Code Session: my-app

**Started:** 2026-11-13T07:14:25.937Z
**Working dir:** `D:\work\my-app`
**Repo:** acme/my-app (feat/login)

## Conversation

### 07:14 — You

Add a login page with email and password.

### 07:18 — Claude

I've added `src/login.ts` with a form that validates both fields, and the
tests pass.

## Files Touched
- `07:14:30` read `package.json`
- `07:16:12` edit `src/login.ts`

## Commands Run
- `07:17:40` `npm test` — Run the tests

## Session End

**Ended:** 2026-11-13T07:31:02.118Z (prompt_input_exit)

**Final git status:**
```
 M src/login.ts
```
~~~

You can switch modes at any time. The log is rebuilt from everything recorded
so far, so switching to `full` mid-session keeps the conversation; files and
commands are recorded from that point on.

## Where logs go

Each project gets a folder under `~/.claude/session-logger/logs/`, named
after the project folder plus a short hash of its path (`my-app-3f2a91c4`),
so two projects both called `app` stay apart. `CLAUDE_CONFIG_DIR` moves it.

- **File names** start with the session's date and time (UTC), then the first
  words of your first prompt, then the session id:
  `2026-11-13_0714_add-a-login-page-with-email_de810c3a.md`. A log is created
  when the session starts and renamed once, when you send the first prompt.
- **`INDEX.md`** in each project's folder lists its sessions, newest first,
  with each one's first prompt and number of prompts.
- Logs are kept until you delete them.

**Keeping logs out of git.** Logs hold whatever you type, so they must never
reach a remote. By default they are outside every project. If you point
`SESSION_LOGGER_DIR` into a repository anyway:

- the folder gets a `.gitignore` holding `*`, restored at every new session if
  it's removed or changed;
- the folder is added to the clone's `.git/info/exclude`, which is never
  pushed, so it stays ignored even without that `.gitignore`;
- if git already tracks any file in the folder, the plugin won't write there.
  It logs to the default folder instead and records why in the debug log.

Inside a repository, nothing can stop a deliberate `git add -f`, and tools
that copy the project folder (cloud sync, zip exports, Docker build contexts)
copy the logs with it. That's why the default is outside the project.

**Logs from 0.2.0** are in `docs/sessions/logs/` inside each project. They are
left there, and `find`, `recent` and `view` still read them for the project
you're in. Move them into the project's folder under
`~/.claude/session-logger/logs/` to see them from every project.

## Summaries

When a session ends, the plugin asks a small model (Haiku, by default) to
read the conversation and write:

- a **title** of 3 to 8 words, which also becomes the log's file name;
- a **summary** of 1 to 3 sentences;
- a **task list**: each thing you asked, what was done, and its status
  (`done`, `partly done`, `not done` or `answered`).

They go at the top of the log, in `INDEX.md`, in `/session-logger:recent`
and the browser view, and `/session-logger:find` searches them. The first
prompt is kept as `first_prompt`.

**How it runs.** It runs Claude Code (`claude -p`) in the background, with
your existing login, so there's no API key to set up and quitting isn't slowed
down. It usually takes a few seconds and costs a fraction of a cent; on a
Claude subscription it counts toward your usage like any small request. A
session closed without ending cleanly (a closed terminal, a crash) is
summarized when you next start Claude Code, if it's from the last three days.
A session you continue later is summarized again when it ends.

**What is sent.** The session's prompts and replies (in a [full log](#full-log),
also its file paths and commands), to the same Claude account and provider
your session already used, and nowhere else. Very long replies are shortened.
The summary run keeps no session history, and its result is written only to
your local log.

**What the model can do:** nothing but answer. It runs with no tools, no MCP
servers, no plugins or hooks and no settings, outside your project, so text
in a log can at worst produce a wrong summary. Its answer is checked before
use.

**If it fails** (offline, not logged in, over your usage limit, Claude Code
not found), the log keeps its first-prompt title and nothing else changes. The
reason goes to the debug log, and it's tried again at most three times.

To turn summaries off, set `SESSION_LOGGER_SUMMARY=off`.

## What it records, and what it doesn't

- **Your prompts:** everything you type to Claude, word for word.
- **Claude's replies:** the final message of each turn, or every message with
  `SESSION_LOGGER_REPLIES=all`. Replies are kept as Claude wrote them, in
  Markdown.
- **Full log only:**
  - **Files:** `Read`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit`. Paths
    inside the project are shown relative to its root.
  - **Commands:** `Bash` and `PowerShell`, with Claude's description of each.
  - **Final git status**, and the repo and branch the session started on.
- **Never recorded:** file contents, tool output, Claude's thinking,
  subagents' messages, searches (`Grep`, `Glob`), web fetches, MCP tools, or
  tool calls that failed.

**Logs can contain secrets.** Anything you paste into a prompt, anything
Claude repeats in a reply, and (in a full log) any token in a command lands in
the log as is. That is why logs are kept outside your projects. Summaries are
told never to repeat secrets, but treat them like the rest of the log. Copies are
also kept in `~/.claude/session-logger/sessions/` for 30 days (see
below).

## How it works

Five hooks call `scripts/hook.mjs`, which loads `scripts/logger.ts`:

| Hook | What it records |
| --- | --- |
| `SessionStart` | When the session started (full log: folder, repo, branch) |
| `UserPromptSubmit` | Your prompt |
| `PostToolUse` | Full log only: files touched and commands run |
| `Stop` | Claude's reply when it finishes a turn |
| `SessionEnd` | When the session ended (full log: final git status); starts the summary |

In the default mode, the `PostToolUse` hook still runs after each tracked tool
call, because a plugin can't switch its hooks off with a setting, but it exits
before loading anything. Git is asked only for the project root, which is
where the log goes.

Claude's final message comes straight from the `Stop` hook. With
`SESSION_LOGGER_REPLIES=all`, the turn's other messages are read from the
session transcript Claude Code keeps. Its format isn't a documented interface,
so if a Claude Code update changes it, the log falls back to the final message.

Each event is appended to a small file in
`~/.claude/session-logger/sessions/`, and the Markdown log is rebuilt from
it, so hooks that fire at once (parallel tool calls) don't lose entries. Those
event files are deleted after 30 days without activity.

- A session that started before the plugin was installed gets a log from its
  first prompt (or, in a full log, tracked tool call), marked "Logging began
  mid-session".
- If Claude is interrupted before it finishes a turn, the prompt is logged
  without a reply.
- When a session that already has a log starts again under the same session
  id (after `/compact`, for example), it keeps writing to that log, and the
  restart is noted under the title as **Restarted**. A command that starts a
  new session id starts a new log.
- If a session's event file is gone but its log isn't (it was idle for more
  than 30 days and then resumed, or `CLAUDE_CONFIG_DIR` changed), it keeps
  writing to the same log. The earlier conversation is kept, and the point
  where it picked up is noted as **Continued**.
- In a full log, a session that never ended cleanly shows "Not ended yet" and
  its last activity, and **Final git status** is `clean` only when git
  confirmed it. If it couldn't be read, the log says why: not a git
  repository, git not found, timed out, or the project folder no longer
  exists.
- Nothing is logged for a session whose working folder doesn't exist, and the
  plugin never creates a project folder just to hold a log.
- Summaries run as `hook.mjs summarize <session id>`, started detached by the
  `SessionEnd` hook, and `hook.mjs catch-up`, started by `SessionStart` at
  most once every ten minutes. They add a `summary` (or `summary-error`)
  event to the session's event file and rebuild the log.
- The hook never fails or slows a session on purpose: errors are swallowed,
  and it always exits 0. Problems go to
  `~/.claude/hooks-logs/<date>.jsonl` (`level: "ERROR"` or `"SKIP"`).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and
ground rules, and look for issues labelled **good first issue**. Please report
security problems privately, as described in [SECURITY.md](SECURITY.md).

```
npm install                                    # TypeScript, for type checking only
npm run check                                  # type check, then node --test
claude --plugin-dir /path/to/claude-logger-lite    # try it in one session
claude plugin validate /path/to/claude-logger-lite
```

## License

[MIT](LICENSE)
