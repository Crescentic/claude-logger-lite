---
name: recent
description: List the user's most recent Claude Code sessions, which the session-logger plugin keeps as local Markdown logs. Use when the user asks what they worked on recently, or for their last sessions, or runs /session-logger:recent.
argument-hint: "[number of sessions]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" recent:*), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" recent:*)
---

List the user's latest logged Claude Code sessions.

Arguments: $ARGUMENTS

1. With the Bash tool, run this command. If the arguments include a number, add
   `--limit <number>`. If they mention this project (or "here"), add `--here`.

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" recent
   ```

2. Show the list as the command printed it: when each session started (UTC),
   its project, its first prompt and how many prompts it had, with each log
   path as a link. Don't add commentary unless the user asked a question.
