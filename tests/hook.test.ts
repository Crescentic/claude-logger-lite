import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process"
import { fileURLToPath } from "node:url"
import { projectFolderName } from "../scripts/lib/paths.ts"
import type { Env } from "../scripts/lib/types.ts"

// End-to-end tests: they run the hook the way Claude Code does, through the
// launcher, as a separate process, with JSON on stdin. Pure helpers are unit
// tested in lib.test.ts.
const SCRIPT = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url))

interface Sandbox {
  base: string
  config: string
  project: string
  env: Env
}

// Most tests here cover the full log (files, commands, git status). Pass
// "conversation" for the default.
function sandbox(mode: "full" | "conversation" = "full"): Sandbox {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "session-logger-"))
  const config = path.join(base, "config")
  const project = path.join(base, "project")
  fs.mkdirSync(project)
  const env: Env = { ...process.env, CLAUDE_CONFIG_DIR: config, SESSION_LOGGER_SUMMARY: "off" }
  delete env.SESSION_LOGGER_DIR
  delete env.SESSION_LOGGER_DISABLE
  delete env.SESSION_LOGGER_REPLIES
  if (mode === "full") env.SESSION_LOGGER_MODE = "full"
  else delete env.SESSION_LOGGER_MODE
  return { base, config, project, env }
}

function hook(
  box: Sandbox,
  event: string,
  input: unknown,
  extraEnv: Env = {},
  nodeArgs: string[] = []
): SpawnSyncReturns<string> {
  const result = spawnSync(process.execPath, [...nodeArgs, SCRIPT, event], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: { ...box.env, ...extraEnv },
    encoding: "utf8",
  })
  assert.equal(result.status, 0, `hook ${event} exited ${result.status}: ${result.stderr}`)
  assert.equal(result.stdout, "", "hooks must print nothing")
  return result
}

function hookAsync(box: Sandbox, event: string, input: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, event], { env: box.env })
    child.on("error", reject)
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
    child.stdin.end(JSON.stringify(input))
  })
}

// The default logs folder for the sandbox's project, under the config dir.
function logDirOf(box: Sandbox): string {
  return path.join(box.config, "session-logger", "logs", projectFolderName(box.project))
}

function logFiles(box: Sandbox, dir = logDirOf(box)): string[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "INDEX.md")
    .map((f) => path.join(dir, f))
}

function logs(box: Sandbox, dir = logDirOf(box)): string[] {
  return logFiles(box, dir).map((f) => fs.readFileSync(f, "utf8"))
}

function section(md: string, heading: string): string {
  const start = md.indexOf(`## ${heading}`)
  const next = md.indexOf("\n## ", start + 1)
  return md.slice(start, next === -1 ? undefined : next)
}

// The turns of a conversation-layout log: everything from the first "### ".
function turnsOf(md: string): string {
  const start = md.indexOf("\n### ")
  return start === -1 ? "" : md.slice(start + 1)
}

const ID = "abcd1234-0000-4000-8000-000000000001"
const HAS_GIT = spawnSync("git", ["--version"]).status === 0

function eventFile(box: Sandbox): string {
  return path.join(box.config, "session-logger", "sessions", `${ID}.jsonl`)
}

function bash(box: Sandbox, command: string, cwd = box.project): object {
  return { session_id: ID, cwd, tool_name: "Bash", tool_input: { command } }
}

