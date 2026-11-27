// Unit tests for the pure helpers in scripts/lib. They run in-process, so
// they're fast; behaviour across a whole session is tested in hook.test.ts.

import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { repoName } from "../scripts/lib/git.ts"
import { logFileName } from "../scripts/lib/paths.ts"
import { codeSpan, oneLine, parseLog, render, yamlString } from "../scripts/lib/render.ts"
import { turnMessages } from "../scripts/lib/transcript.ts"
import type { SessionEvent, StartEvent } from "../scripts/lib/types.ts"

const ID = "abcd1234-0000-4000-8000-000000000001"
const FULL = { mode: "full" } as const
const T = "2026-11-13T07:14:25.937Z"

function startEvent(overrides: Partial<StartEvent> = {}): StartEvent {
  return {
    type: "start",
    t: T,
    sessionId: ID,
    cwd: "/work/app",
    root: "/work/app",
    repo: "acme/app",
    branch: "main",
    source: "",
    late: false,
    log: "",
    ...overrides,
  }
}

test("paths: logFileName uses the UTC start minute and a short session id", () => {
  assert.equal(logFileName(T, ID), "2026-11-13_0714_abcd1234.md")
})

test("git: repoName reads SSH and HTTPS remotes", () => {
  assert.equal(repoName("git@github.com:playground/App.git"), "playground/App")
  assert.equal(repoName("https://github.com/playground/App"), "playground/App")
  assert.equal(repoName(""), "")
})

test("render: codeSpan survives backticks", () => {
  assert.equal(codeSpan("ls"), "`ls`")
  assert.equal(codeSpan("echo `date`"), "`` echo `date` ``")
  assert.equal(codeSpan("a``b"), "```a``b```")
})

test("render: oneLine flattens newlines and truncates", () => {
  assert.equal(oneLine("a\nb", 100), "a ⏎ b")
  assert.equal(oneLine("abcdef", 4), "abc…")
})

test("render: yamlString always double-quotes", () => {
  assert.equal(yamlString("#12-fix"), '"#12-fix"')
  assert.equal(yamlString("C:\\work\\a: b"), '"C:\\\\work\\\\a: b"')
  assert.equal(yamlString(undefined), '""')
})

test("render: nothing to render without a start event", () => {
  assert.equal(render([]), "")
})

test("render: front matter quotes values YAML would otherwise misread", () => {
  const md = render([startEvent({ cwd: "/work/a: b", root: "/work/a: b", branch: "#12-fix" })], FULL)
  assert.match(md, /^git_branch: "#12-fix"$/m)
  assert.match(md, /^cwd: "\/work\/a: b"$/m)
  assert.match(md, /^ended: ""$/m)
})

test("render: commands from other shells name the tool, long ones are cut", () => {
  const events: SessionEvent[] = [
    startEvent(),
    { type: "cmd", t: T, tool: "PowerShell", command: "Get-ChildItem", description: "" },
    { type: "cmd", t: T, tool: "Bash", command: "x".repeat(50), description: "" },
  ]
  const md = render(events, { ...FULL, maxCommand: 20 })
  assert.match(md, /\(PowerShell\) `Get-ChildItem`/)
  assert.match(md, /`x{19}…`/)
})

test("render: an unreadable git status says why, an empty one says clean", () => {
  const end = { type: "end", t: T, reason: "" } as const
  const unavailable = render([startEvent(), { ...end, gitStatus: null, gitError: "git was not found" }], FULL)
  assert.match(unavailable, /\*\*Final git status:\*\* unavailable \(git was not found\)/)
  const clean = render([startEvent(), { ...end, gitStatus: "" }], FULL)
  assert.match(clean, /```\nclean\n```/)
  const notRun = render([startEvent(), end], FULL)
  assert.match(notRun, /\*\*Final git status:\*\* not recorded/)
})

test("render: carried entries come before new ones", () => {
  const md = render([
    startEvent({ carried: { at: T, files: ["- `07:00:00` read `old.ts`"], commands: ["- `07:00:01` `echo old`"] } }),
    { type: "cmd", t: T, tool: "Bash", command: "echo new", description: "" },
  ], FULL)
  assert.match(md, /\*\*Continued:\*\* /)
  assert.match(md, /read `old\.ts`/)
  assert.match(md, /`echo old`\n- `07:14:25` `echo new`/)
})

