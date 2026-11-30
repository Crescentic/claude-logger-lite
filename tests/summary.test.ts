// Tests for session summaries: the pieces in-process, and the hooks end to
// end with a fake `claude` (tests/fixtures/fake-claude.mjs).

import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { parseLog, render } from "../scripts/lib/render.ts"
import {
  childEnv,
  claudeCommand,
  MAX_INPUT,
  needsSummary,
  parseAnswer,
  summaryInput,
} from "../scripts/lib/summary.ts"
import type { Env, SessionEvent, StartEvent, SummaryEvent } from "../scripts/lib/types.ts"

const HOOK = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url))
const CLI = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url))
const FAKE = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url))

// ---------- in-process ----------

const START: StartEvent = {
  type: "start",
  t: "2026-11-30T07:00:00.000Z",
  sessionId: "abcd1234-0000-4000-8000-000000000001",
  cwd: "/work/app",
  root: "/work/app",
  repo: "",
  branch: "",
  source: "startup",
  late: false,
  log: "/logs/2026-11-30_0700_abcd1234.md",
}

function prompt(text: string, id: string): SessionEvent {
  return { type: "prompt", t: "2026-11-30T07:01:00.000Z", promptId: id, text }
}
function reply(text: string, id: string): SessionEvent {
  return { type: "reply", t: "2026-11-30T07:02:00.000Z", promptId: id, text }
}
function summary(prompts: number, title = "Login page with OAuth"): SummaryEvent {
  return {
    type: "summary",
    t: "2026-11-30T08:00:00.000Z",
    model: "haiku",
    prompts,
    title,
    summary: "Added a login page.",
    tasks: [{ asked: "Add a login page", done: "Added it | with OAuth", status: "done" }],
  }
}

function answer(data: unknown, extra: object = {}): string {
  return JSON.stringify({ type: "result", is_error: false, structured_output: data, ...extra })
}

test("summary: a good answer is accepted and tidied", () => {
  const got = parseAnswer(
    answer({ title: '"Login page with OAuth."', summary: "Line one\nline two", tasks: [{ asked: "a", done: "b", status: "done" }] })
  )
  assert.deepEqual(got, {
    title: "Login page with OAuth",
    summary: "Line one ⏎ line two",
    tasks: [{ asked: "a", done: "b", status: "done" }],
  })
  // Older Claude Code: the JSON in `result`.
  const fromResult = parseAnswer(JSON.stringify({ result: JSON.stringify({ title: "Fix the build", summary: "s", tasks: [] }) }))
  assert.equal(typeof fromResult === "object" && fromResult.title, "Fix the build")
})