test("a full session lands each entry in its own section", () => {
  const box = sandbox()
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", { ...base, source: "startup" })
  hook(box, "tool", {
    ...base,
    tool_name: "Read",
    tool_input: { file_path: path.join(box.project, "package.json") },
  })
  hook(box, "tool", {
    ...base,
    tool_name: "Bash",
    tool_input: { command: "npm test", description: "Run the tests" },
  })
  hook(box, "tool", {
    ...base,
    tool_name: "Edit",
    tool_input: { file_path: path.join(box.project, "src", "a.ts") },
  })
  hook(box, "end", { ...base, reason: "prompt_input_exit" })

  const [md, ...rest] = logs(box)
  assert.ok(md)
  assert.equal(rest.length, 0)
  assert.match(md, new RegExp(`^---\\nsession_id: "${ID}"\\n`))
  assert.match(md, /^ended: "\d{4}-/m)

  const files = section(md, "Files Touched")
  assert.match(files, /read `package\.json`/)
  assert.match(files, new RegExp(`edit \`src[\\\\/]a\\.ts\``))
  assert.doesNotMatch(files, /npm test/)

  const commands = section(md, "Commands Run")
  assert.match(commands, /`npm test` — Run the tests/)

  assert.match(section(md, "Session End"), /\*\*Ended:\*\* .* \(prompt_input_exit\)/)
})

test("a session first seen mid-way still gets a log", () => {
  const box = sandbox()
  hook(box, "tool", {
    session_id: ID,
    cwd: box.project,
    tool_name: "Bash",
    tool_input: { command: "ls" },
  })
  const [md] = logs(box)
  assert.ok(md, "log was created without a SessionStart")
  assert.match(md, /logging began mid-session/)
  assert.match(md, /_Not ended yet\. Last activity: /)
})

test("a second SessionStart (compact, resume) reuses the same log", () => {
  const box = sandbox()
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", { ...base, source: "startup" })
  hook(box, "start", { ...base, source: "compact" })
  const all = logs(box)
  assert.equal(all.length, 1)
  assert.match(all[0] ?? "", /\*\*Restarted:\*\* .* \(compact\)/)
})

test("parallel tool hooks all make it into the log", async () => {
  const box = sandbox()
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", base)
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      hookAsync(box, "tool", {
        ...base,
        tool_name: "Bash",
        tool_input: { command: `echo run-${i}` },
      })
    )
  )
  hook(box, "stop", base)
  const [md = ""] = logs(box)
  for (let i = 0; i < 8; i++) assert.match(md, new RegExp(`echo run-${i}`))
})

test("the hook never fails the session, whatever it is given", () => {
  const box = sandbox()
  hook(box, "tool", "not json")
  hook(box, "tool", "")
  hook(box, "tool", "null")
  hook(box, "start", { cwd: box.project })
  hook(box, "start", { session_id: "../../escape", cwd: box.project })
  hook(box, "nonsense", { session_id: ID, cwd: box.project })
  hook(box, "tool", { session_id: ID, cwd: box.project, tool_name: "Bash" })
  hook(box, "start", { session_id: ID, cwd: path.join(box.base, "missing") })
  assert.equal(fs.existsSync(path.join(box.base, "escape.jsonl")), false)
})

// ---------- git status at the end ----------

test("outside a git repository, the final status says so instead of 'clean'", () => {
  const box = sandbox()
  hook(box, "start", { session_id: ID, cwd: box.project })
  hook(box, "end", { session_id: ID, cwd: box.project })
  const [md = ""] = logs(box)
  assert.match(md, /\*\*Final git status:\*\* unavailable \(not a git repository\)/)
  assert.doesNotMatch(md, /clean/)
})

test("when git isn't installed, the final status says so", () => {
  const box = sandbox()
  for (const key of Object.keys(box.env)) if (key.toUpperCase() === "PATH") delete box.env[key]
  box.env.PATH = fs.mkdtempSync(path.join(box.base, "empty-path-"))
  hook(box, "start", { session_id: ID, cwd: box.project })
  hook(box, "end", { session_id: ID, cwd: box.project })
  const [md = ""] = logs(box)
  assert.match(md, /unavailable \(git was not found\)/)
})

test("a clean repository is reported as clean", { skip: !HAS_GIT && "git not installed" }, () => {
  const box = sandbox()
  spawnSync("git", ["init", "-q"], { cwd: box.project })
  hook(box, "start", { session_id: ID, cwd: box.project })
  hook(box, "end", { session_id: ID, cwd: box.project })
  const [md = ""] = logs(box)
  assert.match(md, /\*\*Final git status:\*\*\n```\nclean\n```/)
})

// ---------- recovering the event file ----------

