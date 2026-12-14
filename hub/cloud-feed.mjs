// One writer for opt-in collectors. Both a browser row and an exported cloud
// snapshot must supply the canonical remote conversation ID. Do not read chat text.
import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,renameSync,rmdirSync,statSync} from 'node:fs'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {resolve,join} from 'node:path'
import {safeLabel} from '../agent-board/core.js'

const states=new Set(['running','waiting','done','idle','error'])
function digest(id) {
  return createHash('sha256').update(id.trim().toLowerCase()).digest('hex').slice(0,32)
}

export function reduceCloud(previous,snapshot,now) {
  if (!Array.isArray(snapshot?.tasks) || !Number.isInteger(snapshot.at) ||
      snapshot.at<=now-90 || snapshot.at>now+5) throw Error('invalid or stale sample')
  const tasks=new Map()
  for (const t of previous?.tasks || []) if (now-t.seen<86400) tasks.set(t.id,t)
  let partial=!!snapshot.partial || snapshot.tasks.length>100
  for (const row of snapshot.tasks.slice(0,100)) {
    if (typeof row?.id!=='string' || !/^[a-zA-Z0-9_-]{6,128}$/.test(row.id) || !states.has(row.state)) {
      partial=true
      continue
    }
    const id=digest(row.id)
    const old=tasks.get(id)
    const seen=Math.min(now,snapshot.at)
    const updated=row.updatedAt ?? seen
    if (!Number.isInteger(updated) || updated<1 || updated>seen+5) {partial=true;continue}
    if (old && (old.seen>seen || old.updated>updated)) continue
    const reason=['approval','answer'].includes(row.reason) ? row.reason : ''
    const active=['running','waiting'].includes(row.state)
    const resume=old && seen-old.seen<90
    const same=old && old.state===row.state && old.reason===reason
    const newTurn=!old || (active && !['running','waiting'].includes(old.state)) || (!resume && active)
    const changed=same && !newTurn ? old.changed : Math.min(seen,updated)
    const finished=old && ['running','waiting'].includes(old.state) && row.state==='done'
    // Discovery, reconnect, cancellation and unknown transitions cannot trigger a completion.
    const silent=!resume || (same ? old.silent : (row.state==='done' && !finished))
    tasks.set(id,{id,seen,updated,state:row.state,reason,changed,silent,
      start:newTurn ? changed : old.start, round:newTurn ? randomUUID() : old.round,
      completed:(old?.completed || 0)+(finished && resume ? 1 : 0),
      model:safeLabel(row.model,64) || (newTurn ? '' : old.model),
      project:safeLabel(row.project,32) || old?.project || ''})
  }
  // Closed tasks contribute to the 24-hour completion count. A missing active
  // row becomes unknown after 90 seconds, never implicitly successful.
  const rows=[...tasks.values()]
  // When the sidebar contains long history, never evict an active task for a closed row.
  const rank=t=>now-t.seen>=90 ? 2 : ['done','idle'].includes(t.state) ? 1 : 0
  rows.sort((a,b)=>rank(a)-rank(b) || b.seen-a.seen)
  return {version:1,at:Math.max(previous?.at || 0,Math.min(snapshot.at,now)),partial:partial || rows.length>100,tasks:rows.slice(0,100)}
}

export function saveCloud(snapshot,dir=process.env.AGENT_HUB_DIR || join(homedir(),'.agent-hub')) {
  mkdirSync(dir,{recursive:true,mode:0o700})
  const file=join(dir,'agy-cloud.json')
  const lock=file+'.lock'
  for (let i=0;;i++) {
    try {mkdirSync(lock,{mode:0o700});break}
    catch(e) {
      if (e.code!=='EEXIST'|| i>40) throw e
      try {if (Date.now()-statSync(lock).mtimeMs>5000) rmdirSync(lock)} catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)
    }
  }
  try {
    let prev
    try {prev=JSON.parse(readFileSync(file,'utf8'))} catch(e) {if(e.code!=='ENOENT') throw e}
    const next=reduceCloud(prev,snapshot,Math.floor(Date.now()/1000))
    const tmp=file+'.'+randomUUID()
    writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'})
    renameSync(tmp,file)
    return next.tasks.length
  } finally {rmdirSync(lock)}
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const raw=readFileSync(0,'utf8')
    if (raw.length>262144) throw Error()
    console.log('AGY cloud rows:',saveCloud(JSON.parse(raw)))
  } catch {console.error('Invalid or unavailable AGY cloud snapshot');process.exitCode=1}
}
