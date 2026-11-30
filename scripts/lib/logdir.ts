// Picks and prepares the folder a session's log goes in, and keeps it out of
// git. Logs hold whatever was typed into a prompt, so a log reaching a remote
// is a credential leak.
//
// By default the folder is under ~/.claude, outside any project. If it is
// inside a git work tree anyway (SESSION_LOGGER_DIR points into the project,
// or the config folder itself is versioned), it gets two ignore rules: a
// `.gitignore` holding `*`, and an entry in the clone's `info/exclude`, which
// is never pushed. If git already tracks a file there, the folder isn't used.

import fs from "node:fs"
import path from "node:path"
import { runGit } from "./git.ts"
import { debugLog, logsRoot, projectFolderName } from "./paths.ts"
import type { Env } from "./types.ts"

const IGNORE_ALL = "*\n"

/** Writes the folder's `.gitignore` unless it already holds exactly `*`. */
function ignoreEverything(dir: string): void {
  const file = path.join(dir, ".gitignore")
  try {
    if (fs.readFileSync(file, "utf8") === IGNORE_ALL) return
  } catch {
    // Missing: write it.
  }
  fs.writeFileSync(file, IGNORE_ALL)
}

/** A path as a literal gitignore pattern, anchored at the work tree root. */
export function excludePattern(prefix: string): string {
  return "/" + prefix.replace(/[\\*?[\]!#]/g, "\\$&").replace(/ $/, "\\ ")
}

function addToExclude(dir: string, prefix: string): void {
  const where = runGit(dir, ["rev-parse", "--git-path", "info/exclude"])
  if (!where.ok || !where.out) return
  const file = path.resolve(dir, where.out)
  const line = excludePattern(prefix)
  let text = ""
  try {
    text = fs.readFileSync(file, "utf8")
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true })
  }
  if (text.split(/\r?\n/).includes(line)) return
  const sep = text && !text.endsWith("\n") ? "\n" : ""
  fs.appendFileSync(file, `${sep}# session-logger: keep session logs out of git\n${line}\n`)
}

/**
 * Creates `dir` and makes sure git ignores it. Returns false if git already
 * tracks something in it, so it must not be used.
 */
export function guard(env: Env, dir: string): boolean {
  fs.mkdirSync(dir, { recursive: true })
  // Where `dir` sits inside its work tree, e.g. "docs/logs/". Fails outside one.
  const prefix = runGit(dir, ["rev-parse", "--show-prefix"])
  if (!prefix.ok) {
    ignoreEverything(dir) // In case the folder is put under git later.
    return true
  }
  const tracked = runGit(dir, ["ls-files", "--", "."])
  if (tracked.ok && tracked.out) {
    debugLog(env, {
      level: "ERROR",
      reason: "git tracks files in the log folder; not logging there",
      dir,
      tracked: tracked.out.split("\n").slice(0, 5),
    })
    return false
  }
  ignoreEverything(dir)
  // An empty prefix means `dir` is the top of a repository: its `.gitignore`
  // already covers everything, and there's no narrower pattern to add.
  if (prefix.out) addToExclude(dir, prefix.out)
  return true
}

/**
 * The folder to write this project's logs to: `preferred`, or the default
 * folder under the config dir if git tracks files in `preferred`. Null if
 * neither can be used.
 */
export function prepareLogDir(env: Env, preferred: string, root: string): string | null {
  if (guard(env, preferred)) return preferred
  const fallback = path.join(logsRoot(env), projectFolderName(root))
  if (path.resolve(fallback) === path.resolve(preferred)) return null
  return guard(env, fallback) ? fallback : null
}