test("a session whose event file is gone keeps its log and its entries", () => {
  const box = sandbox()
  hook(box, "start", { session_id: ID, cwd: box.project })
  hook(box, "tool", bash(box, "echo before"))
  const [before = ""] = logs(box)
  const started = /^started: (.*)$/m.exec(before)?.[1]

  // As if it expired after 30 idle days, or CLAUDE_CONFIG_DIR changed.
  fs.rmSync(eventFile(box))
  hook(box, "tool", bash(box, "echo after"))

  const all = logs(box)
  assert.equal(all.length, 1, "no second log")
  const md = all[0] ?? ""
  assert.match(section(md, "Commands Run"), /echo before[\s\S]*echo after/)
  assert.match(md, /\*\*Continued:\*\* /)
  assert.equal(/^started: (.*)$/m.exec(md)?.[1], started, "start time kept")
})

test("a damaged event file is rebuilt with the events that can still be read", () => {
  const box = sandbox()
  const file = eventFile(box)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const salvaged = { type: "cmd", t: "2026-11-13T07:15:00.000Z", tool: "Bash", command: "echo salvaged", description: "" }
  fs.writeFileSync(file, '{"type":"sta\n' + JSON.stringify(salvaged) + "\n")
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(file, old, old)

  hook(box, "tool", bash(box, "echo new"))

  const [md = ""] = logs(box)
  assert.match(section(md, "Commands Run"), /echo salvaged[\s\S]*echo new/)
  assert.match(md, /logging began mid-session/)
})

// ---------- never creating folders that don't exist ----------

test("a session in a folder that doesn't exist creates nothing", () => {
  const box = sandbox()
  const missing = path.join(box.base, "missing")
  hook(box, "start", { session_id: ID, cwd: missing })
  hook(box, "tool", bash(box, "ls", missing))
  assert.equal(fs.existsSync(missing), false)
  assert.equal(fs.existsSync(eventFile(box)), false)
})

test("a project deleted mid-session isn't recreated by the log", () => {
  const box = sandbox()
  hook(box, "start", { session_id: ID, cwd: box.project })
  fs.rmSync(box.project, { recursive: true, force: true })
  hook(box, "tool", bash(box, "ls"))
  hook(box, "end", { session_id: ID, cwd: box.project })
  assert.equal(fs.existsSync(box.project), false)
})

test("on a Node that can't run TypeScript, the hook exits 0 and says why", () => {
  const box = sandbox()
  hook(box, "start", { session_id: ID, cwd: box.project }, {}, ["--no-experimental-strip-types"])
  assert.deepEqual(logs(box), [])
  const dir = path.join(box.config, "hooks-logs")
  const debug = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("")
  assert.match(debug, /"level":"ERROR".*needs Node 22\.18 or later/)
})

test("tools it doesn't track leave nothing behind", () => {
  const box = sandbox()
  hook(box, "tool", {
    session_id: ID,
    cwd: box.project,
    tool_name: "Grep",
    tool_input: { pattern: "x" },
  })
  assert.deepEqual(logs(box), [])
})

test("SESSION_LOGGER_DIR moves the logs, and they ignore themselves in git", () => {
  const box = sandbox()
  const env = { SESSION_LOGGER_DIR: "notes/claude" }
  hook(box, "start", { session_id: ID, cwd: box.project }, env)
  const dir = path.join(box.project, "notes", "claude")
  assert.equal(logs(box, dir).length, 1)
  assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), "*\n")
})

test("SESSION_LOGGER_DISABLE=1 writes nothing", () => {
  const box = sandbox()
  hook(box, "start", { session_id: ID, cwd: box.project }, { SESSION_LOGGER_DISABLE: "1" })
  assert.deepEqual(logs(box), [])
  assert.equal(fs.existsSync(box.config), false)
})

// ---------- the conversation ----------

const PROMPT_ID = "c23b8df7-354f-497e-b33c-1fd248b6bd1b"

