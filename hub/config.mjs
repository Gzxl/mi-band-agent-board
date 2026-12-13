// Print a snippet for manual merging. Never modify the user's hook config.
import { fileURLToPath } from 'node:url'
const name = process.argv[2]
if (!['codex','antigravity'].includes(name)) {
  console.error('Usage: node hub/config.mjs codex|antigravity')
  process.exit(1)
}
const quote = p => "'" + p.replaceAll("'", "'\\''") + "'"
const run = [process.execPath, fileURLToPath(new URL('./emit.mjs', import.meta.url)), name]
const hook = {type:'command', command:run.map(quote).join(' '), timeout:5}
const block = {hooks:[hook]}
const codex = ['SessionStart','UserPromptSubmit','PreToolUse','PermissionRequest','PostToolUse','Stop']
const config = name === 'codex'
  ? {hooks:Object.fromEntries(codex.map(key=>[key,[block]]))}
  : {'agent-hub':{SessionStart:[hook], PreInvocation:[hook], PostInvocation:[hook],
      PostToolUse:[{matcher:'*', ...block}], Stop:[hook]}}
console.log(JSON.stringify(config,null,2))
