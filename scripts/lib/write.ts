// Rebuilds a session's Markdown log from its event file, under a lock, and
// keeps the folder's INDEX.md current.

import fs from "node:fs"
import path from "node:path"
import { isInside, withLock, writeFileAtomic } from "./files.ts"
import { writeIndex } from "./logindex.ts"
import { debugLog, logFileName } from "./paths.ts"
import { frontMatterValue, render, sessionTitle } from "./render.ts"
import { readSettings } from "./settings.ts"
import { readEvents } from "./store.ts"
import { ofType, type Env, type SessionEvent, type StartEvent } from "./types.ts"

/**
 * Where the log is written. A log is created without a title and renamed
 * when its first prompt arrives. A summary renames it again, after the
 * summary's title. A log that already had a title when this session picked it
 * up keeps its name until it gets a summary.
 */
export function logPath(start: StartEvent, events: SessionEvent[]): string {
  const dir = path.dirname(start.log)
  const summary = ofType(events, "summary").at(-1)
  if (summary) return path.join(dir, logFileName(start.t, start.sessionId, summary.title))
  if (path.basename(start.log) !== logFileName(start.t, start.sessionId)) return start.log
  const title = sessionTitle(start, events)
  if (!title) return start.log
  return path.join(dir, logFileName(start.t, start.sessionId, title))
}

/**
 * Removes this session's other logs in `dir`: the names it had before its
 * latest rename. Files are matched by their name's session id suffix and
 * then their front matter, so another session's log is never touched.
 */
function removeOldNames(dir: string, keep: string, sessionId: string): void {
  const suffix = `_${sessionId.slice(0, 8)}.md`
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name)
    if (!name.endsWith(suffix) || file === keep) continue
    try {
      const head = fs.readFileSync(file, "utf8").slice(0, 4096)
      if (frontMatterValue(head, "session_id") === sessionId) fs.rmSync(file, { force: true })
    } catch {
      // Gone already, or unreadable: leave it.
    }
  }
}

/** Renders the events in `file` to the session's Markdown log. */
export function writeLog(env: Env, file: string): void {
  withLock(file, () => {
    const events = readEvents(file)
    const [start] = ofType(events, "start")
    if (!start) return
    // If the project was deleted or moved mid-session, don't recreate its
    // folders just to hold the log.
    if (isInside(start.root, start.log) && !fs.existsSync(start.root)) {
      debugLog(env, { level: "SKIP", reason: "project folder no longer exists", session_id: start.sessionId })
      return
    }
    const { maxCommand, mode } = readSettings(env)
    const target = logPath(start, events)
    const dir = path.dirname(target)
    fs.mkdirSync(dir, { recursive: true })
    const created = !fs.existsSync(target)
    writeFileAtomic(target, render(events, { maxCommand, mode }))
    if (created) removeOldNames(dir, target, start.sessionId)

    // The index changes when a log appears or is renamed (both create a
    // file), when a session ends, and when it gets a summary. Other writes
    // leave it alone.
    const last = events.at(-1)?.type
    if (created || last === "end" || last === "summary") writeIndex(dir)
  })
}
