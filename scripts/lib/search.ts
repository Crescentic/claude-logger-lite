// Finding sessions across log folders, for `find`, `recent` and `view`.

import fs from "node:fs"
import path from "node:path"
import { projectInfo } from "./git.ts"
import { listLogs, type LogSummary } from "./logindex.ts"
import { legacyLogDir, logDir, logsRoot, projectFolderName } from "./paths.ts"
import { OWN_COMMAND, parseLog } from "./render.ts"
import type { Env, Summary } from "./types.ts"

export interface Turn {
  who: "You" | "Claude"
  /** `HH:MM`, UTC. */
  time: string
  text: string
}

export interface Session extends LogSummary {
  turns: Turn[]
  /** The model's summary, if the session has one. */
  summary?: Summary
}

const TURN_HEADING = /^### (\d\d:\d\d) — (You|Claude)$/gm

/** Splits a log's conversation Markdown into turns. */
export function splitTurns(conversation: string): Turn[] {
  const turns: Turn[] = []
  const heads = [...conversation.matchAll(TURN_HEADING)]
  heads.forEach((m, i) => {
    const start = (m.index ?? 0) + m[0].length
    const end = heads[i + 1]?.index ?? conversation.length
    turns.push({
      who: m[2] === "You" ? "You" : "Claude",
      time: m[1] ?? "",
      text: conversation.slice(start, end).trim(),
    })
  })
  return turns
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * The folders that may hold logs. All projects: every folder under the logs
 * root. `here`: only the current project's. Either way, the current project's
 * `SESSION_LOGGER_DIR` and its 0.2.0 folder (`docs/sessions/logs`) are added.
 */
export function logFolders(env: Env, cwd: string, here: boolean): string[] {
  const { root } = projectInfo(cwd, { details: false })
  const folders: string[] = []
  if (here) {
    folders.push(path.join(logsRoot(env), projectFolderName(root)))
  } else {
    try {
      for (const name of fs.readdirSync(logsRoot(env))) folders.push(path.join(logsRoot(env), name))
    } catch {
      // No logs yet.
    }
  }
  folders.push(logDir(env, root), legacyLogDir(root))
  return [...new Set(folders.map((f) => path.resolve(f)))].filter(isDir)
}

/** A session whose every prompt ran this plugin's own commands, such as the one that ran `find`. */
function onlyOwnCommands(turns: Turn[]): boolean {
  const prompts = turns.filter((t) => t.who === "You")
  return prompts.length > 0 && prompts.every((t) => OWN_COMMAND.test(t.text))
}

/** Every session in `folders`, newest first, leaving out sessions that only ran this plugin's commands. */
export function loadSessions(folders: string[]): Session[] {
  const seen = new Set<string>()
  const sessions: Session[] = []
  for (const folder of folders) {
    for (const log of listLogs(folder)) {
      if (seen.has(log.sessionId)) continue
      seen.add(log.sessionId)
      let md: string
      try {
        md = fs.readFileSync(log.file, "utf8")
      } catch {
        continue
      }
      const parsed = parseLog(md)
      const turns = splitTurns(parsed.conversation)
      if (onlyOwnCommands(turns)) continue
      const session: Session = { ...log, project: log.project || folder, turns }
      if (parsed.summary) session.summary = parsed.summary
      sessions.push(session)
    }
  }
  return sessions.sort((a, b) => b.started.localeCompare(a.started))
}

/** Turns worth searching: everything except runs of this plugin's own commands. */
function searchable(turns: Turn[]): Turn[] {
  const out: Turn[] = []
  let skipping = false
  for (const turn of turns) {
    if (turn.who === "You") skipping = OWN_COMMAND.test(turn.text)
    if (!skipping) out.push(turn)
  }
  return out
}

/** A session's summary and tasks as one text, for searching. "" without a summary. */
export function summaryText(session: Session): string {
  const s = session.summary
  if (!s) return ""
  return [s.summary, ...s.tasks.map((t) => `${t.asked} ${t.done}`)].join("\n")
}

function fold(text: string): string {
  return text.normalize("NFKC").toLowerCase()
}

/** The search words: lowercased, deduplicated, empty ones dropped. */
export function searchWords(query: string[]): string[] {
  return [...new Set(query.flatMap((q) => fold(q).split(/\s+/)).filter(Boolean))]
}

const SNIPPET = 240

/** About `SNIPPET` characters of `text` around the first of `words` in it, on one line. */
export function snippet(text: string, words: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= SNIPPET) return flat
  // Positions are found in a lowercased copy; close enough for placing a window.
  const lower = flat.toLowerCase()
  const hits = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0)
  const at = hits.length ? Math.min(...hits) : 0
  const start = Math.max(0, Math.min(at - Math.floor(SNIPPET / 3), flat.length - SNIPPET))
  const end = start + SNIPPET
  return `${start > 0 ? "…" : ""}${flat.slice(start, end).trim()}${end < flat.length ? "…" : ""}`
}

export interface Hit {
  turn: Turn
  snippet: string
  /** For a prompt: Claude's reply to it, so the answer is there even when it doesn't contain the words. */
  reply?: { turn: Turn; snippet: string }
}

export interface Match {
  session: Session
  /** The turns that contain any of the words, in order, at most `TURNS_PER_MATCH`. */
  turns: Hit[]
}

const TURNS_PER_MATCH = 3

/**
 * Sessions that contain every word (in their title, summary, tasks or any turn), newest
 * first. A word matches inside longer words: "auth" finds "OAuth". The title
 * counts only when it's a real prompt, not one of this plugin's commands.
 */
export function findSessions(sessions: Session[], words: string[]): Match[] {
  if (!words.length) return []
  const matches: Match[] = []
  for (const session of sessions) {
    const turns = searchable(session.turns)
    const texts = turns.map((t) => fold(t.text))
    const title = OWN_COMMAND.test(session.title) ? "" : fold(session.title)
    const summary = fold(summaryText(session))
    if (!words.every((w) => title.includes(w) || summary.includes(w) || texts.some((t) => t.includes(w)))) continue
    const scored = turns
      .map((turn, i) => ({ turn, i, score: words.filter((w) => texts[i]?.includes(w)).length }))
      .filter((t) => t.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, TURNS_PER_MATCH)
      .sort((a, b) => a.i - b.i)
    const shown = new Set(scored.map((t) => t.i))
    const hits = scored.map(({ turn, i }): Hit => {
      const next = turns[i + 1]
      const hit: Hit = { turn, snippet: snippet(turn.text, words) }
      if (turn.who === "You" && next?.who === "Claude" && !shown.has(i + 1)) {
        hit.reply = { turn: next, snippet: snippet(next.text, words) }
      }
      return hit
    })
    matches.push({ session, turns: hits })
  }
  return matches
}
