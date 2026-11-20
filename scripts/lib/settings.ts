// User settings, read from the environment on every hook call.

import type { Env } from "./types.ts"

export type ReplyMode = "final" | "all"

export interface Settings {
  /** Record files touched and commands run (`SESSION_LOGGER_ACTIVITY`, default on). */
  activity: boolean
  /** Which of Claude's text to keep per turn (`SESSION_LOGGER_REPLIES`, default "final"). */
  replies: ReplyMode
  /** Longest command text kept in the log (`SESSION_LOGGER_MAX_COMMAND`, default 500). */
  maxCommand: number
}

export function readSettings(env: Env): Settings {
  return {
    activity: env.SESSION_LOGGER_ACTIVITY !== "0",
    replies: env.SESSION_LOGGER_REPLIES === "all" ? "all" : "final",
    maxCommand: Number(env.SESSION_LOGGER_MAX_COMMAND) || 500,
  }
}
