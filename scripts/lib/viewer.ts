// Builds sessions.html: one self-contained page for reading every logged
// conversation in a browser. No server: the page is a file, opened directly.
//
// The page can't load or send anything: its Content Security Policy allows
// only its own inline script and style. Session data is embedded as JSON with
// `<` escaped, so no text in a log can close the script element, and the
// page's Markdown renderer escapes all text before formatting it.

import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Session } from "./search.ts"

const ASSETS = fileURLToPath(new URL("../viewer/", import.meta.url))

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ")

/** `\` + `u` + four hex digits: a JSON escape for one UTF-16 code unit. */
function jsonEscape(code: number): string {
  return "\\" + "u" + code.toString(16).padStart(4, "0")
}

/**
 * JSON that is safe inside a `<script>` element: every `<` is escaped, so no
 * text can close the element, and so are U+2028 and U+2029, which end a line
 * in older JavaScript parsers.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => jsonEscape(c.charCodeAt(0)))
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

export function renderViewer(sessions: Session[], generated: string): string {
  const data = sessions.map((s) => ({
    id: s.sessionId,
    title: s.title,
    project: s.project,
    projectName: path.basename(s.project) || s.project,
    started: s.started,
    file: s.file,
    turns: s.turns,
    summary: s.summary ?? null,
  }))
  const projects = new Set(data.map((d) => d.projectName)).size
  const css = fs.readFileSync(path.join(ASSETS, "viewer.css"), "utf8")
  const js = fs.readFileSync(path.join(ASSETS, "viewer.js"), "utf8")
  const meta = `${sessions.length} session${sessions.length === 1 ? "" : "s"} · ${projects} project${projects === 1 ? "" : "s"} · updated ${generated.slice(0, 16).replace("T", " ")} UTC`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Claude Code sessions</title>
<style>
${css}
</style>
</head>
<body>
<header>
<h1>Claude Code sessions</h1>
<input id="search" type="search" placeholder="Search prompts and replies  ( / )" aria-label="Search prompts and replies" autocomplete="off">
<span class="meta">${escapeHtml(meta)}</span>
</header>
<main>
<nav id="projects" aria-label="Projects"></nav>
<div id="sessions" aria-label="Sessions"></div>
<article id="conversation" aria-live="polite"></article>
</main>
<script type="application/json" id="data">${scriptJson(data)}</script>
<script>
${js}
</script>
</body>
</html>
`
}
