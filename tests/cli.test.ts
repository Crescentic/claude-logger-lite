// Tests for find and recent: the search helpers in-process, and the command
// line end to end, against logs written by the real hook.

import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { findSessions, searchWords, snippet, splitTurns, type Session } from "../scripts/lib/search.ts"
import { opener } from "../scripts/lib/open.ts"
import type { Env } from "../scripts/lib/types.ts"
import { renderViewer } from "../scripts/lib/viewer.ts"

const HOOK = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url))
const CLI = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url))

// ---------- helpers, in-process ----------

function session(title: string, turns: [string, string][], started = "2026-11-13T07:14:00.000Z"): Session {
  return {
    file: `/logs/${title}.md`,
    sessionId: title,
    title,
    project: "/work/app",
    started,
    ended: "",
    prompts: turns.length,
    turns: turns.flatMap(([you, claude]) => [
      { who: "You" as const, time: "07:14", text: you },
      { who: "Claude" as const, time: "07:15", text: claude },
    ]),
  }
}

test("search: splitTurns reads turns back, keeping headings inside a reply", () => {
  const turns = splitTurns("### 07:14 — You\n\nQuestion\n\n### 07:15 — Claude\n\nAnswer\n\n## Heading\n\nmore")
  assert.deepEqual(turns, [
    { who: "You", time: "07:14", text: "Question" },
    { who: "Claude", time: "07:15", text: "Answer\n\n## Heading\n\nmore" },
  ])
})

test("search: a session matches only if it has every word, anywhere in it", () => {
  const sessions = [
    session("login", [["Add a login page", "Done, with OAuth."]]),
    session("other", [["Add a login page", "Done."]]),
  ]
  const matches = findSessions(sessions, searchWords(["LOGIN", "auth"]))
  assert.deepEqual(matches.map((m) => m.session.title), ["login"], "words are case-insensitive and match inside words")
  assert.equal(matches[0]?.turns.length, 2)
  assert.deepEqual(findSessions(sessions, []), [])
})

test("search: this plugin's own commands, and the replies to them, aren't searched", () => {
  const s = session("s", [
    ["/session-logger:find login", "One session mentions login."],
    ["Fix the build", "Fixed."],
  ])
  assert.deepEqual(findSessions([s], ["login"]), [])
  assert.equal(findSessions([s], ["build"]).length, 1)
  // The title is the first prompt, here a find command: it doesn't count either.
  const own = session("/session-logger:find peru", [
    ["/session-logger:find peru", "Found one."],
    ["Thanks", "You're welcome."],
  ])
  assert.deepEqual(findSessions([own], ["peru"]), [])
})

test("search: a matching prompt comes with Claude's reply, even when the reply doesn't match", () => {
  const s = session("peru", [["What is the capital of Peru?", "Lima"]])
  const [match] = findSessions([s], ["peru"])
  assert.equal(match?.turns.length, 1)
  assert.equal(match?.turns[0]?.reply?.snippet, "Lima")
  // A reply that matches itself is shown once, as its own turn.
  const both = findSessions([session("both", [["Peru?", "Peru is in South America."]])], ["peru"])
  assert.equal(both[0]?.turns.length, 2)
  assert.equal(both[0]?.turns[0]?.reply, undefined)
})

test("search: snippet cuts long text around the first match", () => {
  const long = "a ".repeat(300) + "needle " + "b ".repeat(300)
  const cut = snippet(long, ["needle"])
  assert.match(cut, /^….*needle.*…$/)
  assert.ok(cut.length <= 242)
  assert.equal(snippet("short\n\ntext", ["x"]), "short text")
})

// ---------- the command line ----------

interface Box {
  base: string
  config: string
  env: Env
}

function sandbox(): Box {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "session-logger-cli-"))
  const config = path.join(base, "config")
  const env: Env = { ...process.env, CLAUDE_CONFIG_DIR: config, SESSION_LOGGER_SUMMARY: "off" }
  for (const key of ["SESSION_LOGGER_DIR", "SESSION_LOGGER_DISABLE", "SESSION_LOGGER_MODE"]) delete env[key]
  return { base, config, env }
}

function project(box: Box, name: string): string {
  const dir = path.join(box.base, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

let counter = 0
function converse(box: Box, cwd: string, prompt: string, reply: string): void {
  const id = `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`
  const base = { session_id: id, cwd }
  const send = (event: string, input: object) => {
    const r = spawnSync(process.execPath, [HOOK, event], { input: JSON.stringify(input), env: box.env })
    assert.equal(r.status, 0)
  }
  send("prompt", { ...base, prompt_id: "p1", prompt })
  send("stop", { ...base, prompt_id: "p1", last_assistant_message: reply })
}

function cli(box: Box, cwd: string, ...args: string[]): { out: string; code: number | null } {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: box.env, encoding: "utf8" })
  return { out: r.stdout, code: r.status }
}

test("cli: find searches every project, or only this one with --here", () => {
  const box = sandbox()
  const app = project(box, "app")
  const api = project(box, "api")
  converse(box, app, "How should we do auth?", "Use OAuth with PKCE.")
  converse(box, api, "Add auth to the API", "Added JWT auth middleware.")
  converse(box, api, "Fix the flaky test", "It was a race; fixed.")

  const all = cli(box, app, "find", "--", "auth")
  assert.equal(all.code, 0)
  assert.match(all.out, /^2 of 3 sessions in all projects contain "auth"\./)
  assert.match(all.out, /· app · How should we do auth\?/)
  assert.match(all.out, /· api · Add auth to the API/)
  assert.match(all.out, /- \d\d:\d\d Claude: Use OAuth with PKCE\./)
  assert.match(all.out, /^Log: .*\.md$/m)

  const here = cli(box, app, "find", "--here", "auth")
  assert.match(here.out, /^1 of 1 session in this project contains "auth"/)
  assert.doesNotMatch(here.out, /JWT/)

  assert.match(cli(box, app, "find", "kubernetes").out, /^No sessions in all projects contain "kubernetes"/)
})

