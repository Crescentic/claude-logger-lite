// Opens a file in the default browser, where there is one.

import fs from "node:fs"
import { spawnSync } from "node:child_process"
import type { Env } from "./types.ts"

export type Opener = { command: string; args: string[] } | { skip: string }

function procVersion(): string {
  try {
    return fs.readFileSync("/proc/version", "utf8")
  } catch {
    return ""
  }
}

/** How to open `file` on this machine, or why it can't be opened here. */
export function opener(
  file: string,
  env: Env,
  platform: NodeJS.Platform = process.platform,
  kernel = platform === "linux" ? procVersion() : ""
): Opener {
  if (env.SESSION_LOGGER_NO_OPEN === "1") return { skip: "SESSION_LOGGER_NO_OPEN is set" }
  if (platform === "win32") return { command: "explorer.exe", args: [file] }
  if (platform === "darwin") {
    if (env.SSH_CONNECTION) return { skip: "this is an SSH session" }
    return { command: "open", args: [file] }
  }
  const wsl = platform === "linux" && (Boolean(env.WSL_DISTRO_NAME) || /microsoft/i.test(kernel))
  if (wsl) return { command: "wslview", args: [file] }
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return { skip: "there is no desktop display" }
  return { command: "xdg-open", args: [file] }
}

/** Opens `file`. Returns null on success, or the reason it wasn't opened. */
export function openFile(file: string, env: Env): string | null {
  const how = opener(file, env)
  if ("skip" in how) return how.skip
  const result = spawnSync(how.command, how.args, { stdio: "ignore", timeout: 10_000, windowsHide: true })
  if (result.error) return `${how.command} couldn't be run (${(result.error as NodeJS.ErrnoException).code ?? result.error.message})`
  // explorer.exe reports 1 even when it opened the file.
  if (result.status !== 0 && how.command !== "explorer.exe") return `${how.command} exited with ${result.status}`
  return null
}
