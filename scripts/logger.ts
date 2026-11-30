// session-logger: writes a Markdown log of each Claude Code session.
//
// `hook.mjs` calls `run()` with the event name and the hook's JSON input:
//   start   SessionStart       session details
//   prompt  UserPromptSubmit   what the user typed
//   tool    PostToolUse        files touched and commands run (full mode)
//   stop    Stop               Claude's reply at the end of a turn
//   end     SessionEnd         end time, and the final git status (full mode)
// and two that the hooks start in the background (see lib/summary.ts):
//   summarize <session id>     a model's summary of one session
//   catch-up                   summaries for sessions that never ended cleanly
// It must never block or break a session, so every failure is swallowed and
// noted in the debug log. It must also print nothing: UserPromptSubmit output
// would be added to Claude's context.
//
// The pieces live in ./lib: types, settings, paths, git, files (locking, safe
// writes), store (event files), transcript (reading replies), render
// (Markdown) and write (rebuilding the log).

import { finalStatus } from "./lib/git.ts"
import { debugLog } from "./lib/paths.ts"
import { readSettings, type Settings } from "./lib/settings.ts"
import { appendEvent, ensureSession, pruneOldState, readEvents } from "./lib/store.ts"
import { catchUp, catchUpDue, needsSummary, startInBackground, summarizeSession } from "./lib/summary.ts"
import {
  ofType,
  type CmdEvent,
  type Env,
  type FileEvent,
  type HookInput,
  type ReplyEvent,
  type SessionInput,
  type Verb,
} from "./lib/types.ts"
import { turnMessages } from "./lib/transcript.ts"
import { writeLog } from "./lib/write.ts"

const FILE_TOOLS: Record<string, Verb> = {
  Read: "read",
  Write: "write",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
}
const SHELL_TOOLS = new Set(["Bash", "PowerShell"])
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/

function toolEvent(input: HookInput): FileEvent | CmdEvent | null {
  const name = input.tool_name ?? ""
  const args = input.tool_input ?? {}
  const t = new Date().toISOString()
  const verb = FILE_TOOLS[name]
  if (verb) {
    const p = args.file_path ?? args.notebook_path
    return typeof p === "string" && p ? { type: "file", t, tool: name, verb, path: p } : null
  }
  if (SHELL_TOOLS.has(name) && args.command) {
    return {
      type: "cmd",
      t,
      tool: name,
      command: String(args.command),
      description: args.description ? String(args.description) : "",
    }
  }
  return null
}

// Claude's reply for the turn that just ended. The final message comes from
// the Stop hook itself; with SESSION_LOGGER_REPLIES=all (or on a Claude Code
// that doesn't send it) the turn's messages are read from the transcript.
function replyEvent(input: HookInput, settings: Settings): ReplyEvent | null {
  const promptId = typeof input.prompt_id === "string" ? input.prompt_id : ""
  let final = typeof input.last_assistant_message === "string" ? input.last_assistant_message.trim() : ""
  let messages: string[] | null = null
  if ((settings.replies === "all" || !final) && input.transcript_path && promptId) {
    messages = turnMessages(input.transcript_path, promptId)
  }
  if (messages && final && messages.at(-1) !== final) messages.push(final) // Transcript not flushed yet.
  if (!final) final = messages?.at(-1) ?? ""
  if (!final) return null
  const event: ReplyEvent = { type: "reply", t: new Date().toISOString(), promptId, text: final }
  if (settings.replies === "all" && messages && messages.length > 1) event.messages = messages
  return event
}

export function handle(event: string | undefined, input: HookInput, env: Env): void {
  const id = input.session_id
  if (typeof id !== "string" || !SESSION_ID.test(id)) {
    debugLog(env, { level: "SKIP", reason: "missing or unsafe session_id", event })
    return
  }
  const session: SessionInput = { ...input, session_id: id }

  if (event === "start") {
    const ensured = ensureSession(env, session, { source: input.source })
    if (!ensured) return
    const { file, created } = ensured
    if (!created) {
      appendEvent(file, { type: "resume", t: new Date().toISOString(), source: input.source ?? "" })
    }
    pruneOldState(env)
    writeLog(env, file)
    if (readSettings(env).summary && catchUpDue(env)) startInBackground(env, ["catch-up"])
    return
  }

  const settings = readSettings(env)

  if (event === "prompt") {
    const text = typeof input.prompt === "string" ? input.prompt.trim() : ""
    if (!text) return
    const file = ensureSession(env, session, { late: true })?.file
    if (!file) return
    const promptId = typeof input.prompt_id === "string" ? input.prompt_id : ""
    appendEvent(file, { type: "prompt", t: new Date().toISOString(), promptId, text })
    writeLog(env, file)
    return
  }

  if (event === "tool") {
    if (settings.mode !== "full") return // hook.mjs normally stops these sooner.
    const entry = toolEvent(input)
    if (!entry) return
    const file = ensureSession(env, session, { late: true })?.file
    if (!file) return
    appendEvent(file, entry)
    writeLog(env, file)
    debugLog(env, { level: "APPEND", session_id: id, tool: entry.tool })
    return
  }

  if (event === "stop") {
    const file = ensureSession(env, session, { late: true })?.file
    if (!file) return
    appendEvent(file, replyEvent(input, settings) ?? { type: "stop", t: new Date().toISOString() })
    writeLog(env, file)
    return
  }

  if (event === "end") {
    const file = ensureSession(env, session, { late: true })?.file
    if (!file) return
    const [start] = ofType(readEvents(file), "start")
    const t = new Date().toISOString()
    const reason = input.reason ?? ""
    if (settings.mode !== "full") {
      appendEvent(file, { type: "end", t, reason })
    } else {
      const status = start ? finalStatus(start.root) : { gitStatus: null, gitError: "session details missing" }
      appendEvent(file, { type: "end", t, reason, ...status })
    }
    writeLog(env, file)
    debugLog(env, { level: "END", session_id: id, file: start?.log })
    if (settings.summary && start && needsSummary(start, readEvents(file))) startInBackground(env, ["summarize", id])
    return
  }

  debugLog(env, { level: "SKIP", reason: `unknown event ${event}`, session_id: id })
}

export function run(argv: string[], env: Env, stdinText: string): void {
  if (env.SESSION_LOGGER_DISABLE === "1") return
  const [command, arg] = argv
  if (command === "summarize") {
    if (arg && SESSION_ID.test(arg)) summarizeSession(env, arg)
    return
  }
  if (command === "catch-up") {
    catchUp(env)
    return
  }
  let input: unknown
  try {
    input = JSON.parse(stdinText || "{}")
  } catch {
    debugLog(env, { level: "SKIP", reason: "input is not JSON", event: argv[0] })
    return
  }
  if (!input || typeof input !== "object") return
  const hookInput = input as HookInput
  try {
    handle(argv[0], hookInput, env)
  } catch (err) {
    debugLog(env, {
      level: "ERROR",
      event: argv[0],
      session_id: hookInput.session_id,
      error: String((err as Error | null)?.message ?? err).slice(0, 300),
    })
  }
}