// A transcript shaped like Claude Code's (see scripts/lib/transcript.ts).
function writeTranscript(box: Sandbox, entries: object[]): string {
  const file = path.join(box.base, "transcript.jsonl")
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n")
  return file
}

function turnEntries(promptId: string, prompt: string, texts: string[]): object[] {
  const [first = "", ...rest] = texts
  const assistant = (content: object[], isSidechain = false): object => ({
    type: "assistant",
    isSidechain,
    message: { role: "assistant", content },
  })
  return [
    { type: "user", promptId, isSidechain: false, message: { role: "user", content: prompt } },
    { type: "attachment", isSidechain: false },
    assistant([{ type: "text", text: first }]),
    assistant([{ type: "tool_use", name: "Bash" }]),
    { type: "user", promptId, isSidechain: false, message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
    assistant([{ type: "text", text: "subagent chatter" }], true),
    ...rest.map((text) => assistant([{ type: "thinking" }, { type: "text", text }])),
  ]
}

test("prompts and Claude's final replies are logged as alternating turns", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", base)
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "Add a login page." })
  hook(box, "tool", bash(box, "npm test"))
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "I added `src/login.tsx`." })
  hook(box, "prompt", { ...base, prompt_id: "p2", prompt: "Now add tests." })
  hook(box, "stop", { ...base, prompt_id: "p2", last_assistant_message: "Added tests." })

  const [md = ""] = logs(box)
  const convo = turnsOf(md)
  const turns = [
    "### \\d\\d:\\d\\d — You\\n\\nAdd a login page\\.",
    "### \\d\\d:\\d\\d — Claude\\n\\nI added `src/login\\.tsx`\\.",
    "### \\d\\d:\\d\\d — You\\n\\nNow add tests\\.",
    "### \\d\\d:\\d\\d — Claude\\n\\nAdded tests\\.",
  ]
  assert.match(convo, new RegExp(turns.join("\\n\\n")))
})

test("by default only the final message is kept; SESSION_LOGGER_REPLIES=all keeps every message", () => {
  for (const mode of ["final", "all"]) {
    const box = sandbox("conversation")
    const base = { session_id: ID, cwd: box.project }
    const transcript = writeTranscript(box, [
      ...turnEntries("earlier", "Earlier question", ["Earlier answer"]),
      ...turnEntries(PROMPT_ID, "Check the build.", ["Let me run the build.", "The build passes."]),
    ])
    const env = { SESSION_LOGGER_REPLIES: mode }
    hook(box, "prompt", { ...base, prompt_id: PROMPT_ID, prompt: "Check the build." }, env)
    hook(
      box,
      "stop",
      { ...base, prompt_id: PROMPT_ID, transcript_path: transcript, last_assistant_message: "The build passes." },
      env
    )

    const convo = turnsOf(logs(box)[0] ?? "")
    assert.match(convo, /The build passes\./)
    assert.doesNotMatch(convo, /subagent chatter|Earlier answer/)
    if (mode === "all") assert.match(convo, /— Claude\n\nLet me run the build\.\n\nThe build passes\./)
    else assert.doesNotMatch(convo, /Let me run the build/)
  }
})

test("without last_assistant_message, the final reply is read from the transcript", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  const transcript = writeTranscript(box, turnEntries(PROMPT_ID, "Hi", ["Working on it.", "Done."]))
  hook(box, "prompt", { ...base, prompt_id: PROMPT_ID, prompt: "Hi" })
  hook(box, "stop", { ...base, prompt_id: PROMPT_ID, transcript_path: transcript })
  const convo = turnsOf(logs(box)[0] ?? "")
  assert.match(convo, /— Claude\n\nDone\./)
  assert.doesNotMatch(convo, /Working on it/)
})

test("when a turn continues past a Stop, only its last reply is shown", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "Fix it." })
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "Fixed, I think." })
  hook(box, "stop", { ...base, prompt_id: "p1", stop_hook_active: true, last_assistant_message: "Fixed and tested." })
  const convo = turnsOf(logs(box)[0] ?? "")
  assert.match(convo, /Fixed and tested\./)
  assert.doesNotMatch(convo, /Fixed, I think/)
})

