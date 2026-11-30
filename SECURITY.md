# Security policy

session-logger writes your prompts and Claude's replies to disk (and, in its
full mode, the shell commands Claude runs), and any of them can contain a
token or password. We treat
anything that leaks those logs, or writes them somewhere the user didn't
expect, as a security issue.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository.

Include what you did, what you expected, what happened, and your OS, Node.js
and Claude Code versions. We aim to reply within 7 days and will credit you in
the release notes unless you'd rather we didn't.

## Supported versions

Only the latest release gets fixes.

## In scope

- Logs or event files written outside the configured locations
- Logs ending up somewhere git would commit them, or outside
  `~/.claude/session-logger/` or the folder `SESSION_LOGGER_DIR` names
- Path traversal through hook input (for example a crafted `session_id`)
- Anything that lets hook input run code
- Text in a prompt or reply running as script, or loading anything, in
  `sessions.html` (the `/session-logger:view` page)
- `find` or `recent` printing more of a log than the matching turns, the
  replies to them and the summary
- A session summary being sent anywhere other than the Claude account and
  provider the session used, or the summary run getting tools, plugins,
  hooks, MCP servers or settings
- Text in a log making the summary run do anything other than write a
  summary, or a summary changing anything in the log besides its title,
  `summary`, `first_prompt`, Summary section and file name

## Out of scope

- Secrets that appear in a log, or in its summary, because they were in a
  prompt, a reply or a command. That is documented behaviour; logs are kept outside your projects
  and out of git.
- A log committed on purpose, for example with `git add -f` into a
  `SESSION_LOGGER_DIR` inside a repository.
