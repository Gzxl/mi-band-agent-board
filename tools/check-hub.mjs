import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'agent-board-'))
try {
  for (const agent of ['codex','antigravity']) {
    const cfg = JSON.parse(execFileSync(process.execPath,['hub/config.mjs',agent]))
    const cmd = agent === 'codex' ? cfg.hooks.Stop[0].hooks[0].command : cfg['agent-hub'].Stop[0].command
    const id = agent + ':example'
    const sequence = agent === 'codex'
      ? [['UserPromptSubmit','running'],['PermissionRequest','waiting'],['Stop','done']]
      : [['PreInvocation','running'],['Stop','error'],['PreInvocation','running'],['Stop','done']]
    for (const [hookEventName, expected] of sequence) {
      const event = {hookEventName,session_id:'example',conversationId:'example',cwd:'/mock/demo',
        projectName:'Project',conversationTitle:'Task',prompt:'DO_NOT_SAVE',terminationReason:expected==='error'?'ERROR':''}
      const result = execFileSync('/bin/sh',['-c',cmd],{env:{...process.env,AGENT_HUB_DIR:dir},
        input:JSON.stringify(event),encoding:'utf8'})
      assert.equal(result,agent==='codex'?'':'{}')
      const raw=fs.readFileSync(path.join(dir,'state.json'),'utf8')
      assert.ok(!raw.includes('DO_NOT_SAVE') && !raw.includes('/mock/'))
      const item = JSON.parse(raw).sessions[id]
      assert.equal(item.state,expected)
      assert.equal(item.title,'Task')
      assert.equal(item.projectName,'Project')
    }
  }
  assert.deepEqual(fs.readdirSync(dir),['state.json'])
  console.log('OK: both hook adapters, private fixture, no transcript or absolute path in state')
} finally {
  fs.rmSync(dir,{force:true,recursive:true})
}