test("by default the log is only the conversation: no files, commands or git", () => {
  const box = sandbox("conversation")
  if (HAS_GIT) {
    spawnSync("git", ["init", "-q"], { cwd: box.project })
    spawnSync("git", ["remote", "add", "origin", "git@github.com:acme/app.git"], { cwd: box.project })
  }
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", base)
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "List files." })
  hook(box, "tool", bash(box, "ls"))
  hook(box, "tool", { ...base, tool_name: "Read", tool_input: { file_path: path.join(box.project, "a.ts") } })
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "Here they are." })
  hook(box, "end", { ...base, reason: "prompt_input_exit" })

  const [md = ""] = logs(box)
  assert.match(md, /^# Claude Code Session: project\n\n### \d\d:\d\d — You\n\nList files\.\n\n### \d\d:\d\d — Claude\n\nHere they are\.\n$/m)
  assert.match(md, /^ended: "\d{4}-/m)
  assert.doesNotMatch(md, /^## |`ls`|a\.ts|git|Repo/m)

  const events = fs.readFileSync(eventFile(box), "utf8")
  assert.doesNotMatch(events, /"type":"(cmd|file)"/, "tool calls aren't stored")
  assert.doesNotMatch(events, /gitStatus|acme/, "git isn't asked for repo, branch or status")
})

test("switching to the full log mid-session keeps the conversation so far", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  const full = { SESSION_LOGGER_MODE: "full" }
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "First question" })
  hook(box, "tool", bash(box, "echo skipped"))
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "First answer" })
  hook(box, "tool", bash(box, "echo kept"), full)
  hook(box, "end", base, full)

  const [md = ""] = logs(box)
  assert.match(section(md, "Conversation"), /First question[\s\S]*First answer/)
  assert.match(section(md, "Commands Run"), /echo kept/)
  assert.doesNotMatch(md, /echo skipped/)
})

test("a full log whose event file is gone carries its conversation into the default layout", () => {
  const box = sandbox()
  const base = { session_id: ID, cwd: box.project }
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "First question" })
  hook(box, "tool", bash(box, "echo before"))
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "First answer" })
  fs.rmSync(eventFile(box))
  const conversation = { SESSION_LOGGER_MODE: "conversation" }
  hook(box, "prompt", { ...base, prompt_id: "p2", prompt: "Second question" }, conversation)

  const all = logs(box)
  assert.equal(all.length, 1)
  const md = all[0] ?? ""
  assert.match(md, /\*\*Continued:\*\* .*\n\n### \d\d:\d\d — You\n\nFirst question[\s\S]*First answer[\s\S]*Second question\n$/)
  assert.doesNotMatch(md, /^## |echo before/m)
})

test("a session whose event file is gone keeps its earlier conversation", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "First question" })
  hook(box, "stop", {
    ...base,
    prompt_id: "p1",
    last_assistant_message: "First answer\n\n## Files Touched\n\nnot a real section",
  })
  fs.rmSync(eventFile(box))
  hook(box, "prompt", { ...base, prompt_id: "p2", prompt: "Second question" })

  const all = logs(box)
  assert.equal(all.length, 1)
  const md = all[0] ?? ""
  assert.match(md, /First question[\s\S]*First answer[\s\S]*Second question/)
  assert.equal(md.match(/not a real section/g)?.length, 1, "carried once, not duplicated")
})

// ---------- where logs live, and keeping them out of git ----------

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
  })
  return result.stdout.trim()
}

test("logs live outside the project by default", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", base)
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "Hello" })
  assert.deepEqual(fs.readdirSync(box.project), [], "nothing is written into the project")
  assert.equal(logs(box).length, 1)
  assert.equal(fs.readFileSync(path.join(logDirOf(box), ".gitignore"), "utf8"), "*\n")
})

