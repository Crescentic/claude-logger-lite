# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

Claude Code uses the `version` in `.claude-plugin/plugin.json` to decide when
installed copies need updating, so every release bumps it there and in
`package.json`.

## [Unreleased]

### Changed

- **Breaking: logs moved out of the project.** They are now written to
  `~/.claude/session-logger/logs/<project>-<hash>/` instead of
  `docs/sessions/logs/` inside the project, so they can't be committed or
  pushed by accident. Existing logs are left where they are.
- **Breaking: `SESSION_LOGGER_GITIGNORE` is removed.** Logs are never meant to
  be committed. A `SESSION_LOGGER_DIR` inside a repository is always ignored:
  through a `.gitignore` in the folder (restored if it's changed) and the
  clone's `.git/info/exclude`. If git already tracks files there, the plugin
  logs to the default folder instead.
- Log files are named after the first prompt
  (`2026-11-13_0714_add-a-login-page_de810c3a.md`), and their front matter has
  `title`, `project` and `prompts`.
- **Breaking: the log is now the conversation.** By default each session's log
  holds your prompts and Claude's replies, as alternating turns, and nothing
  else: no files touched, commands run or git status. To keep logging those as
  0.2.0 did, set `SESSION_LOGGER_MODE=full`.
- In the default mode, git is asked only for the project root, and the
  `PostToolUse` hook exits before loading anything.
- Logs now contain prompts and replies, which can include anything pasted into
  them.

### Added

- **Session summaries, on by default.** When a session ends, a small model
  (Haiku) writes a title, a 1 to 3 sentence summary and a task list (what you
  asked, what was done, its status) at the top of the log, and the log is
  renamed after the title. It runs `claude -p` in the background with your
  existing login, with no tools, plugins or settings. It sends the session's
  prompts and replies to the Claude account the session already used.
  Sessions that didn't end cleanly are summarized at the next start, if from
  the last three days. Turn off with `SESSION_LOGGER_SUMMARY=off`; pick the
  model with `SESSION_LOGGER_SUMMARY_MODEL`.
- `/session-logger:find <words>`: finds past sessions containing every word,
  across projects, and answers from them. Claude also uses it on its own when
  you ask about an earlier session.
- `/session-logger:recent [n]`: lists the latest sessions.
- `/session-logger:view`: writes one self-contained page with every
  conversation, searchable, and opens it in the browser. No server; the page
  can't load or send anything. `SESSION_LOGGER_NO_OPEN=1` prints its link
  instead.
- `INDEX.md` in each project's log folder lists its sessions, newest first.
- **Conversation log.** Prompts come from a new `UserPromptSubmit` hook;
  replies from the `Stop` hook.
- `SESSION_LOGGER_MODE`: `conversation` (default) or `full`. The full log adds
  the conversation to everything 0.2.0 recorded.
- `SESSION_LOGGER_REPLIES`: `final` (default) keeps Claude's final message per
  turn; `all` also keeps the messages Claude wrote mid-turn, read from the
  session transcript.

## [0.2.0] - 2026-11-20

First public release.

### Changed

- **Breaking:** requires Node.js 22.18 or later (was 20). The plugin is now
  written in TypeScript, which Node runs directly, so users still install and
  build nothing. On an older Node the hooks do nothing, exit cleanly, and write
  the reason to the debug log.
- Hooks now run `scripts/hook.mjs`, which loads `scripts/logger.ts`.
- Front matter values are now double-quoted, so branch names such as `#12-fix`
  and paths containing `: ` parse correctly as YAML. Tools that read the front
  matter with a YAML parser get the same values as before; tools that matched
  the raw text may need updating.

### Fixed

- **Final git status** no longer says `clean` when it couldn't be read. It now
  says why: not a git repository, git not found, timed out, or the project
  folder is gone.
- A session resumed after its event file expired (30 idle days), or after
  `CLAUDE_CONFIG_DIR` changed, now continues its existing log, keeping
  earlier entries, instead of starting a second log.
- A damaged event file (a crash during its first write) no longer stops the
  session's log from ever being written. It's rebuilt from the events that can
  still be read.
- A session whose working folder doesn't exist no longer creates that folder,
  and a project deleted mid-session is no longer recreated to hold its log.

## 0.1.0 - 2026-11-13

Internal release, not published.

### Added

- First release: one Markdown log per session with files touched, commands run,
  and final git status.
- Settings: `SESSION_LOGGER_DIR`, `SESSION_LOGGER_GITIGNORE`,
  `SESSION_LOGGER_MAX_COMMAND`, `SESSION_LOGGER_DISABLE`.

[Unreleased]: https://github.com/Crescentic/claude-logger-lite/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/Crescentic/claude-logger-lite/releases/tag/v0.2.0
