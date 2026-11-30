# Local logs you can find and view

**Date:** 2026-11-30
**Status:** Implemented, in review
**Branch:** `feat/conversation-log` (steps 1–2), then `feat/find-and-view` (steps 3–4)

## Problem

session-logger now writes each session's conversation (your prompts and
Claude's replies) as Markdown. Two things stand in the way of that being
useful and safe:

1. **Logs live inside the project**, in `docs/sessions/logs/`. A `.gitignore`
   keeps them out of commits, but it can be turned off
   (`SESSION_LOGGER_GITIGNORE=0`), deleted, or bypassed with `git add -f`,
   and folder sync, zip exports and Docker build contexts copy them anyway.
   Logs hold whatever was pasted into a prompt, so a leak is a credential leak.
2. **Logs are hard to find.** File names (`2026-11-13_0714_de810c3a.md`) say
   nothing about what is inside, and editors leave git-ignored files out of
   search by default, so in-project logs aren't even searchable from the
   editor.

## What we learned

- **Finding an old conversation by what was said is the most requested
  missing feature.** Claude Code's `/resume` searches titles only, sessions
  are per folder, and transcripts are deleted after 30 days. There are many
  feature requests for full-text and cross-project search
  ([#30744](https://claudeissues.com/issue/30744-feature-request-search-past-sessions-by-conversation-content-topic),
  [#36710](https://claudeissues.com/issue/36710-feature-request-full-text-search-across-past-conversations),
  [#39268](https://claudeissues.com/issue/39268-feature-unified-searchable-archive-across-all-projects-with-full-text-search-of)),
  and a dozen or more community tools that parse the raw transcripts to fill the gap.
- **In-repo AI chat logs do leak.** A project using SpecStory (which writes
  chats to `.specstory/` in the repo) had to untrack 35 committed chat logs
  after a credential was found in them
  ([juno #1046](https://github.com/lacymorrow/juno/pull/1046)). Tools now
  exist only to catch this
  ([ChatLeak](https://marketplace.visualstudio.com/items?itemName=jaytankdev.chatleak),
  [specstory-guard](https://skills.lc/specstoryai/agent-skills/specstoryai-agent-skills-skills-specstory-guard-skill-md)).
- **VS Code and Cursor skip git-ignored files in search by default**
  (`search.useIgnoreFiles`), so an in-project, ignored log folder is no easier
  to search than one elsewhere.

## Goals

- A log can't reach a git remote by accident.
- You can find a past conversation by asking Claude, across all your projects.
- You can browse every conversation in a browser with one command.
- Still no runtime dependencies, no network calls, no long-running processes.

## Non-goals

- A local web server. A static page gives the same browsing with no open
  port and nothing left running (see step 4).
- Semantic or AI-ranked search. Word search over plain Markdown first.
- Importing Claude Code's own transcripts. Only sessions this plugin logged.
- Blocking `git add -f` for a log folder the user deliberately put inside a
  repo. We make that hard to do by accident, and document that it can't be
  made impossible.

## Design

### 1. Logs live outside the repo

- **Default location:** `~/.claude/session-logger/logs/<project>-<hash>/`.
  `<project>` is the project folder's name, for people browsing the folder;
  `<hash>` is the first 8 hex characters of a SHA-256 of the project root
  path, so two projects both called `app` don't share a folder. The path is
  lowercased first on Windows and macOS, where paths are case-insensitive.
  `CLAUDE_CONFIG_DIR` moves it, as it does the event files.
- **`SESSION_LOGGER_DIR`** still works. A relative path is resolved from the
  project root (as today); an absolute path is used as given.
- **If that folder is inside a git work tree**, the plugin hardens it:
  - The folder's `.gitignore` always holds `*`; it is rewritten if missing or
    changed, on every session start.
  - The folder is added to the clone's `info/exclude` (found with
    `git rev-parse --git-path info/exclude`, so worktrees work). That file is
    never pushed, so the folder stays ignored even if its `.gitignore` goes.
  - If git already tracks any file in the folder, the plugin doesn't write
    there. It logs to the default location instead and records an `ERROR`
    in the debug log saying why.
- **`SESSION_LOGGER_GITIGNORE` is removed.** Logs are never meant to be
  committed.
- **Existing logs** in `docs/sessions/logs/` are left where they are. Find and
  view also read the current project's old folder, and the README explains
  how to move them.
- Logs are kept until you delete them. Event files are still pruned after 30
  idle days.

### 2. Titles and an index

- **File name:** `2026-11-13_0714_add-a-login-page_de810c3a.md`. The middle
  part comes from the first prompt: letters and digits from any script,
  lowercased, up to 6 words and 48 characters, joined with `-`. If nothing
  usable is left (a prompt of only symbols), it's left out.
- The log is created at session start as `2026-11-13_0714_de810c3a.md` and
  renamed once, when the first prompt is logged. A log continued from an
  existing file keeps its name. The session id stays last, which is how an
  existing log is found again.
- **Front matter** gains `title` (the first prompt on one line, up to 100
  characters) and `project` (the project root path).
- **`INDEX.md`** in each project folder lists that project's sessions, newest
  first: start time, title linking to the log, turn count. It is rebuilt
  from the logs' front matter when a session starts, gets its title, or ends,
  not on every turn.

### 3. Find and recent, inside Claude Code

Two plugin skills, which Claude Code shows as slash commands:

| Command | What it does |
| --- | --- |
| `/session-logger:find <words>` | Sessions whose turns contain all the words (any case), newest first, with each matching turn (and Claude's reply to a matching prompt) shortened around the match and the log's path. Sessions that only ran this plugin's commands are left out. All projects; Claude adds `--here` when you ask about this project. |
| `/session-logger:recent [n]` | The last `n` sessions (default 10), with title, project, start time and turn count. |

- Claude also uses `find` on its own when you ask things like "what did we
  decide about auth last week?", because the skill's description says when
  it applies.
- The skills don't search the files themselves. They run
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" find|recent ...`, so results
  are the same every time and fast. The skills pre-approve that command, so
  there's no permission prompt.
- `scripts/cli.mjs` is a plain JavaScript launcher like `hook.mjs`: it checks
  the Node version, then loads `scripts/cli.ts`.
- Search reads every log under the logs root, plus the current project's
  `SESSION_LOGGER_DIR` and its old `docs/sessions/logs/`, if they exist.
- **Privacy:** what `find` and `recent` print goes into your Claude
  conversation, like any file Claude reads. Only the matching turns, and the replies to
  matching prompts, are printed, never whole logs. The README says this plainly.

Verified on Claude Code 2.1.332: in a plugin skill, `${CLAUDE_PLUGIN_ROOT}`
and `$ARGUMENTS` are substituted, but inline `` !`command` `` lines are not
run. So the skill has Claude run the script through the Bash tool.

### 4. View in the browser

`/session-logger:view` writes one self-contained page,
`~/.claude/session-logger/logs/sessions.html`, and opens it in the default
browser.

- **Page:** projects in a sidebar, sessions newest first, the full
  conversation rendered from Markdown, and search across everything as you
  type. Works offline. Light and dark themes.
- **No network, enforced:** a Content Security Policy in the page
  (`default-src 'none'`, inline script and style only, `connect-src 'none'`)
  stops it loading or sending anything. The logs are embedded as JSON with
  `<` escaped, and the Markdown renderer escapes all HTML and only links
  `http:`/`https:` URLs, so text in a prompt or reply can't run as code.
- **Opening it:** the script launches the browser itself with `explorer.exe`
  (Windows), `open` (macOS), `xdg-open` (Linux) or `wslview` (WSL). It always prints the `file://` link too, which is what you use over
  SSH, in a headless Linux, or in Claude Code on the web.
- It's a snapshot: running the command again refreshes it.

## Security summary

| Risk | Before | After |
| --- | --- | --- |
| Log committed and pushed | `.gitignore` only, can be turned off | Outside any repo by default; in-repo folders get `.gitignore`, `info/exclude`, and a refusal if already tracked |
| Log copied by folder sync or exports | Copied with the project | Not in the project by default |
| Log read by a web page or other program over HTTP | n/a | No server |
| Viewer page loading or sending data | n/a | CSP blocks all network, content escaped |
| Old excerpts sent to Claude | n/a | Only when you run find or recent, matching turns only |

## Plan

| Step | Work | Tests |
| --- | --- | --- |
| 1 | `paths.ts`: default folder under the config dir; per-project name and hash. `store.ts`: hardening for in-repo folders (`.gitignore`, `info/exclude`, tracked check and fallback). Remove `SESSION_LOGGER_GITIGNORE`. | Default location is outside the project; two same-named projects get different folders; in-repo folder gets both ignores; a tracked folder falls back; the `.gitignore` is restored when changed |
| 2 | Title slug, file rename on first prompt, `title` and `project` front matter, `INDEX.md` rebuild. | Slug rules (Unicode, symbols-only, length); rename happens once and leaves one file; continued logs keep their name; index order and escaping |
| — | Docs for 1–2 (README, CHANGELOG, SECURITY, CONTRIBUTING); live run; commit on `feat/conversation-log`. | `npm run check`, `claude plugin validate`, a live `claude -p` session |
| 3 | `scripts/cli.mjs` + `cli.ts`, `lib/search.ts`; `skills/find`, `skills/recent`. | Word matching across turns, `--here`, ordering, snippet shortening, old-folder pickup; a live session where Claude answers from a past log |
| 4 | `view` in the CLI, `lib/viewer.ts` (HTML), browser launch; `skills/view`. `SESSION_LOGGER_NO_OPEN=1` for tests. | HTML escapes `</script>` and HTML in turns, CSP present, `javascript:` links not rendered; launcher picks the right command per platform |
| — | Docs for 3–4; mutation checks; open the PRs. | Full CI matrix |

## Open questions

- Should `recent` default to the current project instead of all projects?
  Starting with all projects, labelled by project.
- A very large log history makes `sessions.html` large. If that becomes a
  problem, the page can load one project at a time.