test("a log is renamed once, when its first prompt arrives, and listed in INDEX.md", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "start", base)
  assert.match(path.basename(logFiles(box)[0] ?? ""), /^\d{4}-\d\d-\d\d_\d{4}_abcd1234\.md$/)

  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "Add a login page, please!\nWith tests." })
  hook(box, "stop", { ...base, prompt_id: "p1", last_assistant_message: "Done." })
  hook(box, "prompt", { ...base, prompt_id: "p2", prompt: "Something else entirely" })
  hook(box, "end", base)

  const files = logFiles(box)
  assert.equal(files.length, 1, "the untitled file is gone")
  const name = path.basename(files[0] ?? "")
  assert.match(name, /^\d{4}-\d\d-\d\d_\d{4}_add-a-login-page-please-with_abcd1234\.md$/)
  const md = fs.readFileSync(files[0] ?? "", "utf8")
  assert.match(md, /^title: "Add a login page, please! ⏎ With tests\."$/m)
  assert.match(md, /^prompts: 2$/m)

  const index = fs.readFileSync(path.join(logDirOf(box), "INDEX.md"), "utf8")
  assert.match(index, /^# Claude Code sessions: project$/m)
  assert.ok(index.includes(`| [Add a login page, please! ⏎ With tests.](<${name}>) | 2 |`), index)
})

test("a log continued from an existing file keeps its name", () => {
  const box = sandbox("conversation")
  const base = { session_id: ID, cwd: box.project }
  hook(box, "prompt", { ...base, prompt_id: "p1", prompt: "First question" })
  const [before = ""] = logFiles(box)
  fs.rmSync(eventFile(box))
  hook(box, "prompt", { ...base, prompt_id: "p2", prompt: "Second question" })
  assert.deepEqual(logFiles(box), [before])
  assert.match(fs.readFileSync(before, "utf8"), /^title: "First question"$/m)
})

test("a log folder inside a repository is ignored twice over", { skip: !HAS_GIT && "git not installed" }, () => {
  const box = sandbox("conversation")
  git(box.project, "init", "-q")
  const env = { SESSION_LOGGER_DIR: "notes/claude" }
  const dir = path.join(box.project, "notes", "claude")
  hook(box, "start", { session_id: ID, cwd: box.project }, env)
  assert.equal(logs(box, dir).length, 1)
  assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), "*\n")
  const exclude = path.join(box.project, ".git", "info", "exclude")
  assert.match(fs.readFileSync(exclude, "utf8"), /^\/notes\/claude\/$/m)
  assert.equal(git(box.project, "status", "--porcelain"), "", "git sees nothing to commit")

  // Even without the folder's .gitignore, info/exclude keeps it out.
  fs.writeFileSync(path.join(dir, ".gitignore"), "")
  assert.equal(git(box.project, "status", "--porcelain"), "")

  // The next session puts the .gitignore back, without adding a second exclude line.
  hook(box, "start", { session_id: ID.replace("0001", "0002"), cwd: box.project }, env)
  assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), "*\n")
  assert.equal(fs.readFileSync(exclude, "utf8").match(/^\/notes\/claude\/$/gm)?.length, 1)
})

test("a log folder git already tracks isn't used", { skip: !HAS_GIT && "git not installed" }, () => {
  const box = sandbox("conversation")
  git(box.project, "init", "-q")
  const dir = path.join(box.project, "notes", "claude")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "old.md"), "committed earlier\n")
  git(box.project, "add", ".")
  git(box.project, "commit", "-q", "-m", "logs")

  const env = { SESSION_LOGGER_DIR: "notes/claude" }
  hook(box, "prompt", { session_id: ID, cwd: box.project, prompt_id: "p1", prompt: "Secret stuff" }, env)
  assert.deepEqual(fs.readdirSync(dir), ["old.md"], "nothing written to the tracked folder")
  assert.match(logs(box)[0] ?? "", /Secret stuff/, "logged to the default folder instead")
  const debugDir = path.join(box.config, "hooks-logs")
  const debug = fs.readdirSync(debugDir).map((f) => fs.readFileSync(path.join(debugDir, f), "utf8")).join("")
  assert.match(debug, /"level":"ERROR".*git tracks files in the log folder/)
})
