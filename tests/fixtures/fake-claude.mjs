// A stand-in for `claude -p` in the summary tests. It records how it was
// called (arguments, input, working folder, some environment) to the file in
// FAKE_CLAUDE_RECORD, one JSON line per call, then answers as FAKE_CLAUDE_MODE says.

import fs from "node:fs"

const input = fs.readFileSync(0, "utf8")
const record = process.env.FAKE_CLAUDE_RECORD
if (record) {
  const env = /** @type {Record<string, string | null>} */ ({})
  for (const name of ["SESSION_LOGGER_DISABLE", "CLAUDE_CODE_SESSION_ID", "CLAUDECODE", "CLAUDE_CODE_USE_BEDROCK"]) {
    env[name] = process.env[name] ?? null
  }
  fs.appendFileSync(record, JSON.stringify({ args: process.argv.slice(2), input, cwd: process.cwd(), env }) + "\n")
}

const mode = process.env.FAKE_CLAUDE_MODE || "ok"
const summary = {
  title: process.env.FAKE_CLAUDE_TITLE || "Login page with OAuth",
  summary: "Added a login page with OAuth | PKCE, then fixed the flaky test.",
  tasks: [
    { asked: "Add a login page", done: "Added /login with OAuth | PKCE", status: "done" },
    { asked: "Deploy it", done: "", status: "not done" },
  ],
}

if (mode === "ok") {
  console.log(JSON.stringify({ type: "result", is_error: false, result: "", structured_output: summary }))
} else if (mode === "error") {
  console.log(JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" }))
} else if (mode === "garbage") {
  console.log("hello")
} else if (mode === "exit") {
  process.stderr.write("boom\n")
  process.exit(3)
}
