// User settings, read from the environment on every hook call.

import type { Env } from "./types.ts"

/**
 * What a log holds. `conversation`: your prompts and Claude's replies.
 * `full`: those, plus files touched, commands run and the final git status.
 */
export type LogMode = "conversation" | "full"

export type ReplyMode = "final" | "all"

export interface Settings {
  /** `SESSION_LOGGER_MODE`, default "conversation". */
  mode: LogMode
  /** Which of Claude's text to keep per turn (`SESSION_LOGGER_REPLIES`, default "final"). */
  replies: ReplyMode
  /** Longest command text kept in the log (`SESSION_LOGGER_MAX_COMMAND`, default 500). */
  maxCommand: number
  /** Summarize each session with a small model when it ends (`SESSION_LOGGER_SUMMARY`, default on). */
  summary: boolean
  /** The model for summaries (`SESSION_LOGGER_SUMMARY_MODEL`, default "haiku"). */
  summaryModel: string
}

const OFF = new Set(["off", "0", "false", "no"])

/** Kept in step with the check in hook.mjs, which skips tool hooks early. */
export function logMode(env: Env): LogMode {
  return env.SESSION_LOGGER_MODE === "full" ? "full" : "conversation"
}

export function readSettings(env: Env): Settings {
  return {
    mode: logMode(env),
    replies: env.SESSION_LOGGER_REPLIES === "all" ? "all" : "final",
    maxCommand: Number(env.SESSION_LOGGER_MAX_COMMAND) || 500,
    summary: !OFF.has((env.SESSION_LOGGER_SUMMARY ?? "").trim().toLowerCase()),
    summaryModel: env.SESSION_LOGGER_SUMMARY_MODEL?.trim() || "haiku",
  }
}
