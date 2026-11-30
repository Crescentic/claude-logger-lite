// session-logger's commands, run by the plugin's skills through `cli.mjs`:
//
//   find [--here] [--limit N] [--] <words...>   sessions containing every word
//   recent [--here] [--limit N]                 the latest sessions
//   view [--no-open]                            writes sessions.html and opens it
//
// Output is plain Markdown for Claude to read and answer from. Only the
// matching parts of a log are printed, never a whole log.

import path from "node:path"
import { pathToFileURL } from "node:url"
import { writeFileAtomic } from "./lib/files.ts"
import { guard } from "./lib/logdir.ts"
import { openFile } from "./lib/open.ts"
import { logsRoot } from "./lib/paths.ts"
import { findSessions, loadSessions, logFolders, searchWords, type Session } from "./lib/search.ts"
import type { Env } from "./lib/types.ts"
import { renderViewer } from "./lib/viewer.ts"

export interface CliResult {
  out: string
  code: number
}

interface Options {
  here: boolean
  limit: number
  words: string[]
}

const USAGE = [
  "Usage:",
  "  cli.mjs find [--here] [--limit N] [--] <words...>",
  "  cli.mjs recent [--here] [--limit N]",
  "  cli.mjs view [--no-open]",
].join("\n")

function parseOptions(args: string[], defaultLimit: number): Options | string {
  const opts: Options = { here: false, limit: defaultLimit, words: [] }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ""
    if (arg === "--") {
      opts.words.push(...args.slice(i + 1))
      break
    }
    if (arg === "--here") opts.here = true
    else if (arg === "--limit") {
      const n = Number(args[++i])
      if (!Number.isInteger(n) || n < 1) return "--limit needs a whole number of 1 or more"
      opts.limit = n
    } else if (arg.startsWith("--")) return `Unknown option ${arg}`
    else opts.words.push(arg)
  }
  return opts
}

function projectName(session: Session): string {
  return path.basename(session.project) || session.project
}

function when(session: Session): string {
  return session.started ? `${session.started.slice(0, 10)} ${session.started.slice(11, 16)} UTC` : "unknown time"
}

function titleOf(session: Session): string {
  return session.title || "(no prompt yet)"
}

function sessionCount(n: number): string {
  return `${n} session${n === 1 ? "" : "s"}`
}

function scope(here: boolean): string {
  return here ? "this project" : "all projects"
}

function find(env: Env, cwd: string, opts: Options): CliResult {
  const words = searchWords(opts.words)
  if (!words.length) return { out: `Give some words to search for.\n\n${USAGE}\n`, code: 2 }
  const sessions = loadSessions(logFolders(env, cwd, opts.here))
  const matches = findSessions(sessions, words)
  const quoted = words.map((w) => `"${w}"`).join(", ")
  if (!matches.length) {
    return {
      out: `No sessions in ${scope(opts.here)} contain ${quoted} (searched ${sessionCount(sessions.length)}).\n`,
      code: 0,
    }
  }
  const shown = matches.slice(0, opts.limit)
  const out = [
    `${matches.length} of ${sessionCount(sessions.length)} in ${scope(opts.here)} contain${matches.length === 1 ? "s" : ""} ${quoted}.` +
      (matches.length > shown.length ? ` Showing the newest ${shown.length}.` : "") +
      " Times are UTC.",
    "",
  ]
  for (const { session, turns } of shown) {
    out.push(`## ${when(session)} · ${projectName(session)} · ${titleOf(session)}`, "")
    out.push(`Log: ${session.file}`, "")
    if (session.summary) out.push(`Summary: ${session.summary.summary}`, "")
    for (const { turn, snippet, reply } of turns) {
      out.push(`- ${turn.time} ${turn.who}: ${snippet}`)
      if (reply) out.push(`  ${reply.turn.time} Claude: ${reply.snippet}`)
    }
    out.push("")
  }
  return { out: out.join("\n").trimEnd() + "\n", code: 0 }
}

function recent(env: Env, cwd: string, opts: Options): CliResult {
  const sessions = loadSessions(logFolders(env, cwd, opts.here))
  if (!sessions.length) return { out: `No logged sessions in ${scope(opts.here)} yet.\n`, code: 0 }
  const shown = sessions.slice(0, opts.limit)
  const out = [`The ${shown.length} most recent of ${sessionCount(sessions.length)} in ${scope(opts.here)}:`, ""]
  for (const s of shown) {
    const prompts = s.turns.filter((t) => t.who === "You").length
    out.push(`- ${when(s)} · ${projectName(s)} · ${titleOf(s)} · ${prompts} prompt${prompts === 1 ? "" : "s"}`)
    if (s.summary) out.push(`  Summary: ${s.summary.summary}`)
    out.push(`  Log: ${s.file}`)
  }
  return { out: out.join("\n") + "\n", code: 0 }
}

function view(env: Env, cwd: string, args: string[]): CliResult {
  const unknown = args.find((a) => a !== "--no-open")
  if (unknown) return { out: `Unknown option ${unknown}\n\n${USAGE}\n`, code: 2 }
  const sessions = loadSessions(logFolders(env, cwd, false))
  // The page holds every conversation, so its folder gets the same git
  // protection as a log folder.
  const dir = logsRoot(env)
  if (!guard(env, dir)) {
    return { out: `Not writing the page: git tracks files in ${dir}. Untrack them first.\n`, code: 1 }
  }
  const file = path.join(dir, "sessions.html")
  writeFileAtomic(file, renderViewer(sessions, new Date().toISOString()))
  const url = pathToFileURL(file).href
  const out = [`Wrote ${file} with ${sessionCount(sessions.length)}.`]
  const notOpened = args.includes("--no-open") ? "--no-open was given" : openFile(file, env)
  out.push(notOpened ? `Not opened in a browser: ${notOpened}. Open this link: ${url}` : `Opened it in your default browser. Link: ${url}`)
  return { out: out.join("\n") + "\n", code: 0 }
}

export function run(argv: string[], env: Env, cwd: string): CliResult {
  const [command, ...args] = argv
  if (command === "view") return view(env, cwd, args)
  if (command === "find" || command === "recent") {
    const opts = parseOptions(args, 10)
    if (typeof opts === "string") return { out: `${opts}\n\n${USAGE}\n`, code: 2 }
    return command === "find" ? find(env, cwd, opts) : recent(env, cwd, opts)
  }
  return { out: `${command ? `Unknown command ${command}.` : "No command given."}\n\n${USAGE}\n`, code: 2 }
}
