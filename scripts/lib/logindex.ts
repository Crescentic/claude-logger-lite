// The logs in a folder, read from their front matter, and the folder's
// INDEX.md listing them. Also used by find, recent and view.

import fs from "node:fs"
import path from "node:path"
import { withLock, writeFileAtomic } from "./files.ts"
import { INDEX_FILE } from "./paths.ts"
import { codeSpan, frontMatterValue } from "./render.ts"

/** Front matter is short; this is plenty to read it without the whole log. */
const HEAD_BYTES = 8192

export interface LogSummary {
  file: string
  sessionId: string
  title: string
  project: string
  started: string
  ended: string
  prompts: number
}

function readHead(file: string): string {
  const fd = fs.openSync(file, "r")
  try {
    const buf = Buffer.alloc(HEAD_BYTES)
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0)
    return buf.toString("utf8", 0, n)
  } finally {
    fs.closeSync(fd)
  }
}

/** Every session log in `dir`, newest first. Unreadable files are skipped. */
export function listLogs(dir: string): LogSummary[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  const logs: LogSummary[] = []
  for (const name of names) {
    if (!name.endsWith(".md") || name === INDEX_FILE) continue
    const file = path.join(dir, name)
    let head: string
    try {
      head = readHead(file)
    } catch {
      continue
    }
    const sessionId = frontMatterValue(head, "session_id")
    if (!sessionId) continue // Not one of ours.
    logs.push({
      file,
      sessionId,
      title: frontMatterValue(head, "title"),
      project: frontMatterValue(head, "project"),
      started: frontMatterValue(head, "started"),
      ended: frontMatterValue(head, "ended"),
      prompts: Number(frontMatterValue(head, "prompts")) || 0,
    })
  }
  return logs.sort((a, b) => b.started.localeCompare(a.started))
}

/** Text that can't break out of a Markdown table cell or link label. */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>|#]/g, "\\$&")
}

export function renderIndex(logs: LogSummary[]): string {
  const projects = [...new Set(logs.map((l) => l.project).filter(Boolean))]
  const [only] = projects
  const name = projects.length === 1 && only ? path.basename(only) : ""
  const out = [`# Claude Code sessions${name ? `: ${escapeMarkdown(name)}` : ""}`, ""]
  if (projects.length === 1 && only) out.push(`Project: ${codeSpan(only)}`, "")
  out.push("| Started (UTC) | Session | Prompts |", "| --- | --- | --- |")
  for (const log of logs) {
    const when = log.started ? `${log.started.slice(0, 10)} ${log.started.slice(11, 16)}` : ""
    const label = log.title ? escapeMarkdown(log.title) : "_(no prompt yet)_"
    out.push(`| ${when} | [${label}](<${path.basename(log.file)}>) | ${log.prompts} |`)
  }
  return out.join("\n") + "\n"
}

/** Rebuilds `dir`'s INDEX.md from the logs in it. */
export function writeIndex(dir: string): void {
  const file = path.join(dir, INDEX_FILE)
  withLock(file, () => writeFileAtomic(file, renderIndex(listLogs(dir))))
}
