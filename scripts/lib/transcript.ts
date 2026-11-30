// Reads Claude's messages for one turn from the session transcript that
// Claude Code passes to hooks (`transcript_path`).
//
// The transcript format is internal to Claude Code, not a documented
// interface, so this is only used for `SESSION_LOGGER_REPLIES=all`. The default
// (final message only) comes straight from the Stop hook's
// `last_assistant_message`. Anything unexpected here returns null, and the
// caller falls back to the final message.
//
// What we rely on, as seen in Claude Code 2.1:
// - one JSON object per line;
// - the prompt is a `type: "user"` entry with the turn's `promptId`, whose
//   `message.content` is a string (or text blocks, not tool results);
// - Claude's output is `type: "assistant"` entries whose `message.content` is
//   a list of blocks; the `text` blocks are what Claude said. Entries with
//   `isSidechain: true` belong to subagents and are skipped.

import fs from "node:fs"

const FIRST_CHUNK = 256 * 1024
const MAX_READ = 64 * 1024 * 1024

interface Entry {
  type?: unknown
  promptId?: unknown
  isSidechain?: unknown
  isMeta?: unknown
  message?: { content?: unknown }
}

function isPromptEntry(entry: Entry, promptId: string): boolean {
  if (entry.type !== "user" || entry.promptId !== promptId || entry.isMeta) return false
  const content = entry.message?.content
  if (typeof content === "string") return true
  // A prompt with attachments is a list of blocks; a tool result is not a prompt.
  return Array.isArray(content) && !content.some((b) => (b as { type?: unknown })?.type === "tool_result")
}

function textBlocks(entry: Entry): string[] {
  if (entry.type !== "assistant" || entry.isSidechain || entry.isMeta) return []
  const content = entry.message?.content
  if (!Array.isArray(content)) return []
  const texts: string[] = []
  for (const block of content) {
    const b = block as { type?: unknown; text?: unknown }
    if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) texts.push(b.text.trim())
  }
  return texts
}

/** Reads the last `size` bytes and returns the complete lines in them. */
function tailLines(file: string, fileSize: number, size: number): string[] {
  const start = Math.max(0, fileSize - size)
  const buffer = Buffer.alloc(fileSize - start)
  const fd = fs.openSync(file, "r")
  try {
    fs.readSync(fd, buffer, 0, buffer.length, start)
  } finally {
    fs.closeSync(fd)
  }
  const lines = buffer.toString("utf8").split("\n")
  if (start > 0) lines.shift() // Probably cut mid-line.
  return lines
}

/**
 * Every piece of text Claude wrote in the turn that started with `promptId`,
 * in order. Null if the transcript can't be read or the turn isn't found.
 */
export function turnMessages(transcriptPath: string, promptId: string): string[] | null {
  try {
    const fileSize = fs.statSync(transcriptPath).size
    // Turns are near the end, so read backwards in growing chunks until the
    // prompt that started this one is in view.
    for (let size = FIRST_CHUNK; ; size *= 4) {
      const lines = tailLines(transcriptPath, fileSize, size)
      const entries: Entry[] = []
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          entries.push(JSON.parse(line) as Entry)
        } catch {
          // A partial or damaged line: skip it.
        }
      }
      let startIndex = -1
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i]
        if (entry && isPromptEntry(entry, promptId)) {
          startIndex = i
          break
        }
      }
      if (startIndex !== -1) {
        const messages = entries.slice(startIndex + 1).flatMap(textBlocks)
        return messages.length ? messages : null
      }
      if (size >= fileSize || size >= MAX_READ) return null
    }
  } catch {
    return null
  }
}