test("summary: bad answers are refused with a reason", () => {
  assert.match(String(parseAnswer("hello")), /didn't print JSON/)
  assert.match(String(parseAnswer(JSON.stringify({ is_error: true, result: "Not logged in" }))), /Not logged in/)
  assert.match(String(parseAnswer(answer({ title: "x", summary: "s", tasks: [] }))), /unusable title/)
  assert.match(String(parseAnswer(answer({ title: "y".repeat(90), summary: "s", tasks: [] }))), /unusable title/)
  assert.match(String(parseAnswer(answer({ title: "Fix it", summary: "", tasks: [] }))), /empty summary/)
  assert.match(String(parseAnswer(answer({ title: "Fix it", summary: "s" }))), /no task list/)
  assert.match(
    String(parseAnswer(answer({ title: "Fix it", summary: "s", tasks: [{ asked: "a", done: "b", status: "maybe" }] }))),
    /unusable task/
  )
})

test("summary: the input keeps prompts whole, cuts long replies, and skips the plugin's commands", () => {
  const long = "r".repeat(MAX_INPUT)
  const events: SessionEvent[] = [
    START,
    prompt("Add a login page", "p1"),
    reply(long, "p1"),
    prompt("/session-logger:find login", "p2"),
    reply("Found one session.", "p2"),
    prompt("Now fix the flaky test", "p3"),
    reply(long, "p3"),
  ]
  const input = summaryInput(START, events, "conversation")
  assert.ok(input.length <= MAX_INPUT + 200, `input is ${input.length} characters`)
  assert.match(input, /^Project: app/)
  assert.match(input, /### You\n\nAdd a login page/)
  assert.match(input, /### You\n\nNow fix the flaky test/)
  assert.match(input, /characters left out/)
  assert.doesNotMatch(input, /session-logger:find|Found one session/)
})

test("summary: full mode adds the files touched and commands run", () => {
  const events: SessionEvent[] = [
    START,
    prompt("Fix it", "p1"),
    { type: "file", t: START.t, tool: "Edit", verb: "edit", path: "/work/app/login.ts" },
    { type: "cmd", t: START.t, tool: "Bash", command: "npm test", description: "" },
    reply("Fixed.", "p1"),
  ]
  const full = summaryInput(START, events, "full")
  assert.match(full, /### Files touched\n\n- edit \/work\/app\/login.ts/)
  assert.match(full, /### Commands run\n\n- npm test/)
  assert.doesNotMatch(summaryInput(START, events, "conversation"), /Files touched/)
})

test("summary: needed when prompts aren't covered, until three failures in a row", () => {
  const base: SessionEvent[] = [START, prompt("Add a login page", "p1"), reply("Done.", "p1")]
  assert.equal(needsSummary(START, [START]), false, "no prompts")
  assert.equal(needsSummary(START, [START, prompt("/session-logger:view", "p1")]), false, "only the plugin's commands")
  assert.equal(needsSummary(START, base), true)
  assert.equal(needsSummary(START, [...base, summary(1)]), false, "covered")
  assert.equal(needsSummary(START, [...base, summary(1), prompt("More", "p2")]), true, "continued after the summary")
  const failure: SessionEvent = { type: "summary-error", t: START.t, error: "offline" }
  assert.equal(needsSummary(START, [...base, failure, failure]), true)
  assert.equal(needsSummary(START, [...base, failure, failure, failure]), false)
})

test("summary: finds claude, and never through a shell on Windows", () => {
  assert.deepEqual(claudeCommand({ SESSION_LOGGER_CLAUDE: "/x/fake.mjs" }, "linux"), [process.execPath, "/x/fake.mjs"])
  assert.deepEqual(claudeCommand({ CLAUDE_CODE_EXECPATH: "C:\\cc\\claude.exe" }, "win32"), ["C:\\cc\\claude.exe"])
  assert.deepEqual(
    claudeCommand({ SESSION_LOGGER_CLAUDE: "/a/claude", CLAUDE_CODE_EXECPATH: "/b/claude" }, "linux"),
    ["/a/claude"],
    "the setting wins"
  )
  assert.equal(claudeCommand({ SESSION_LOGGER_CLAUDE: "C:\\npm\\claude.cmd" }, "win32"), null)
  assert.equal(claudeCommand({ PATH: "" }, "linux"), null)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-logger-path-"))
  fs.writeFileSync(path.join(dir, "claude"), "")
  assert.deepEqual(claudeCommand({ PATH: dir }, "linux"), [path.join(dir, "claude")])
})

test("summary: the model's run is cut off from the session and doesn't log itself", () => {
  const env = childEnv({
    CLAUDE_CODE_SESSION_ID: "s",
    CLAUDECODE: "1",
    CLAUDE_CODE_MESSAGING_TOKEN: "t",
    CLAUDE_CODE_USE_BEDROCK: "1",
    PATH: "/bin",
  })
  assert.equal(env.SESSION_LOGGER_DISABLE, "1")
  assert.equal(env.CLAUDE_CODE_SESSION_ID, undefined)
  assert.equal(env.CLAUDECODE, undefined)
  assert.equal(env.CLAUDE_CODE_MESSAGING_TOKEN, undefined)
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, "1", "provider settings stay")
  assert.equal(env.PATH, "/bin")
})

test("summary: rendered above the conversation, in both layouts, and read back", () => {
  const events: SessionEvent[] = [START, prompt("Add a login page", "p1"), reply("Done.", "p1"), summary(1)]
  for (const mode of ["conversation", "full"] as const) {
    const md = render(events, { mode })
    assert.match(md, /^title: "Login page with OAuth"$/m, mode)
    assert.match(md, /^summary: "Added a login page\."$/m, mode)
    assert.match(md, /^first_prompt: "Add a login page"$/m, mode)
    assert.match(md, /## Summary\n\nAdded a login page\.\n\n\| You asked \| What was done \| Status \|/, mode)
    assert.match(md, /\| Add a login page \| Added it \\\| with OAuth \| done \|/, mode)
    assert.ok(md.indexOf("## Summary") < md.indexOf("— You"), `${mode}: summary comes first`)
    const back = parseLog(md)
    assert.equal(back.title, "Login page with OAuth")
    assert.equal(back.firstPrompt, "Add a login page")
    assert.deepEqual(back.summary, {
      title: "Login page with OAuth",
      summary: "Added a login page.",
      tasks: [{ asked: "Add a login page", done: "Added it | with OAuth", status: "done" }],
    })
    assert.match(back.conversation, /^### \d\d:\d\d — You\n\nAdd a login page/, `${mode}: conversation intact`)
  }
  const plain = parseLog(render([START, prompt("Hi", "p1")]))
  assert.equal(plain.summary, undefined)
  assert.equal(plain.firstPrompt, "Hi")
})

// ---------- end to end ----------

interface Box {
  base: string
  project: string
  record: string
  env: Env
}

function sandbox(extra: Env = {}): Box {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "session-logger-sum-"))
  const project = path.join(base, "app")
  fs.mkdirSync(project)
  const record = path.join(base, "calls.jsonl")
  const env: Env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: path.join(base, "config"),
    SESSION_LOGGER_CLAUDE: FAKE,
    FAKE_CLAUDE_RECORD: record,
    CLAUDE_CODE_SESSION_ID: "the-running-session",
    ...extra,
  }
  for (const key of ["SESSION_LOGGER_DIR", "SESSION_LOGGER_DISABLE", "SESSION_LOGGER_MODE", "SESSION_LOGGER_SUMMARY"]) {
    if (!(key in extra)) delete env[key]
  }
  return { base, project, record, env }
}

const ID = "abcd1234-0000-4000-8000-000000000001"

function hook(box: Box, args: string[], input: object = {}, extra: Env = {}): void {
  const r = spawnSync(process.execPath, [HOOK, ...args], {
    input: JSON.stringify({ session_id: ID, cwd: box.project, ...input }),
    env: { ...box.env, ...extra },
    encoding: "utf8",
    cwd: box.project, // As Claude Code runs hooks.
  })
  assert.equal(r.status, 0, r.stderr)
}

function turn(box: Box, text: string, answerText: string, id: string): void {
  hook(box, ["prompt"], { prompt: text, prompt_id: id })
  hook(box, ["stop"], { prompt_id: id, last_assistant_message: answerText })
}

function logDir(box: Box): string {
  const root = path.join(box.base, "config", "session-logger", "logs")
  const [folder = ""] = fs.readdirSync(root)
  return path.join(root, folder)
}

function logs(box: Box): string[] {
  return fs.readdirSync(logDir(box)).filter((n) => n.endsWith(".md") && n !== "INDEX.md")
}

function calls(box: Box): { args: string[]; input: string; cwd: string; env: Record<string, string | null> }[] {
  try {
    return fs.readFileSync(box.record, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
  } catch {
    return []
  }
}

function events(box: Box): SessionEvent[] {
  const file = path.join(box.base, "config", "session-logger", "sessions", `${ID}.jsonl`)
  return fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as SessionEvent)
}

test("e2e: summarize renames the log, writes the summary and updates the index", () => {
  const box = sandbox()
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page please", "Added /login.", "p1")
  assert.equal(logs(box).length, 1)
  assert.match(logs(box)[0] ?? "", /_add-a-login-page-please_abcd1234\.md$/)

  hook(box, ["summarize", ID])
  const [name = ""] = logs(box)
  assert.equal(logs(box).length, 1, "the old name is gone")
  assert.match(name, /_login-page-with-oauth_abcd1234\.md$/)
  const md = fs.readFileSync(path.join(logDir(box), name), "utf8")
  assert.match(md, /^first_prompt: "Add a login page please"$/m)
  assert.match(md, /\| Deploy it \|  \| not done \|/)
  const index = fs.readFileSync(path.join(logDir(box), "INDEX.md"), "utf8")
  assert.match(index, /\[Login page with OAuth\]\(<[^>]*login-page-with-oauth_abcd1234\.md>\)/)

  // How claude was run.
  const [call] = calls(box)
  assert.ok(call)
  const flag = (name: string) => call.args[call.args.indexOf(name) + 1]
  assert.equal(flag("--model"), "haiku")
  assert.equal(flag("--tools"), "", "no tools")
  assert.equal(flag("--setting-sources"), "", "no settings, so no plugins or hooks")
  assert.ok(call.args.includes("--strict-mcp-config"))
  assert.ok(call.args.includes("--no-session-persistence"))
  assert.match(call.input, /### You\n\nAdd a login page please/)
  assert.equal(call.env.SESSION_LOGGER_DISABLE, "1")
  assert.equal(call.env.CLAUDE_CODE_SESSION_ID, null)
  assert.notEqual(path.resolve(call.cwd), path.resolve(box.project), "not run in the project")

  // Already covered: no second call. A new prompt: summarized again.
  hook(box, ["summarize", ID])
  assert.equal(calls(box).length, 1)
  turn(box, "Also deploy it", "Deployed.", "p2")
  hook(box, ["summarize", ID], {}, { FAKE_CLAUDE_TITLE: "Login page and deploy" })
  assert.equal(calls(box).length, 2)
  assert.deepEqual(logs(box).map((n) => n.replace(/^.*?_\d{4}_/, "")), ["login-page-and-deploy_abcd1234.md"])
})

test("e2e: a failed summary keeps the first-prompt title, and gives up after three", () => {
  const box = sandbox({ FAKE_CLAUDE_MODE: "error" })
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  for (let i = 0; i < 4; i++) hook(box, ["summarize", ID])
  assert.equal(calls(box).length, 3)
  assert.match(logs(box)[0] ?? "", /_add-a-login-page_abcd1234\.md$/)
  const errors = events(box).filter((e) => e.type === "summary-error")
  assert.equal(errors.length, 3)
  assert.match(JSON.stringify(errors[0]), /Not logged in/)

  const garbage = sandbox({ FAKE_CLAUDE_MODE: "exit" })
  hook(garbage, ["start"], { source: "startup" })
  turn(garbage, "Hi there", "Hello.", "p1")
  hook(garbage, ["summarize", ID])
  assert.match(JSON.stringify(events(garbage).at(-1)), /claude exited with 3: boom/)
})

test("e2e: ending a session summarizes it in the background", async () => {
  const box = sandbox()
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  hook(box, ["end"], { reason: "prompt_input_exit" })
  for (let i = 0; i < 100 && !logs(box).some((n) => n.includes("login-page-with-oauth")); i++) {
    await new Promise((r) => setTimeout(r, 100))
  }
  assert.match(logs(box).join(), /_login-page-with-oauth_abcd1234\.md/)
})

test("e2e: SESSION_LOGGER_SUMMARY=off calls no model", async () => {
  const box = sandbox({ SESSION_LOGGER_SUMMARY: "off" })
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  hook(box, ["end"], { reason: "other" })
  await new Promise((r) => setTimeout(r, 2000))
  assert.equal(calls(box).length, 0)
  assert.match(logs(box)[0] ?? "", /_add-a-login-page_/)
})

test("e2e: catch-up summarizes sessions idle for an hour, not active ones", () => {
  const box = sandbox()
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  const file = path.join(box.base, "config", "session-logger", "sessions", `${ID}.jsonl`)

  hook(box, ["catch-up"])
  assert.equal(calls(box).length, 0, "still active")
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
  fs.utimesSync(file, twoHoursAgo, twoHoursAgo)
  hook(box, ["catch-up"])
  assert.equal(calls(box).length, 1)
  assert.match(logs(box)[0] ?? "", /_login-page-with-oauth_/)
})

test("e2e: catch-up leaves sessions older than three days alone", () => {
  const box = sandbox()
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  const file = path.join(box.base, "config", "session-logger", "sessions", `${ID}.jsonl`)
  const fourDaysAgo = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)
  const lines = fs.readFileSync(file, "utf8").split("\n")
  const start = JSON.parse(lines[0] ?? "{}") as StartEvent
  lines[0] = JSON.stringify({ ...start, t: fourDaysAgo.toISOString() })
  fs.writeFileSync(file, lines.join("\n"))
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
  fs.utimesSync(file, twoHoursAgo, twoHoursAgo)
  hook(box, ["catch-up"])
  assert.equal(calls(box).length, 0)
})

test("e2e: a summary survives its event file being lost, and find and recent use it", () => {
  const box = sandbox()
  hook(box, ["start"], { source: "startup" })
  turn(box, "Add a login page", "Added.", "p1")
  hook(box, ["summarize", ID])
  fs.rmSync(path.join(box.base, "config", "session-logger", "sessions", `${ID}.jsonl`))
  turn(box, "One more thing", "Done.", "p2")
  const md = fs.readFileSync(path.join(logDir(box), logs(box)[0] ?? ""), "utf8")
  assert.match(md, /^title: "Login page with OAuth"$/m)
  assert.match(md, /## Summary\n\nAdded a login page with OAuth \\?\| PKCE/)
  assert.match(md, /^first_prompt: "Add a login page"$/m)

  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: box.project, env: box.env, encoding: "utf8" }).stdout
  const found = cli("find", "--", "pkce")
  assert.match(found, /^1 of 1 session/, "found through the summary")
  assert.match(found, /^Summary: Added a login page with OAuth \| PKCE/m)
  assert.match(cli("recent"), /· Login page with OAuth · 2 prompts\n {2}Summary: /)
})

test("viewer: the summary is embedded as data and can't break out of the page", async () => {
  const { renderViewer } = await import("../scripts/lib/viewer.ts")
  const html = renderViewer(
    [
      {
        file: "/logs/a.md",
        sessionId: "a",
        title: "Login page",
        project: "/work/app",
        started: START.t,
        ended: "",
        prompts: 1,
        turns: [{ who: "You", time: "07:00", text: "hi" }],
        summary: {
          title: "Login page",
          summary: "</script><img src=x onerror=alert(1)>",
          tasks: [{ asked: "<b>bold</b>", done: "ok", status: "done" }],
        },
      },
    ],
    START.t
  )
  assert.doesNotMatch(html, /<img src=x/)
  assert.doesNotMatch(html, /<b>bold/)
  assert.equal(html.match(/<\/script>/g)?.length, 2, "only the page's own two scripts end")
  assert.match(html, /"summary":\{"title":"Login page"/)
})
