// Where session-logger keeps things, and the debug log.

import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Env } from "./types.ts"

export const HOOK = "session-logger"
export const INDEX_FILE = "INDEX.md"

export function configDir(env: Env): string {
  return env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")
}

/** Folder holding each session's event file. */
export function stateDir(env: Env): string {
  return path.join(configDir(env), HOOK, "sessions")
}

export function eventsPath(env: Env, sessionId: string): string {
  return path.join(stateDir(env), `${sessionId}.jsonl`)
}

/** Folder holding every project's log folder, outside any repository. */
export function logsRoot(env: Env): string {
  return path.join(configDir(env), HOOK, "logs")
}

/**
 * The path with symlinks followed and, on Windows, short names (`RUNNER~1`)
 * expanded, so one project gets one folder however its path is spelled. A
 * path that doesn't exist is only made absolute.
 */
function realPath(p: string): string {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}

/**
 * A project's folder name under `logsRoot`: its folder name, for people
 * browsing, and a hash of its full path, so two projects named `app` don't
 * share a folder.
 */
export function projectFolderName(root: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = realPath(root)
  // Windows and macOS paths are case-insensitive: `D:\App` and `d:\app` are one project.
  const key = platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 8)
  const name = path.basename(key).replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").slice(0, 40)
  return `${name || "root"}-${hash}`
}

/**
 * Folder for a project's Markdown logs. By default it's outside the project,
 * under `logsRoot`. `SESSION_LOGGER_DIR` overrides it: a relative path is
 * taken from the project root, an absolute one is used as given.
 */
export function logDir(env: Env, root: string): string {
  const dir = env.SESSION_LOGGER_DIR
  return dir ? path.resolve(root, dir) : path.join(logsRoot(env), projectFolderName(root))
}

/** Where logs went before 0.3.0. Find and view still read it. */
export function legacyLogDir(root: string): string {
  return path.join(root, "docs", "sessions", "logs")
}

const SLUG_WORDS = 6
const SLUG_LENGTH = 48

/**
 * A file-name-safe summary of a prompt: its first words, lowercased, joined
 * with `-`. Letters and digits from any script are kept; everything else
 * separates words. "" if nothing usable is left.
 */
export function slug(text: string): string {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  let out = ""
  for (const word of words.slice(0, SLUG_WORDS)) {
    const next = out ? `${out}-${word}` : word
    if (next.length > SLUG_LENGTH) break
    out = next
  }
  return out || (words[0] ?? "").slice(0, SLUG_LENGTH)
}

/**
 * `2026-11-13_0714_add-a-login-page_de810c3a.md`: the UTC start minute, a
 * slug of the first prompt (once there is one), and the short session id.
 * The id always comes last; that's how a session's log is found again.
 */
export function logFileName(startedIso: string, sessionId: string, title = ""): string {
  const day = startedIso.slice(0, 10)
  const hhmm = startedIso.slice(11, 13) + startedIso.slice(14, 16)
  const words = slug(title)
  return `${day}_${hhmm}_${words ? `${words}_` : ""}${sessionId.slice(0, 8)}.md`
}

/** Appends one line to `<config>/hooks-logs/<date>.jsonl`. Never throws. */
export function debugLog(env: Env, entry: Record<string, unknown>): void {
  try {
    const dir = path.join(configDir(env), "hooks-logs")
    fs.mkdirSync(dir, { recursive: true })
    const ts = new Date().toISOString()
    const line = JSON.stringify({ ts, hook: HOOK, ...entry })
    fs.appendFileSync(path.join(dir, `${ts.slice(0, 10)}.jsonl`), line + "\n")
  } catch {
    // The debug log is best effort too.
  }
}
