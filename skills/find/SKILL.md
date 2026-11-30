---
name: find
description: Search the user's past Claude Code conversations, which the session-logger plugin keeps as local Markdown logs. Use when the user asks what was said, asked, decided or done in an earlier session, such as "what did we decide about auth last week?" or "find the session where we fixed the login bug", or runs /session-logger:find.
argument-hint: <words to search for>
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" find:*), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" find:*)
---

Search the user's logged Claude Code sessions and answer from them.

Search for: $ARGUMENTS

1. Choose 1 to 4 search words. If words are given above, use them as they
   are. Otherwise take them from the user's question, preferring specific
   ones (names, files, error messages, features) over common words. A
   session matches only if it contains every word, and words match inside
   longer words ("auth" finds "OAuth").
2. With the Bash tool, run this command, with each word as its own argument after `--`:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" find -- <word> <word>
   ```

   Add `--here` before `--` only if the user asked about the current project.
   If nothing matches, try once more with fewer or different words.
3. Answer the user's question from the results: what was asked or decided,
   in which project, and when (times are UTC). Link each session you rely on
   by its `Log:` path. If you need more than the excerpts show, read that log
   file.
4. If nothing is found, say so and mention which words you tried.

Quote only what the answer needs. Logs can contain secrets the user pasted
into a prompt, so never print a whole log.
