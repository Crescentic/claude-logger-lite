// Shapes of the data session-logger handles: the hook input from Claude Code,
// and the events it stores for each session, plus two helpers for narrowing
// them.

export type Env = Record<string, string | undefined>

/** The JSON Claude Code sends a hook on stdin (only the fields we use). */
export interface HookInput {
  session_id?: unknown
  cwd?: string
  source?: string
  reason?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  /** UserPromptSubmit: what the user typed. */
  prompt?: string
  /** Links a prompt to the Stop that ends its turn. */
  prompt_id?: string
  /** Stop: Claude's final message for the turn. */
  last_assistant_message?: string
  transcript_path?: string
}

/** Hook input whose `session_id` has been checked. */
export interface SessionInput extends HookInput {
  session_id: string
}

export type Verb = "read" | "write" | "edit"

export interface StartEvent {
  type: "start"
  t: string
  sessionId: string
  cwd: string
  root: string
  repo: string
  branch: string
  source: string
  late: boolean
  /** Absolute path of the Markdown log. */
  log: string
  /** Entries kept from an existing log when the event file had to be recreated. */
  carried?: CarriedEntries
}

/**
 * Lines taken verbatim from an existing log, for when a session's event file
 * is gone (expired after 30 idle days, or a different CLAUDE_CONFIG_DIR) but
 * its log is still there.
 */
export interface CarriedEntries {
  /** When the event file was recreated. */
  at: string
  /** The log's title, from its front matter. */
  title?: string
  /** The log's first prompt, when its title came from a summary. */
  firstPrompt?: string
  /** The log's summary, if it had one. */
  summary?: Summary
  /** The Conversation section's Markdown, verbatim. */
  conversation?: string
  files: string[]
  commands: string[]
}

export interface FileEvent {
  type: "file"
  t: string
  tool: string
  verb: Verb
  path: string
}

export interface CmdEvent {
  type: "cmd"
  t: string
  tool: string
  command: string
  description: string
}

/** Something the user typed to Claude. */
export interface PromptEvent {
  type: "prompt"
  t: string
  promptId: string
  text: string
}

/** Claude's reply at the end of a turn. */
export interface ReplyEvent {
  type: "reply"
  t: string
  /** The prompt this answers; "" if unknown. */
  promptId: string
  /** Claude's final message. */
  text: string
  /** Every message Claude wrote in the turn, when SESSION_LOGGER_REPLIES=all. */
  messages?: string[]
}

export interface ResumeEvent {
  type: "resume"
  t: string
  source: string
}

export interface StopEvent {
  type: "stop"
  t: string
}

export interface EndEvent {
  type: "end"
  t: string
  reason: string
  /**
   * `git status --short`: "" when clean, `null` when it couldn't be read.
   * Absent when the session ended in conversation mode, which doesn't run git.
   */
  gitStatus?: string | null
  /** Why `gitStatus` is null. */
  gitError?: string
}

export type TaskStatus = "done" | "partly done" | "not done" | "answered"
export const TASK_STATUSES: readonly TaskStatus[] = ["done", "partly done", "not done", "answered"]

/** One thing the user asked for in a session, as the summary model saw it. */
export interface Task {
  asked: string
  done: string
  status: TaskStatus
}

/** What a summary holds. */
export interface Summary {
  title: string
  summary: string
  tasks: Task[]
}

/** A model's summary of the session so far (see lib/summary.ts). */
export interface SummaryEvent extends Summary {
  type: "summary"
  t: string
  model: string
  /** How many prompts the summary covers; a session continued after it gets a new one. */
  prompts: number
}

/** A summary attempt that failed. Three in a row and the session isn't tried again. */
export interface SummaryErrorEvent {
  type: "summary-error"
  t: string
  error: string
}

export type SessionEvent =
  | StartEvent
  | SummaryEvent
  | SummaryErrorEvent
  | PromptEvent
  | ReplyEvent
  | FileEvent
  | CmdEvent
  | ResumeEvent
  | StopEvent
  | EndEvent

/** The events of one kind, typed as that kind. */
export function ofType<K extends SessionEvent["type"]>(
  events: SessionEvent[],
  type: K
): Extract<SessionEvent, { type: K }>[] {
  return events.filter((e): e is Extract<SessionEvent, { type: K }> => e.type === type)
}

/** The `code` of a Node.js system error (such as `EEXIST`), if it has one. */
export function errorCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code
}
