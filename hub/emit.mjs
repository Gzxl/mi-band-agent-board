// Optional local hook receiver. No raw event log and no approval decisions.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyEvent, prune } from '../agent-board/core.js'

const agent = process.argv[2]
const dir = process.env.AGENT_HUB_DIR || path.join(os.homedir(), '.agent-hub')
const state = path.join(dir, 'state.json')
const lock = path.join(dir, 'state.lock')

function update(event) {
  fs.mkdirSync(dir, {recursive:true, mode:0o700})
  for (let i=0; i<40; i++) {
    try {
      fs.mkdirSync(lock, {mode:0o700})
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmdirSync(lock)
      } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
      continue
    }
    const temp = state + '.' + process.pid + '.tmp'
    try {
      let prev = {}
      try { prev = JSON.parse(fs.readFileSync(state, 'utf8')) }
      catch (err) { if (err.code !== 'ENOENT') throw err }
      const now = Math.floor(Date.now()/1000)
      const next = prune(applyEvent(prev, agent, event, now), now)
      fs.writeFileSync(temp, JSON.stringify(next), {mode:0o600, flag:'wx'})
      fs.renameSync(temp, state)
    } finally {
      fs.rmdirSync(lock)
    }
    return
  }
  throw Error('state busy')
}

function finish() {
  if (agent === 'antigravity') process.stdout.write('{}')
}
if (agent === 'codex' || agent === 'antigravity') {
  let input = ''
  const timer = setTimeout(() => process.stdin.destroy(), 1500)
  try {
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      input += chunk
      if (input.length > 8 * 1024 * 1024) throw Error('large input')
    }
    clearTimeout(timer)
    const event = JSON.parse(input)
    if (event && (event.hook_event_name || event.hookEventName)) update(event)
  } catch {
    process.stderr.write('agent-board: hook event skipped\n')
  } finally {
    clearTimeout(timer)
    finish()
  }
}
