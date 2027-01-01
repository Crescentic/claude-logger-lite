// Best effort, not a shell parser. Keep the surrounding command useful for the log.
export function redact(text: string): string {
  return text
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^\s/:@'"]+:)[^\s/@'"]+@/gi, "$1[REDACTED]@")
    .replace(/(\b(?:[a-z\d_]+_(?:token|secret|key)|password)=)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s;|&'"]+)/gi, "$1[REDACTED]")
    .replace(/(\bauthorization:[ \t]*(?:(?:Basic|Bearer|Token)[ \t]+)?)[^\s'";|&]+/gi, "$1[REDACTED]")
    .replace(/(\bBearer[ \t]+)[a-z\d._~+/-]+=*/gi, "$1[REDACTED]")
    .replace(/\b(?:(?:gh[pos]_|github_pat_|sk-|xox[bpas]-)[a-zA-Z\d_-]+|AKIA[A-Z\d]{16}\b)/g, "[REDACTED]")
}