test("parseLog: reads back what render wrote", () => {
  const md = render([
    startEvent({ late: true }),
    { type: "file", t: T, tool: "Read", verb: "read", path: "/work/app/a.ts" },
    { type: "cmd", t: T, tool: "Bash", command: "npm test", description: "" },
  ], FULL)
  const parsed = parseLog(md)
  assert.equal(parsed.sessionId, ID)
  assert.equal(parsed.started, T)
  assert.equal(parsed.late, true)
  assert.deepEqual(parsed.files, ["- `07:14:25` read `a.ts`"])
  assert.deepEqual(parsed.commands, ["- `07:14:25` `npm test`"])
})

test("parseLog: reads logs from before front matter was quoted", () => {
  const md = `---\nsession_id: ${ID}\nstarted: ${T}\n---\n\n## Files Touched\n\n## Commands Run\n- \`07:00:00\` \`ls\`\n`
  const parsed = parseLog(md)
  assert.equal(parsed.sessionId, ID)
  assert.equal(parsed.started, T)
  assert.deepEqual(parsed.commands, ["- `07:00:00` `ls`"])
  assert.equal(parseLog("no front matter").sessionId, "")
})

test("parseLog: reads the conversation back, even when a reply contains section headings", () => {
  const md = render([
    startEvent(),
    { type: "prompt", t: T, promptId: "p1", text: "Question" },
    { type: "reply", t: T, promptId: "p1", text: "Answer\n\n## Session End\n\nquoted heading" },
    { type: "cmd", t: T, tool: "Bash", command: "ls", description: "" },
  ], FULL)
  const parsed = parseLog(md)
  assert.equal(
    parsed.conversation,
    "### 07:14 — You\n\nQuestion\n\n### 07:14 — Claude\n\nAnswer\n\n## Session End\n\nquoted heading"
  )
  assert.deepEqual(parsed.commands, ["- `07:14:25` `ls`"])
})

test("parseLog: reads the conversation layout back, headings and all", () => {
  const reply = "Answer\n\n## Commands Run\n- `07:00:00` `not a command`\n\n## Session End"
  const md = render([
    startEvent({ late: true }),
    { type: "prompt", t: T, promptId: "p1", text: "Question mentioning logging began mid-session" },
    { type: "reply", t: T, promptId: "p1", text: reply },
  ])
  const parsed = parseLog(md)
  assert.equal(parsed.sessionId, ID)
  assert.equal(parsed.late, true)
  assert.equal(
    parsed.conversation,
    `### 07:14 — You\n\nQuestion mentioning logging began mid-session\n\n### 07:14 — Claude\n\n${reply}`
  )
  assert.deepEqual(parsed.commands, [], "a reply's text isn't read as commands")

  const early = render([startEvent(), { type: "prompt", t: T, promptId: "p1", text: "logging began mid-session" }])
  assert.equal(parseLog(early).late, false, "only the note above the turns counts")
})

test("render: the default layout is only the conversation", () => {
  const md = render([
    startEvent({ late: true }),
    { type: "prompt", t: T, promptId: "p1", text: "Question" },
    { type: "cmd", t: T, tool: "Bash", command: "ls", description: "" },
    { type: "reply", t: T, promptId: "p1", text: "Answer" },
    { type: "end", t: T, reason: "", gitStatus: "" },
  ])
  assert.equal(
    md,
    [
      "---",
      `session_id: "${ID}"`,
      `started: "${T}"`,
      `ended: "${T}"`,
      "---",
      "",
      "# Claude Code Session: app",
      "",
      "_Logging began mid-session._",
      "",
      "### 07:14 — You",
      "",
      "Question",
      "",
      "### 07:14 — Claude",
      "",
      "Answer",
      "",
    ].join("\n")
  )
})

test("transcript: finds a turn that starts beyond the first chunk read", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-logger-transcript-"))
  const file = path.join(dir, "t.jsonl")
  const filler = JSON.stringify({ type: "attachment", data: "x".repeat(1000) })
  const lines = [
    JSON.stringify({ type: "user", promptId: "p1", message: { content: "Go" } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Starting." }] } }),
    ...Array.from({ length: 600 }, () => filler), // ~600 KB, past the first 256 KB chunk
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Finished." }] } }),
  ]
  fs.writeFileSync(file, lines.join("\n") + "\n")
  assert.deepEqual(turnMessages(file, "p1"), ["Starting.", "Finished."])
  assert.equal(turnMessages(file, "missing"), null)
  assert.equal(turnMessages(path.join(dir, "nope.jsonl"), "p1"), null)
})
