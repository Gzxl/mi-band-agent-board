// Check an opted-in source without loading the app, triggering notifications
// or printing any project, model, account or conversation identifiers.
import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mergeCloud} from '../agent-board/core.js'

export function checkSource(feed,now,observed) {
  const rows={}
  const health=mergeCloud(rows,feed,now)
  const counts={running:0,waiting:0,done:0,idle:0,error:0}
  let transitions=0
  const ids=new Set(Object.keys(rows))
  for (const id of observed.keys()) if (!ids.has(id)) observed.delete(id)
  for (const [id,t] of Object.entries(rows)) {
    counts[t.state]++
    if (t.state==='running') observed.set(id,t.turnId)
    if (['done','error','idle'].includes(t.state)) {
      if (!t.silent && observed.get(id)===t.turnId) transitions++
      observed.delete(id)
    }
  }
  return {health,counts,transitions}
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const watch=process.argv.includes('--watch')
  const path=join(process.env.AGENT_HUB_DIR || join(homedir(),'.agent-hub'),'agy-cloud.json')
  const observed=new Map()
  let last=''
  function check() {
    let feed=null
    try {feed=JSON.parse(readFileSync(path,'utf8'))}
    catch(err) {if(err.code!=='ENOENT') feed={}}
    const result=checkSource(feed,Math.floor(Date.now()/1000),observed)
    const summary=JSON.stringify(result)
    if (summary!==last) console.log(summary)
    last=summary
    if (!watch) process.exitCode=result.health==='live'?0:1
    return result.transitions>0
  }
  check()
  if (watch) {
    const timer=setInterval(()=>{if(check())clearInterval(timer)},2000)
  }
}
