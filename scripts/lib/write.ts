// Rebuilds a session's Markdown log from its event file, under a lock, and
// keeps the folder's INDEX.md current.

import fs from "node:fs"
import path from "node:path"
import { isInside, withLock, writeFileAtomic } from "./files.ts"
import { writeIndex } from "./logindex.ts"
import { debugLog, logFileName } from "./paths.ts"
import { render, sessionTitle } from "./render.ts"
import { readSettings } from "./settings.ts"
import { readEvents } from "./store.ts"
import { ofType, type Env, type SessionEvent, type StartEvent } from "./types.ts"

/**
 * Where the log is written. A log is created without a title and renamed
 * once, when its first prompt arrives. A log that already had a title when
 * this session picked it up keeps its name.
 */
export function logPath(start: StartEvent, events: SessionEvent[]): string {
  if (path.basename(start.log) !== logFileName(start.t, start.sessionId)) return start.log
  const title = sessionTitle(start, events)
  if (!title) return start.log
  return path.join(path.dirname(start.log), logFileName(start.t, start.sessionId, title))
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
    if (target !== start.log) fs.rmSync(start.log, { force: true })

    // The index changes when a log appears or gets its title (both create a
    // file) and when a session ends. Other writes leave it alone.
    if (created || events.at(-1)?.type === "end") writeIndex(dir)
  })
}
