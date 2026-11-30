---
name: view
description: Open all of the user's logged Claude Code conversations in their web browser, as one searchable page. Use when the user runs /session-logger:view, or asks to see, browse or read their session logs in a browser.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" view:*), PowerShell(node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" view:*)
---

Build the session viewer page and open it in the user's browser.

1. With the Bash tool, run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" view
   ```

2. Tell the user in one or two sentences what happened, using the command's
   output: the page opened in their browser, or it couldn't be opened here
   and they should open the `file://` link it printed. Mention that the page
   is a snapshot, and running `/session-logger:view` again refreshes it.

Don't read or summarize the page; it holds every logged conversation.
