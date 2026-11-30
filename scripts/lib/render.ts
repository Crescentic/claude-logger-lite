// Turns a session's events into the Markdown log. Pure: no file system, no
// clock, so it can be unit tested directly.

import path from "node:path"
import type { LogMode } from "./settings.ts"
import { ofType, TASK_STATUSES, type ReplyEvent, type SessionEvent, type StartEvent, type Summary, type Task } from "./types.ts"

const LATE_NOTE = "Logging began mid-session"

/** Wraps text in a Markdown code span that survives backticks inside it. */
export function codeSpan(text: string): string {
  const runs = String(text).match(/`+/g) ?? []
  const fence = "`".repeat(Math.max(0, ...runs.map((r) => r.length)) + 1)
  const pad = /^`|`$/.test(text) ? " " : ""
  return `${fence}${pad}${text}${pad}${fence}`
}

// Front matter values are always double-quoted. A JSON string is a valid YAML
// double-quoted scalar, so branch names like `#12-fix` or paths holding `: `
// can't be misread as comments or mappings.
export function yamlString(value: unknown): string {
  return JSON.stringify(String(value ?? ""))
}

/** Flattens newlines to ` ⏎ ` and cuts the text to `max` characters. */
export function oneLine(text: string, max: number): string {
  const flat = String(text).replace(/\r?\n/g, " ⏎ ").trim()
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat
}

function clock(iso: string): string {
  return iso.slice(11, 19)
}

function displayPath(root: string, p: string): string {
  if (!p) return ""
  const rel = path.relative(root, path.resolve(root, p))
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : p
}

export interface RenderOptions {
  /** Longest command text shown. */
  maxCommand?: number
  /** `conversation` (the default) or `full`. */
  mode?: LogMode
}

function shortClock(iso: string): string {
  return iso.slice(11, 16)
}

// The conversation in order: each prompt, then Claude's reply to it. If a
// turn has several replies (a Stop hook made Claude continue), only the last
// one is shown, since it was read after everything Claude wrote.
function conversation(events: SessionEvent[]): string[] {
  const lastReply = new Map<string, ReplyEvent>()
  for (const e of ofType(events, "reply")) if (e.promptId) lastReply.set(e.promptId, e)

  const out: string[] = []
  for (const e of events) {
    if (e.type === "prompt") {
      out.push(`### ${shortClock(e.t)} — You`, "", e.text.trim(), "")
    } else if (e.type === "reply" && (!e.promptId || lastReply.get(e.promptId) === e)) {
      const body = e.messages?.length ? e.messages.join("\n\n") : e.text
      out.push(`### ${shortClock(e.t)} — Claude`, "", body.trim(), "")
    }
  }
  return out
}

const TITLE_LENGTH = 100
const YOU_HEADING = /^### \d\d:\d\d — You$/gm
/** Prompts that ran this plugin's own commands, such as `/session-logger:find`. */
export const OWN_COMMAND = /^\/session-logger:/

/** The session's first prompt, on one line. "" before the first prompt. */
export function firstPrompt(start: StartEvent, events: SessionEvent[]): string {
  const carried = start.carried
  if (carried) return carried.firstPrompt || carried.title || ""
  const [first] = ofType(events, "prompt")
  return first ? oneLine(first.text, TITLE_LENGTH) : ""
}

/** The latest summary: one made in this session's events, or one kept from its log. */
export function latestSummary(start: StartEvent, events: SessionEvent[]): Summary | undefined {
  return ofType(events, "summary").at(-1) ?? start.carried?.summary
}

/** The session's title: its summary's title, else its first prompt. "" before the first prompt. */
export function sessionTitle(start: StartEvent, events: SessionEvent[]): string {
  return latestSummary(start, events)?.title || firstPrompt(start, events)
}

export function promptCount(start: StartEvent, events: SessionEvent[]): number {
  const carried = start.carried?.conversation?.match(YOU_HEADING)?.length ?? 0
  return carried + ofType(events, "prompt").length
}

/** A table cell: one line, with `|` escaped. */
function cell(text: string, max: number): string {
  return oneLine(text, max).replace(/\|/g, "\\|")
}

/** Splits a table row into cells, undoing `cell`. */
function cells(row: string): string[] {
  return row
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"))
}

const SUMMARY_HEADING = "## Summary"
const TASK_HEADER = ["| You asked | What was done | Status |", "| --- | --- | --- |"]

function summarySection(summary: Summary | undefined): string[] {
  if (!summary) return []
  const out = [SUMMARY_HEADING, "", oneLine(summary.summary, 1000), ""]
  if (summary.tasks.length) {
    out.push(...TASK_HEADER)
    for (const t of summary.tasks) out.push(`| ${cell(t.asked, 300)} | ${cell(t.done, 300)} | ${t.status} |`)
    out.push("")
  }
  return out
}

/** Front matter lines shared by both layouts. */
function titleLines(start: StartEvent, events: SessionEvent[]): string[] {
  const summary = latestSummary(start, events)
  const lines = [`title: ${yamlString(sessionTitle(start, events))}`]
  if (summary) {
    lines.push(`summary: ${yamlString(oneLine(summary.summary, 1000))}`)
    lines.push(`first_prompt: ${yamlString(firstPrompt(start, events))}`)
  }
  return lines
}

function restartNotes(start: StartEvent, events: SessionEvent[]): string[] {
  const out: string[] = []
  const resumes = ofType(events, "resume")
  if (resumes.length) {
    const list = resumes.map((e) => `${e.t}${e.source ? ` (${e.source})` : ""}`)
    out.push(`**Restarted:** ${list.join(", ")}`)
  }
  if (start.carried) {
    out.push(`**Continued:** ${start.carried.at} (earlier entries kept from this log)`)
  }
  return out
}

// The default log: front matter, a title, then the turns. Nothing else, so
// the file reads as the conversation.
function renderConversation(start: StartEvent, events: SessionEvent[]): string {
  const end = ofType(events, "end").at(-1)
  const out = [
    "---",
    `session_id: ${yamlString(start.sessionId)}`,
    ...titleLines(start, events),
    `project: ${yamlString(start.root)}`,
    `started: ${yamlString(start.t)}`,
    `ended: ${yamlString(end ? end.t : "")}`,
    `prompts: ${promptCount(start, events)}`,
    "---",
    "",
    `# Claude Code Session: ${path.basename(start.root)}`,
    "",
  ]
  const notes = restartNotes(start, events)
  if (start.late) notes.unshift(`_${LATE_NOTE}._`)
  if (notes.length) out.push(notes.join("  \n"), "")
  out.push(...summarySection(latestSummary(start, events)))
  if (start.carried?.conversation) out.push(start.carried.conversation, "")
  out.push(...conversation(events))
  return out.join("\n").trimEnd() + "\n"
}

function renderFull(start: StartEvent, events: SessionEvent[], maxCommand: number): string {
  const end = ofType(events, "end").at(-1)
  const last = events.at(-1) ?? start
  const files = ofType(events, "file")
  const commands = ofType(events, "cmd")
  const project = path.basename(start.root)
  const repoLine = start.repo
    ? `${start.repo}${start.branch ? ` (${start.branch})` : ""}`
    : start.branch || "not a git repository"

  const out = [
    "---",
    `session_id: ${yamlString(start.sessionId)}`,
    ...titleLines(start, events),
    `project: ${yamlString(start.root)}`,
    `cwd: ${yamlString(start.cwd)}`,
    `git_repo: ${yamlString(start.repo)}`,
    `git_branch: ${yamlString(start.branch)}`,
    `started: ${yamlString(start.t)}`,
    `ended: ${yamlString(end ? end.t : "")}`,
    `last_activity: ${yamlString(last.t)}`,
    `prompts: ${promptCount(start, events)}`,
    "---",
    "",
    `# Claude Code Session: ${project}`,
    "",
    `**Started:** ${start.t}${start.late ? ` (${LATE_NOTE.toLowerCase()})` : ""}`,
    `**Working dir:** ${codeSpan(start.cwd)}`,
    `**Repo:** ${repoLine}`,
    ...restartNotes(start, events),
  ]
  const carried = start.carried

  const summary = summarySection(latestSummary(start, events))
  if (summary.length) out.push("", ...summary.slice(0, -1))
  out.push("", "## Conversation", "")
  if (carried?.conversation) out.push(carried.conversation, "")
  out.push(...conversation(events))

  out.push("## Files Touched")
  out.push(...(carried?.files ?? []))
  for (const e of files) {
    out.push(`- \`${clock(e.t)}\` ${e.verb} ${codeSpan(displayPath(start.root, e.path))}`)
  }

  out.push("", "## Commands Run")
  out.push(...(carried?.commands ?? []))
  for (const e of commands) {
    const desc = e.description ? ` — ${oneLine(e.description, 200)}` : ""
    const tool = e.tool === "Bash" ? "" : ` (${e.tool})`
    out.push(`- \`${clock(e.t)}\`${tool} ${codeSpan(oneLine(e.command, maxCommand))}${desc}`)
  }

  out.push("", "## Session End", "")
  if (end) {
    out.push(`**Ended:** ${end.t}${end.reason ? ` (${end.reason})` : ""}`, "")
    if (end.gitStatus === undefined) {
      out.push("**Final git status:** not recorded (the session ended in conversation mode)")
    } else if (end.gitStatus === null) {
      out.push(`**Final git status:** unavailable (${end.gitError || "unknown reason"})`)
    } else {
      out.push("**Final git status:**", "```", end.gitStatus || "clean", "```")
    }
  } else {
    out.push(`_Not ended yet. Last activity: ${last.t}_`)
  }
  return out.join("\n") + "\n"
}

export function render(
  events: SessionEvent[],
  { maxCommand = 500, mode = "conversation" }: RenderOptions = {}
): string {
  const [start] = ofType(events, "start")
  if (!start) return ""
  return mode === "full" ? renderFull(start, events, maxCommand) : renderConversation(start, events)
}

/** What `parseLog` can recover from a log that `render` wrote. */
export interface ParsedLog {
  sessionId: string
  title: string
  /** The first prompt: from `first_prompt` when the title is a summary's, else the title. */
  firstPrompt: string
  /** The summary, if the log has one. */
  summary?: Summary
  started: string
  late: boolean
  /** The Conversation section's Markdown, verbatim. */
  conversation: string
  files: string[]
  commands: string[]
}

// Sections the full log writes after the conversation. Prompts and replies
// are free Markdown and could contain these headings too, so headings are
// searched from the end: the real ones always come last.
const TRAILING_SECTIONS = ["Files Touched", "Commands Run", "Session End"]

/** One front matter value from a log, unquoted. "" if it isn't there. */
export function frontMatterValue(md: string, key: string): string {
  const end = md.startsWith("---\n") ? md.indexOf("\n---", 3) : -1
  if (end === -1) return ""
  const match = new RegExp(`^${key}: (.*)$`, "m").exec(md.slice(0, end))
  const raw = match?.[1]?.trim() ?? ""
  if (!raw.startsWith('"')) return raw // Logs from before values were quoted.
  try {
    return String(JSON.parse(raw))
  } catch {
    return ""
  }
}

/**
 * Splits a log into the part before the conversation (front matter, title,
 * notes), the conversation itself, and what follows it (the full log's
 * activity sections). Works on both layouts, and on logs from before the
 * conversation was recorded.
 */
function splitLog(md: string): { header: string; conversation: string; rest: string } {
  const title = md.indexOf("\n# ")
  if (title === -1) return { header: md, conversation: "", rest: md }
  const heading = "\n## Conversation\n"
  const headingAt = md.indexOf(heading, title)
  const firstTurn = md.indexOf("\n### ", title)

  if (headingAt !== -1 && (firstTurn === -1 || headingAt < firstTurn)) {
    // Full layout: the conversation runs up to the first trailing section.
    const start = headingAt + heading.length
    let end = md.length
    for (const name of TRAILING_SECTIONS) {
      const at = md.lastIndexOf(`\n## ${name}\n`)
      if (at >= start - 1 && at < end) end = at
    }
    return { header: md.slice(0, headingAt), conversation: md.slice(start, end).trim(), rest: md.slice(end) }
  }
  if (firstTurn !== -1) {
    // Conversation layout: every turn to the end of the file is conversation.
    return { header: md.slice(0, firstTurn), conversation: md.slice(firstTurn + 1).trim(), rest: "" }
  }
  return { header: md, conversation: "", rest: md }
}

function sectionEntries(md: string, heading: string): string[] {
  const start = md.lastIndexOf(`\n## ${heading}\n`)
  if (start === -1) return []
  const next = md.indexOf("\n## ", start + 1)
  return md
    .slice(start, next === -1 ? undefined : next)
    .split("\n")
    .filter((line) => line.startsWith("- "))
}

/**
 * The summary from a log's front matter and its Summary section (in `notes`,
 * the part above the conversation). Rows that don't parse are skipped.
 */
function parseSummary(md: string, notes: string, title: string): Summary | undefined {
  const text = frontMatterValue(md, "summary")
  if (!text) return undefined
  const tasks: Task[] = []
  const at = notes.indexOf(`\n${SUMMARY_HEADING}\n`)
  if (at !== -1) {
    const lines = notes.slice(at).split("\n")
    const tableAt = lines.indexOf(TASK_HEADER[1] ?? "")
    for (const line of tableAt === -1 ? [] : lines.slice(tableAt + 1)) {
      if (!line.startsWith("|")) break
      const [asked = "", done = "", status = ""] = cells(line)
      const known = TASK_STATUSES.find((s) => s === status)
      if (asked && known) tasks.push({ asked, done, status: known })
    }
  }
  return { title, summary: text, tasks }
}

/** Reads back a log's session details and entry lines. Lines are kept verbatim. */
export function parseLog(md: string): ParsedLog {
  const { header, conversation, rest } = splitLog(md)
  // The note sits under the title. Front matter holds the first prompt, which
  // could contain the same words.
  const fmEnd = header.startsWith("---\n") ? header.indexOf("\n---", 3) : -1
  const notes = fmEnd === -1 ? header : header.slice(fmEnd + 4)
  const title = frontMatterValue(md, "title")
  const summary = parseSummary(md, notes, title)
  return {
    sessionId: frontMatterValue(md, "session_id"),
    title,
    firstPrompt: summary ? frontMatterValue(md, "first_prompt") : title,
    ...(summary ? { summary } : {}),
    started: frontMatterValue(md, "started"),
    late: notes.toLowerCase().includes(LATE_NOTE.toLowerCase()),
    conversation,
    files: sectionEntries(rest, "Files Touched"),
    commands: sectionEntries(rest, "Commands Run"),
  }
}
