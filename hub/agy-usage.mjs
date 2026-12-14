// Optional CLI adapter. Discard the response text, account and conversation metadata.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, renameSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {safeLabel} from '../agent-board/core.js'

export function normalizeUsage(raw, at) {
  const command=raw?.command
  if (command?.name!=='usage' || raw.status!=='SUCCESS' || !Array.isArray(command.data?.groups))
    throw Error('invalid usage')
  const groups=[]
  for (const group of command.data.groups) {
    const name=safeLabel(group?.name,48)
    if (!name || !Array.isArray(group.buckets)) continue
    const models=Array.isArray(group.models) ? group.models :
      /^Models within this group:\s*(.*)/i.exec(group.description || '')?.[1].split(',') || []
    const buckets=[]
    for (const b of group.buckets) {
      const window=safeLabel(b?.window,16)
      const reset=b?.reset_time ? Math.floor(Date.parse(b.reset_time)/1000) : 0
      if (!window || !Number.isFinite(reset) || (reset && reset<=at)) continue
      const f=b.remaining_fraction
      const n=b.remaining_count ?? b.remaining
      if (Number.isFinite(f) && f>=0 && f<=1) buckets.push({window,reset,pct:Math.round(f*100)})
      else if (Number.isSafeInteger(n) && n>=0) buckets.push({window,reset,count:n})
    }
    if (buckets.length) groups.push({name,models:models.map(m=>safeLabel(m,64)).filter(Boolean).slice(0,48),buckets:buckets.slice(0,8)})
  }
  return {version:1,at,groups:groups.slice(0,12)}
}

export function collectUsage() {
  const bin=process.env.AGY_BIN || [join(homedir(),'.local/bin/agy'),'/opt/homebrew/bin/agy','/usr/local/bin/agy'].find(existsSync) || 'agy'
  const raw=execFileSync(bin,['usage','--json'],{timeout:30000,maxBuffer:524288,encoding:'utf8',stdio:['ignore','pipe','pipe']})
  const sample=normalizeUsage(JSON.parse(raw),Math.floor(Date.now()/1000))
  const dir=process.env.AGENT_HUB_DIR || join(homedir(),'.agent-hub')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const path=join(dir,'agy-usage.json')
  const tmp=path+'.'+process.pid
  writeFileSync(tmp,JSON.stringify(sample),{mode:0o600,flag:'wx'})
  renameSync(tmp,path)
  return sample
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const watch=process.argv.includes('--watch')
  function poll() {
    try {
      const s=collectUsage()
      console.log('AGY usage:',s.groups.length,'groups,',s.groups.reduce((n,g)=>n+g.buckets.length,0),'windows')
    } catch {
      console.error('AGY 额度读取失败，请检查 agy usage --json 与登录状态。旧数据到期后自动隐藏。')
      if (!watch) process.exitCode=1
    }
  }
  poll()
  if (watch) setInterval(poll,5*60000)
}