test("cli: recent lists the newest sessions first, and --limit caps them", () => {
  const box = sandbox()
  const app = project(box, "app")
  converse(box, app, "First", "1")
  converse(box, app, "Second", "2")
  const out = cli(box, app, "recent", "--limit", "1").out
  assert.match(out, /^The 1 most recent of 2 sessions in all projects:/)
  assert.equal(out.match(/^- /gm)?.length, 1)
  assert.match(cli(box, project(box, "empty"), "recent", "--here").out, /No logged sessions in this project yet/)
})

test("cli: sessions that only ran this plugin's commands are left out; answers come with the prompt", () => {
  const box = sandbox()
  const app = project(box, "app")
  converse(box, app, "What is the capital of Peru?", "Lima")
  converse(box, app, "/session-logger:find peru", "One session asked about Peru.")
  converse(box, app, "/session-logger:view", "Opened it.")

  const found = cli(box, app, "find", "--", "peru")
  assert.match(found.out, /^1 of 1 session in all projects contains "peru"/)
  assert.match(found.out, /^- \d\d:\d\d You: What is the capital of Peru\?\n {2}\d\d:\d\d Claude: Lima$/m)
  assert.match(cli(box, app, "recent").out, /^The 1 most recent of 1 session in all projects:/)
})

test("cli: logs from 0.2.0, inside the project, are found too", () => {
  const box = sandbox()
  const app = project(box, "app")
  const legacy = path.join(app, "docs", "sessions", "logs")
  fs.mkdirSync(legacy, { recursive: true })
  fs.writeFileSync(
    path.join(legacy, "2026-11-01_0900_abcdef12.md"),
    '---\nsession_id: "abcdef12-0000"\nstarted: "2026-11-01T09:00:00.000Z"\n---\n\n# Claude Code Session: app\n\n## Conversation\n\n### 09:00 — You\n\nOld question about caching\n\n## Files Touched\n'
  )
  assert.match(cli(box, app, "find", "caching").out, /Old question about caching/)
})

test("cli: bad usage says how to use it", () => {
  const box = sandbox()
  const app = project(box, "app")
  for (const args of [[], ["nope"], ["find"], ["recent", "--limit", "0"], ["find", "--wat", "x"]]) {
    const r = cli(box, app, ...args)
    assert.equal(r.code, 2, args.join(" "))
    assert.match(r.out, /Usage:/)
  }
})

// ---------- view ----------

test("viewer: a reply can't break out of the page's data or run as code", () => {
  const s = session("t", [["Hi </script><script>alert(1)</script>", "<img src=x onerror=alert(1)> [x](javascript:alert(1))"]])
  const html = renderViewer([s], "2026-11-30T05:00:00.000Z")
  const data = /<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ""
  assert.doesNotMatch(data, /</, "every < in the data is escaped")
  assert.equal(JSON.parse(data)[0].turns[0].text, "Hi </script><script>alert(1)</script>")
  assert.equal(html.match(/<script/g)?.length, 2, "only the page's own two script elements")
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">/)
})

test("viewer: the browser is only opened where there is one", () => {
  assert.deepEqual(opener("/f.html", {}, "darwin"), { command: "open", args: ["/f.html"] })
  assert.deepEqual(opener("C:\\f.html", {}, "win32"), { command: "explorer.exe", args: ["C:\\f.html"] })
  assert.deepEqual(opener("/f.html", { DISPLAY: ":0" }, "linux", "Linux version 6.8.0-azure"), { command: "xdg-open", args: ["/f.html"] })
  assert.deepEqual(opener("/f.html", { WSL_DISTRO_NAME: "Ubuntu" }, "linux"), { command: "wslview", args: ["/f.html"] })
  assert.ok("skip" in opener("/f.html", {}, "linux", "Linux version 6.8.0"), "no display")
  assert.equal((opener("/f.html", {}, "linux", "Linux version 5.15.0-microsoft-standard-WSL2") as { command: string }).command, "wslview")
  assert.ok("skip" in opener("/f.html", { SSH_CONNECTION: "1 2 3 4" }, "darwin"))
  assert.ok("skip" in opener("/f.html", { SESSION_LOGGER_NO_OPEN: "1" }, "darwin"))
})

test("cli: view writes one page with every session and prints its link", () => {
  const box = sandbox()
  box.env.SESSION_LOGGER_NO_OPEN = "1"
  converse(box, project(box, "app"), "How should we do auth?", "Use OAuth.")
  converse(box, project(box, "api"), "Fix the flaky test", "Fixed.")
  const r = cli(box, box.base, "view")
  assert.equal(r.code, 0)
  assert.match(r.out, /with 2 sessions\.\nNot opened in a browser: SESSION_LOGGER_NO_OPEN is set\. Open this link: file:\/\/\S+sessions\.html/)
  const html = fs.readFileSync(path.join(box.config, "session-logger", "logs", "sessions.html"), "utf8")
  assert.match(html, /How should we do auth\?/)
  assert.match(html, /Fix the flaky test/)
  assert.match(html, /2 sessions · 2 projects/)
})
