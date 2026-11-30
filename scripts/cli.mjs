#!/usr/bin/env node
// Entry point for the plugin's commands (find, recent, view): `node cli.mjs <command> ...`.
// The skills in ../skills run it; see cli.ts for the commands.
//
// Plain JavaScript for the same reason as hook.mjs: on a Node too old to run
// TypeScript, it can still say so instead of crashing.

const MIN_NODE = "22.18"

try {
  if (!process.features.typescript) {
    throw new Error(`Node ${process.version} can't run TypeScript; session-logger needs Node ${MIN_NODE} or later`)
  }
  const { run } = await import("./cli.ts")
  const { out, code } = run(process.argv.slice(2), process.env, process.cwd())
  process.stdout.write(out)
  process.exitCode = code
} catch (err) {
  process.stdout.write(`session-logger: ${String(/** @type {Error} */ (err)?.message ?? err)}\n`)
  process.exitCode = 1
}
