import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import vm from 'node:vm'
import {execFileSync} from 'node:child_process'
import * as core from '../agent-board/core.js'
import {reduceCloud} from '../hub/cloud-feed.mjs'
import {normalizeUsage} from '../hub/agy-usage.mjs'

const read = name => fs.readFileSync('agent-board/' + name,'utf8')
// wristkit 0.5.0 maps both Mac SDK names to miband/server in buildFor.
// Reject unknown SDK imports instead of silently dropping them.
function compileServer(source) {
  return source.replace(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g, (_,names,mod) => {
    if (mod === 'wristkit/server') mod = 'miband/server'
    assert.ok(['miband/server','./core.js'].includes(mod), 'Unsupported Mac import: '+mod)
    return 'const {'+names+'} = modules['+JSON.stringify(mod)+']'
  })
}
const server = compileServer(read('server.js'))
assert.equal(compileServer("import { publish } from 'wristkit/server'"), compileServer("import { publish } from 'miband/server'"))
assert.throws(()=>compileServer("import { publish } from 'unknown/server'"), /Unsupported Mac import/)
const page = read('index.ux').split('<script>')[1].split('</script>')[0]
  .replace(/^import .*$/gm,'').replace('export default', 'globalThis.app =')
const live = process.argv.includes('--live')
const replay = process.argv.includes('--replay')
if (!live) fs.mkdirSync('dist/preview', { recursive: true })
const archive = {}
const handlers = {}
let pending, finish
let now = Math.floor(Date.now()/1000)
class Clock extends Date {
  constructor(...a) { super(...(a.length ? a : [now*1000])) }
  static now() { return now*1000 }
}
const sid = '00000000-0000-0000-0000-000000000001'
const file = '/mock/.codex/sessions/2026/12/12/rollout-' + sid + '.jsonl'
let hub = {sessions:{}}
let cloudSample=null,usageSample=null
let raw = ''
let timer, board, direction
const alerts = []
const messages = []
const labels = {}
const diagnostics = {}
const band = {connected:true,foreground:false}
const callbacks = []
const schedule = (cb,ms) => {assert.equal(ms,4500);callbacks.push(cb)}
const cfg = {alert:'notify',quietStart:-1}
const context = {
  getStore:name=>name==='band'?band:undefined,
  storage:{set:(k,v)=>{diagnostics[k]=v}}, home: live ? os.homedir() : '/mock',
  readDir: live ? fs.readdirSync : dir => replay && dir.endsWith('/12/12') ?
    Object.keys(archive).map(p=>p.split('/').pop()) : [file.slice(dir.length+1).split('/')[0]],
  stat: live ? path => {const s=fs.statSync(path);return {mtime:s.mtimeMs,size:s.size}} :
    path => ({mtime:now*1000, size:(archive[path] || raw).length}),
  readFile: live ? (path, options) => {
    if (process.env.BOARD_SAMPLE_DIR && /\/agy-(usage|cloud)\.json$/.test(path)) {
      return fs.readFileSync(process.env.BOARD_SAMPLE_DIR+'/'+path.split('/').pop(),'utf8')
    }
    if (!options) return fs.readFileSync(path,'utf8')
    const size=fs.statSync(path).size
    const data=Buffer.alloc(Math.min(size,options.tail))
    const fd=fs.openSync(path,'r')
    try { fs.readSync(fd,data,0,data.length,size-data.length) } finally { fs.closeSync(fd) }
    return data.toString()
  } : path => path.endsWith('/agy-cloud.json') ? JSON.stringify(cloudSample) :
    path.endsWith('/agy-usage.json') ? JSON.stringify(usageSample) :
    path.endsWith('/board-labels.json') ? JSON.stringify(labels) : archive[path] || (path === file ? raw : JSON.stringify(hub)),
  notifyBand: (title,body) => {messages.push([title,body]);alerts.push('notify')}, wakeBand: () => alerts.push('wake'),
  on(name,fn){handlers[name]=fn}, onConfig(){}, getConfig:()=>cfg, setInterval:fn=>timer=fn,
  publish:(name,b)=>{assert.equal(name,'board');board=b}
}
function loadHost() {
  vm.runInNewContext(server,{Date:Clock,setTimeout:schedule,setInterval:context.setInterval,modules:{'miband/server':context,'./core.js':core}})
}
loadHost()
assert.equal(diagnostics.syncHealth.step,'published')
if (live) {
  const app=makePage()
  app.selectBandTile('codex')
  inspectDetail(app,'codex')
  console.log('Local files → server → simulated wristkit → detail', board.cards.map(c=>[c.agent,c.state,c.active]),'bytes',Buffer.byteLength(JSON.stringify(board)))
  assert.ok(!JSON.stringify(board).includes(os.homedir()))
  console.log('Active task names present',board.cards.map(c=>[c.agent,!!c.project,!!c.title]))
  const card=board.cards[1]
  if(process.env.BOARD_SAMPLE_DIR) {
    assert.ok(card.groups?.length,'missing or expired isolated usage sample')
    app.expandAgent('antigravity')
    for(const angle of [90,270]) {
      app.onConfig({orientation:String(angle)})
      if(app.bandAngle!==angle) app.doFlip()
      app.selectBandTile('more')
      const groupCount=card.groups.length
      for(let i=0;i<groupCount;i++){
        const task=app.currentTask(card)
        inspectDetail(app,task.source?'agy-'+task.source:'antigravity')
        assert.ok(app.fragments.some(f=>f.src.includes('/remaining-')))
        assert.ok(app.fragments.some(f=>f.src.includes('/resets-')))
        app.tapPager()
      }
      app.selectBandTile('less')
    }
    assert.ok(!JSON.stringify(card).includes('conversation_id'))
    console.log('Verified live quota rendering at 90/270, groups:',card.groups.length)
  }
  process.exit(0)
}
if (replay) {
  const records=execFileSync('python3',['tools/codex-history.py'],{encoding:'utf8'}).trim().split('\n').map(s=>JSON.parse(s))
  records.sort((a,b)=>Date.parse(a[0])-Date.parse(b[0]))
  const totals={}, running=new Map()
  let example
  for (const [time,id,turn,kind] of records) {
    totals[kind]=(totals[kind]||0)+1
    if (kind==='task_started') running.set(id,turn)
    if (['turn_aborted','turn_failed','task_complete'].includes(kind) && running.get(id)===turn) running.delete(id)
    if (!example && running.size===3) example=[...running.entries()]
  }
  assert.ok(example,'No real three-way overlap found')
  const events=records.filter(([,i,t])=>example.some(([a,b])=>i===a && t===b))
  const track=[]
  let app
  for (const [time,id,turn,type] of events) {
    const stamp=Math.floor(Date.parse(time)/1000)
    // The real host keeps polling even when no turn event arrives.
    if (app) while (now + 60 < stamp) { now+=60; timer() }
    now=stamp
    const path=file.replace(sid,sid.slice(0,-4)+String(id).padStart(4,'0'))
    archive[path]=(archive[path]||'')+JSON.stringify({timestamp:time,type:'event_msg',payload:{type,turn_id:String(turn)}})+'\n'
    handlers.refresh()
    const card=board.cards[0]
    track.push(card.active)
    if (!app) app=makePage()
    else app.onStore('board',board)
    if (card.active===3) {
      assert.ok(app.bandTiles[0].images.some(p=>p.src.includes('count-running')))
      screenshot('history',app)
      app.selectBandTile('codex')
      const seen=new Set()
      for (let i=0;i<3;i++) {
        inspectDetail(app,'codex')
        seen.add(app.selected.codex)
        app.onSwipe('right')
      }
      assert.equal(seen.size,3)
    }
    if (app.finished) finish()
  }
  assert.deepEqual(track,[1,2,3,2,1,0])
  assert.equal(app.page,0)
  assert.equal(alerts.length,events.filter(e=>e[3]==='task_complete').length)
  assert.ok(alerts.every(a=>a==='notify'))
  console.log(JSON.stringify({totals,begin:events[0][0],end:events[events.length-1][0],track,notifications:alerts.length,returnedToOverview:app.page===0}))
  process.exit(0)
}
const states=()=>Array.from(board.cards,c=>c.state)
assert.deepEqual(states(),['offline','offline'])
function event(type, extra={}) {
  now+=2
  raw += JSON.stringify({timestamp:new Date(now*1000).toISOString(),type:'event_msg',payload:{type,...extra}})+'\n'
  timer()
}
event('task_started')
assert.deepEqual(states(),['running','offline'])
event('exec_approval_request')
assert.equal(states()[0],'waiting')
assert.deepEqual(alerts.splice(0),['notify','wake'])
event('item_completed',{item:{type:'CommandExecution'}})
assert.equal(states()[0],'running')
event('task_complete')
assert.equal(states()[0],'idle')
assert.deepEqual(alerts.splice(0),['notify'])
assert.equal(messages.at(-1)[0],'Codex 已完成')
handlers.refresh()
assert.deepEqual(alerts,[])
event('task_started')
event('request_user_input')
assert.equal(board.cards[0].cnLabel,'待回答')
event('turn_aborted')
assert.deepEqual(alerts.splice(0),['notify','wake'])
event('task_started')
event('turn_failed')
assert.equal(states()[0],'error')
assert.deepEqual(alerts.splice(0),['notify','wake'])
now+=901
timer()
assert.equal(states()[0],'idle')
assert.deepEqual(alerts,[])
event('task_started')
hub=core.applyEvent(hub,'antigravity',{hookEventName:'PreInvocation'},now)
now+=46
timer()
assert.deepEqual(states(),['running','running'])
assert.deepEqual(alerts,[])
hub=core.applyEvent(hub,'codex',{session_id:'other',hook_event_name:'PermissionRequest'},now)
timer()
assert.deepEqual(states(),['waiting','running'])
assert.equal(board.cards[0].active,2)
assert.deepEqual(alerts.splice(0),['notify','wake'])
now+=901
timer()
assert.deepEqual(states(),['offline','offline'])
assert.deepEqual(alerts,[])
event('task_complete')
assert.equal(states()[0],'idle')
assert.deepEqual(alerts.splice(0),['notify'])
function makePage(overrides={}) {
  const ctx={Date:Clock,storage:{get(o){o.success(direction)},set(o){direction=o.value}},
    call:(name,args)=>{pending=()=>handlers[name](args)},
    vibrator:{vibrate(){}},setTimeout:(cb,ms)=>{if(ms===1500)finish=cb; return 1},clearTimeout(){},
    device:{getInfo:o=>o.success({screenWidth:192,screenHeight:490})}}
  vm.runInNewContext(page,Object.assign(ctx,overrides))
  const app=Object.assign(ctx.app,ctx.app.private)
  app.onInit()
  app.onShow()
  app.onStore('board',board)
  return app
}
let app=makePage()
assert.equal(app.pageH,541)
function inspectDetail(app,agent) {
  const direction=app.bandAngle
  assert.ok(app.fragments[0].src.endsWith('/'+agent+'-'+direction+'.png'), app.fragments[0].src)
  assert.ok(direction===90 ? app.prevTop<app.nextTop : app.prevTop>app.nextTop)
  for (const piece of detailPieces(app)) {
    assert.ok(piece.x>=0 && piece.y>=0 && piece.x+piece.w<=212 && piece.y+piece.h<=app.bodyHeight)
    const png=fs.readFileSync('agent-board'+piece.src)
    assert.equal(png.readUInt32BE(16), piece.w)
    assert.equal(png.readUInt32BE(20), piece.h)
  }
}
function detailPieces(app) {
  if (!app.showPager) return app.fragments
  assert.ok(app.pagerLeft>=0 && app.pagerLeft+68<=212)
  assert.ok(app.pagerTop>=app.bodyTop && app.pagerTop+app.pagerHeight<=app.bodyTop+app.bodyHeight)
  return app.fragments.concat(app.pagerImages.map(p=>({...p,x:p.x+app.pagerLeft,y:p.y+app.pagerTop-app.bodyTop})))
}
if (process.argv.includes('--preview')) {
  const sample = [
    {agent:'codex',fullName:'Codex',state:'running',project:'self',active:1,dur:'12m',
      quotas:[{name:'5H',used:32},{name:'7D',used:18}]},
    {agent:'antigravity',fullName:'Antigravity',state:'idle',project:'demo-app',doneCount:8}
  ]
  app.onStore('board',{sentAt:now,cards:sample})
  for (const item of sample) {
    app.expandAgent(item.agent)
    const parts=app.fragments.map(f=>({...f,y:f.y+app.bodyTop}))
    for (const k of ['prev','next']) parts.push({src:app[k+'Src'],x:36,y:app[k+'Top'],w:140,h:68})
    fs.writeFileSync('dist/preview/band-layout-'+item.agent+'.json',JSON.stringify(parts))
  }
  process.exit(0)
}
for(const angle of [90,270]) {
  assert.equal(app.bandAngle,angle)
  let exits=0
  app.$app={exit(){exits++}}
  app.openMenu()
  const menu=Array.from(app.bandMenu)
  assert.deepEqual(menu.map(t=>t.key),angle===90?['flip','sync','exit']:['exit','sync','flip'])
  const layout=menu.map((t,i)=>{
    assert.equal(t.src,'/assets/status/'+t.key+'-'+angle+'.png')
    const png=fs.readFileSync('agent-board'+t.src)
    assert.equal(png.readUInt32BE(16),148)
    assert.equal(png.readUInt32BE(20),132)
    return {src:t.src,x:32,y:app.menuTop+i*144,w:148,h:132}
  })
  if(angle===90) fs.writeFileSync('dist/preview/band-layout-menu.json',JSON.stringify(layout))
  assert.equal(exits,0)
  app.selectBandTile(menu[angle===90?2:0].key)
  assert.equal(app.menuOpen,false)
  assert.equal(exits,1)
  app.selectBandTile('exit')
  assert.equal(exits,1)
  const names=Array.from(app.bandTiles,t=>t.key)
  assert.deepEqual(names,angle===90?['codex','antigravity']:['antigravity','codex'])
  if (angle===90) app.openFirstTile()
  else app.openSecondTile()
  inspectDetail(app,'codex')
  app.openMenu()
  assert.ok(!app.detailMenu.some(t=>t.key==='exit'))
  app.selectBandTile('exit')
  assert.equal(exits,1)
  app.closeMenu()
  app.nextAgent()
  inspectDetail(app,'antigravity')
  app.previousAgent()
  inspectDetail(app,'codex')
  app.previousAgent()
  assert.equal(app.page,0)
  app.selectBandTile('antigravity')
  app.nextAgent()
  assert.equal(app.page,0)
  app.selectBandTile('codex')
  for(const cnLabel of ['待批准','待回答','等你处理']) {
    app.onStore('board',{sentAt:now,cards:[{agent:'codex',state:'waiting',cnLabel,active:2,
      project:'很长的项目名称-long-project',tool:'long_tool_name',dur:'1h23',quotas:[{name:'5H',used:100},{name:'7D',used:100}]}]})
    inspectDetail(app,'codex')
    app.onSwipe('right')
    inspectDetail(app,'codex')
    app.onSwipe('left')
  }
  app.onStore('board',board)
  app.openMenu()
  app.doFlip()
  inspectDetail(app,'codex')
  app.doFlip()
  app.collapse()
  for(let minute=0;minute<1440;minute++) {
    app.clock=[Math.floor(minute/60),minute%60].map(v=>String(v).padStart(2,'0')).join(':')
    app.renderDigits()
    const chars=Array.from(app.digits,d=>d.src.split('/').pop().split('-')[0].replace('colon',':'))
    if (angle===270) chars.reverse()
    assert.equal(chars.join(''),app.clock)
  }
  app.doFlip()
  app=makePage()
}
now+=91
app.tick()
assert.ok(app.bandTiles.every(t=>t.src.includes('offline')))
app.expandAgent('antigravity')
assert.ok(app.fragments.some(t=>t.src.includes('/sync-')))
timer()
app.onStore('board',board)
assert.ok(app.bandTiles[0].src.includes('idle'))
for (const angle of [90,270]) {
  app.onConfig({orientation:String(angle)})
  assert.equal(app.bandAngle,angle)
  inspectDetail(app,'antigravity')
  assert.ok(app.bandTiles.find(t=>t.key==='antigravity').src.endsWith('/antigravity-local-'+angle+'.png'))
  assert.ok(app.fragments.some(t=>t.src.endsWith('/local-'+angle+'.png')))
  assert.ok(app.fragments.some(t=>t.src.includes('/local-only-')))
  assert.ok(app.fragments.some(t=>t.src.includes('/cloud-off-')))
  assert.ok(!app.fragments.some(t=>t.src.includes('/sync-')))
  if (app.bandAngle===90) screenshot('agy-local',app)
}
app.onConfig({orientation:'0'})
assert.equal(app.cards[1].cnStatus,'暂无数据')
assert.equal(app.detail.status,'暂无数据')
assert.equal(app.detail.context,'本机暂无新状态')
assert.equal(app.detail.counts,'云端任务未接入')
assert.equal(app.bandLandscape,false)
assert.equal(app.cards[0].accent,'#43ed98')
assert.equal(board.cards[1].cnLabel,'未同步') // UI must not rewrite the host snapshot.
app.onConfig({orientation:'90'})
app.collapse()
screenshot('agy-overview',app)
app.expandAgent('antigravity')
app.onStore('board',{sentAt:now,cards:[board.cards[0]]})
assert.ok(app.fragments.some(t=>t.src.includes('/sync-')))
assert.ok(app.bandTiles.some(t=>t.src.endsWith('/antigravity-offline-90.png')))
console.log('OK: alerts, completion, cancellation, stale data, concurrent sessions, 2880 clock layouts, saved flip, details, heartbeat recovery')

// Two requests may be new even when the top card stays red.
hub={sessions:{}}
function hook(i,type='UserPromptSubmit',request='') {
  const id='test-'+i
  core.applyEvent(hub,'codex',{session_id:id,hook_event_name:type,request_id:request,cwd:'/tmp/project-'+i},now)
}
now+=2
for(let i=1;i<=3;i++) hook(i)
timer()
const testApp=makePage()
testApp.onConfig({orientation:'90'})
const send=()=>testApp.onStore('board',board)
const tick=()=>{timer();send()}
const list=()=>board.cards[0]
assert.equal(list().active,3)
function screenshot(name,app) {
  const parts=[]
  if (!app.page) {
    app.digits.forEach((d,i)=>parts.push({...d,x:app.clockLeft,y:app.clockTop+i*30,w:54,h:30}))
    app.bandTiles.forEach((t,i)=>t.images.forEach(f=>parts.push({...f,x:f.x+app.tilesLeft,y:f.y+app.tilesTop+i*212})))
  } else {
    detailPieces(app).forEach(f=>parts.push({...f,y:f.y+app.bodyTop}))
    for (const k of ['prev','next']) parts.push({src:app[k+'Src'],x:36,y:app[k+'Top'],w:140,h:68})
  }
  for(const p of parts) {
    assert.ok(fs.existsSync('agent-board'+p.src),p.src)
    assert.ok(p.x>=0 && p.y>=0 && p.x+p.w<=212 && p.y+p.h<=541)
  }
  fs.writeFileSync('dist/preview/band-layout-'+name+'.json',JSON.stringify(parts))
}
testApp.clock='16:28'
testApp.renderDigits()
screenshot('multi',testApp)
testApp.expandAgent('codex')
for (const angle of [90,270]) {
  assert.equal(testApp.bandAngle,angle)
  const up=angle===90?'right':'left'
  const down=angle===90?'left':'right'
  testApp.onSwipe(down)
  assert.equal(testApp.selected.codex,list().order[2])
  testApp.onSwipe(up)
  assert.equal(testApp.selected.codex,list().order[0])
  testApp.onSwipe(up)
  testApp.tapBody()
  assert.equal(testApp.page,1)
  assert.equal(testApp.selected.codex,list().order[1])
  if (angle===90) screenshot('session',testApp)
  now++
  testApp.nextAgent()
  assert.equal(testApp.page,2)
  testApp.previousAgent()
  assert.equal(testApp.selected.codex,list().order[1])
  testApp.onSwipe(up)
  assert.equal(testApp.selected.codex,list().order[2])
  now++
  testApp.tapPager()
  assert.equal(testApp.selected.codex,list().order[0])
  testApp.tapPager()
  assert.equal(testApp.selected.codex,list().order[1])
  testApp.onSwipe(down)
  testApp.doFlip()
}
now+=2
testApp.openMenu()
testApp.selectBandTile('more')
assert.equal(testApp.more,true)
assert.equal(testApp.showPager,false)
testApp.openMenu()
testApp.selectBandTile('less')
const pinned=testApp.selected.codex
const stale=board
hook(2,'PermissionRequest','p2')
tick()
assert.equal(list().attention,1)
assert.equal(testApp.selected.codex,pinned)
assert.ok(testApp.fragments.some(f=>f.src.includes('g33-')))
assert.deepEqual(alerts.splice(0),['notify','wake'])
testApp.onStore('board',stale)
assert.equal(testApp.rawCards[0].attention,1)
testApp.tapBody()
screenshot('attention',testApp)
testApp.expandAgent('codex')
assert.equal(testApp.selected.codex,list().order[0])
assert.notEqual(testApp.selected.codex,pinned)
now++
hook(2,'PermissionRequest','p2')
tick()
handlers.refresh()
assert.deepEqual(alerts,[])
now++
hook(3,'PermissionRequest','p3')
tick()
assert.equal(list().attention,2)
assert.deepEqual(alerts.splice(0),['notify','wake'])
now++
hook(1,'PermissionRequest','p1')
hook(2,'PermissionRequest','p2b')
tick()
assert.deepEqual(alerts.splice(0),['notify','wake'])
cfg.alert='off'
cfg.keepAwake=true
now+=65
hook(2,'PermissionRequest','p2c')
tick()
assert.deepEqual(alerts,[])
cfg.keepAwake=false
cfg.alert='wake'
now++
hook(2,'PermissionRequest','p2d')
tick()
assert.deepEqual(alerts.splice(0),['wake'])
cfg.alert='notify'
cfg.quietStart=new Clock().getHours()
cfg.quietEnd=(cfg.quietStart+1)%24
now++
hook(2,'PermissionRequest','p2e')
tick()
assert.deepEqual(alerts,[])
cfg.quietStart=-1
now++
for(let i=1;i<=22;i++) hook(i)
tick()
assert.deepEqual(alerts,[])
assert.equal(list().active,22)
assert.equal(list().tasks.length,5)
testApp.tapBody()
testApp.expandAgent('codex')
for(let i=0;i<21;i++){
  testApp.stepTask(1)
  if(pending){const request=pending;pending=null;request();send()}
  assert.equal(testApp.selected.codex,list().order[i+1])
  assert.ok(!testApp.fragments[1].src.includes('loading'))
  inspectDetail(testApp,'codex')
}
testApp.tapPager()
if(pending){const request=pending;pending=null;request();send()}
assert.equal(testApp.selected.codex,list().order[0])
assert.ok(!testApp.fragments[1].src.includes('loading'))
assert.equal(testApp.page,1)
now+=91
testApp.tick()
assert.equal(testApp.rawCards[0].state,'offline')
assert.equal(testApp.showPager,false)
tick()
assert.equal(testApp.rawCards[0].active,22)
assert.deepEqual(alerts,[])
console.log('OK: independent axes, red priority, stable selection, touch fallback, grouped requests, mute/quiet/wake, 22 tasks across 5 batches, recovery')

// Match the band photo and Mac detail with the same board payload.
for (const angle of [90,270]) {
  const view=makePage()
  view.onConfig({orientation:String(angle)})
  if(view.bandAngle!==angle) view.doFlip()
  const epoch=board.epoch+100
  let rev=0
  const quotas=[{name:'5H',used:95},{name:'7D',used:31}]
  const base={agent:'codex',fullName:'Codex',project:'手环',doneCount:16,quotas}
  const session={no:1,state:'running',project:'手环',title:'Agent 看板',dur:'2m'}
  const running={...base,...session,active:1,order:[1],tasks:[session]}
  const idle={...base,state:'idle',active:0,order:[],tasks:[],ended:[1],doneCount:17}
  const push=card=>view.onStore('board',{epoch,revision:++rev,sentAt:now,cards:[card]})
  const contains=key=>view.fragments.some(f=>f.src.endsWith('/'+key+'-'+angle+'.png'))
  function verifySummary() {
    inspectDetail(view,'codex')
    for (const key of ['active','donecount','quota-red-g57','quota-green-g51','g72','g68'])
      assert.ok(contains(key),key)
  }
  push(running)
  view.expandAgent('codex')
  verifySummary()
  assert.ok(contains('timer'))
  assert.ok(contains('g65')&&contains('g25163'))
  if(angle===90) screenshot('running-full',view)
  view.selectBandTile('more')
  assert.ok(contains('g35'))
  view.selectBandTile('less')
  push(idle)
  assert.ok(contains('finished'))
  finish()
  assert.equal(view.page,0)
  assert.ok(view.bandTiles.find(c=>c.key==='codex').src.includes('idle'))
  view.expandAgent('codex')
  verifySummary()
  assert.ok(contains('idle')&&!contains('timer'))
  if(angle===90) screenshot('idle-full',view)
  const tasks=[1,2,3].map(no=>({...session,no}))
  push({...running,order:[1,2,3],tasks,active:3})
  view.stepTask(1)
  verifySummary()
  assert.ok(contains('g35')&&view.showPager)
  if(angle===90) screenshot('multi-full',view)
  // Match a band on 2/2 with a non-sequential session number.
  const pair=[{...session,project:'手环',title:'',no:1},{...session,project:'理财',title:'',no:3,dur:'1m'}]
  const two={...running,active:2,doneCount:20,order:[1,3],tasks:pair,quotas:[{name:'5H',used:43},{name:'7D',used:78}]}
  push(two)
  now++
  assert.equal(view.selected.codex,1)
  view.tapPager()
  assert.equal(view.selected.codex,3)
  inspectDetail(view,'codex')
  assert.ok(view.pagerImages.at(-1).src.includes('/switch-'))
  if(angle===90) screenshot('two-second',view)
  const up=angle===90?'right':'left'
  view.handleSwipe({direction:up})
  view.handleSwipe({direction:up})
  view.tapPager()
  view.tapBody()
  assert.equal(view.page,1)
  assert.equal(view.selected.codex,1)
  if(angle===90) screenshot('two-first',view)
  now++
  view.handleSwipe({direction:angle===90?'left':'right'})
  assert.equal(view.selected.codex,3)
  push(two)
  assert.equal(view.selected.codex,3)
  now++
  view.tapPager()
  assert.equal(view.selected.codex,1)
  push({...running,quotas:[]})
  assert.ok(contains('donecount')&&!contains('quota-red-g57')&&!view.showPager)
  push({...running,quotas:quotas.map(q=>({...q,used:100}))})
  assert.equal(view.fragments.filter(p=>p.src.includes('quota-red-g37-')).length,2)
}
console.log('OK: band detail with and without quotas, both angles, 100% windows, pagination, completion → green')

// 0.0.3 — simulate elapsed time, not real notifications.
hub={sessions:{}}
cfg.alert='notify'
cfg.keepAwake=false
cfg.quietStart=-1
alerts.length=0
messages.length=0
const id='codex:'+sid
labels[id]={project:'手环',title:'手环 · Agent 看板',repo:'agent-board'}
raw+=JSON.stringify({type:'session_meta',payload:{cwd:'/private/mock/self'}})+'\n'
event('task_started',{turn_id:'A'})
event('exec_approval_request',{request_id:'approve1'})
assert.equal(list().project,'手环')
assert.equal(list().title,'Agent 看板')
assert.deepEqual(messages.pop(),['Codex 待批准','手环 · Agent 看板'])
assert.deepEqual(alerts.splice(0),['notify','wake'])
const preview=makePage()
if (preview.bandAngle!==90) preview.doFlip()
assert.ok(preview.firstImages.some(f=>f.src.includes('count-approve')))
preview.clock='10:24'
preview.renderDigits()
screenshot('approve003',preview)
preview.expandAgent('codex')
inspectDetail(preview,'codex')
preview.selectBandTile('more')
assert.ok(preview.fragments.some(f=>f.src.includes('g65-')))
assert.ok(!preview.fragments.some(f=>f.src.includes('g63-')))
function poll(seconds) {
  while(seconds>0) {
    const step=Math.min(10,seconds)
    now+=step
    seconds-=step
    timer()
  }
}
poll(299)
assert.deepEqual(alerts,[])
handlers.refresh()
poll(1)
assert.deepEqual(alerts.splice(0),['notify','wake'])
assert.deepEqual(messages.pop(),['Codex 仍待批准 · 5分钟','手环 · Agent 看板'])
poll(310)
assert.deepEqual(alerts,[])
cfg.remindMin=1
event('request_user_input',{request_id:'answer1'})
assert.equal(list().cnLabel,'待回答')
assert.deepEqual(alerts.splice(0),['notify','wake'])
poll(35)
event('task_complete')
assert.deepEqual(alerts.splice(0),['notify'])
assert.deepEqual(messages.pop(),['Codex 已完成','手环 · Agent 看板'])
poll(60)
assert.deepEqual(alerts,[])
event('task_started',{turn_id:'B'})
event('turn_failed')
assert.deepEqual(alerts.splice(0),['notify','wake'])
poll(65)
assert.deepEqual(alerts,[])
event('task_started',{turn_id:'C'})
event('request_user_input',{request_id:'answer2'})
alerts.length=0
cfg.quietStart=new Clock().getHours()
cfg.quietEnd=(cfg.quietStart+2)%24
poll(65)
cfg.quietStart=-1
poll(60)
assert.deepEqual(alerts,[])
cfg.remindMin=0
event('request_user_input',{request_id:'answer3'})
assert.deepEqual(alerts.splice(0),['notify','wake'])
poll(310)
assert.deepEqual(alerts,[])
cfg.remindMin=1
cfg.alert='wake'
event('request_user_input',{request_id:'answer4'})
poll(65)
assert.deepEqual(alerts.splice(0),['wake','wake'])
event('request_user_input',{request_id:'answer5'})
now+=100
timer()
poll(70)
assert.deepEqual(alerts.splice(0),['wake'])
cfg.showTitles=false
cfg.projectAliases='self=自定义;web=网站'
handlers.refresh()
assert.equal(list().project,'自定义')
assert.equal(list().title,'')
assert.ok(!JSON.stringify(board).includes('Agent 看板'))
cfg.projectAliases=''
cfg.showTitles=true
labels[id]={repo:'fallback',title:'/private/mock/private-task'}
handlers.refresh()
assert.equal(list().project,'fallback')
assert.equal(list().title,'')
delete labels[id]
handlers.refresh()
assert.equal(list().project,'self')
assert.ok(!JSON.stringify(board).includes('/private/mock'))
console.log('OK: label priority, privacy, explicit reasons, cancellation, one reminder, quiet hours and no backlog')

// A notification is per turn, not per change in the total number of sessions.
cfg.alert='notify'
cfg.quietStart=-1
alerts.length=0
event('turn_aborted')
function ag(conversationId,hookEventName,terminationReason='') {
  core.applyEvent(hub,'antigravity',{conversationId,hookEventName,terminationReason,cwd:'/mock/board'},now)
}
ag('one','PreInvocation')
ag('two','PreInvocation')
timer()
now+=2
ag('one','Stop')
timer()
assert.equal(states()[1],'running')
assert.deepEqual(messages.pop(),['Antigravity 已完成','board'])
assert.deepEqual(alerts.splice(0),['notify'])
assert.equal(diagnostics.lastNotification.submitted,true)
assert.equal(diagnostics.lastNotification.kind,'done')
handlers.refresh()
now+=2
ag('one','Stop')
ag('two','Stop','USER_CANCELED')
timer()
assert.deepEqual(alerts,[])
now+=2
ag('one','PreInvocation')
ag('two','PreInvocation')
ag('one','Stop')
ag('two','Stop')
timer()
assert.deepEqual(alerts.splice(0),['notify'])
assert.equal(messages.pop()[0],'2 项已完成')
now+=2
ag('one','PreInvocation')
ag('one','Stop')
hook(8,'PermissionRequest','mixed')
timer()
assert.deepEqual(alerts.splice(0),['notify','wake'])
assert.match(messages.pop()[0],/待批准.*1 项完成/)
hub={sessions:{}}
event('task_started',{turn_id:'D'})
now++
core.applyEvent(hub,'codex',{session_id:sid,hook_event_name:'UserPromptSubmit'},now)
now++
core.applyEvent(hub,'codex',{session_id:sid,hook_event_name:'Stop'},now)
timer()
event('task_complete',{turn_id:'D'})
handlers.refresh()
assert.deepEqual(alerts.splice(0),['notify'])
for (const mode of ['off','wake','disabled','quiet']) {
  cfg.alert=mode==='wake'||mode==='off'?mode:'notify'
  cfg.notifyDone=mode!=='disabled'
  event('task_started',{turn_id:mode})
  if (mode==='quiet') {
    cfg.quietStart=new Clock(now*1000+2000).getHours()
    cfg.quietEnd=(cfg.quietStart+1)%24
  }
  event('task_complete',{turn_id:mode})
  cfg.alert='notify'
  cfg.notifyDone=true
  cfg.quietStart=-1
  handlers.refresh()
  assert.deepEqual(alerts.splice(0),mode==='wake'?['wake']:[])
}
now+=100
ag('paused','Stop')
timer()
handlers.refresh()
assert.deepEqual(alerts,[])
event('task_started',{turn_id:'E'})
event('task_complete',{turn_id:'E'})
event('task_complete',{turn_id:'E'})
assert.deepEqual(alerts.splice(0),['notify'])
loadHost()
handlers.refresh()
assert.deepEqual(alerts,[])
console.log('OK: completion alerts, muted modes, merged events, duplicate sources, pause, restart')

band.foreground=true
const pulses=[]
const acknowledgements=[]
let dismiss
const target=makePage({
  call(name,arg){assert.equal(name,'doneAck');acknowledgements.push(arg);handlers[name](arg)},
  vibrator:{vibrate:opts=>pulses.push(opts.mode)},
  setTimeout(cb,ms){if(ms===3000)dismiss=cb;return 1}
})
const desktop=makePage({device:{getInfo:o=>o.success({product:'wristkit preview',screenWidth:192,screenHeight:490})}})
for(const angle of [90,270]) {
  target.onConfig({orientation:String(angle)})
  if(target.bandAngle!==angle) target.doFlip()
  pulses.length=0
  event('task_started',{turn_id:'live'+angle})
  target.onStore('board',board)
  event('task_complete',{turn_id:'live'+angle})
  assert.equal(board.notice.agent,'codex')
  desktop.onStore('board',board)
  assert.equal(desktop.noticeText,'')
  assert.equal(makePage().noticeText,'') // Freshly opened app receiving a cached board.
  target.onStore('board',board)
  target.onStore('board',board)
  assert.equal(target.noticeText,'Codex 已完成')
  assert.equal(target.noticeSrc,'/assets/detail/notice-codex-'+angle+'.png')
  assert.deepEqual(pulses,['long'])
  assert.deepEqual(acknowledgements.splice(0),[board.notice.id])
  assert.equal(diagnostics.lastNotification.route,'board')
  if(angle===90) fs.writeFileSync('dist/preview/band-layout-notice.json',JSON.stringify([
    {src:target.noticeSrc,x:32,y:80,w:148,h:380}
  ]))
  dismiss()
  assert.equal(target.noticeText,'')
  callbacks.shift()()
  assert.deepEqual(alerts,[])
}
for(const key of ['codex','antigravity','batch']) for(const angle of [90,270]) {
  const png=fs.readFileSync('agent-board/assets/detail/notice-'+key+'-'+angle+'.png')
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[148,380])
}
event('task_started',{turn_id:'fallback'})
event('task_complete',{turn_id:'fallback'})
assert.equal(alerts.length,0)
now+=5
target.onStore('board',board)
assert.equal(target.noticeText,'')
callbacks.shift()()
assert.deepEqual(alerts.splice(0),['notify'])
assert.equal(diagnostics.lastNotification.route,'systemFallback')
event('task_started',{turn_id:'hidden'})
event('task_complete',{turn_id:'hidden'})
target.onHide()
target.onStore('board',board)
assert.equal(target.noticeText,'')
cfg.notifyDone=false
callbacks.shift()()
assert.deepEqual(alerts,[])
assert.equal(callbacks.length,0)
console.log('OK: foreground haptics, real-device ACK, no preview or cache replay, legacy fallback and mute')

// A healthy bridge can outlive yesterday's last local AGY event.
hub={sessions:{}}
const localAgy=(hookEventName,at)=>core.applyEvent(hub,'antigravity',{hookEventName,sessionId:'local'},at)
localAgy('PreInvocation',now-86430)
localAgy('Stop',now-86401)
timer()
const agyView=makePage()
agyView.onConfig({orientation:'90'})
agyView.expandAgent('antigravity')
assert.equal(board.cards[1].state,'offline')
assert.ok(agyView.fragments.some(t=>t.src.includes('/cloud-off-')))
for (const [name,state] of [['PreInvocation','running'],['Stop','idle']]) {
  now+=3
  localAgy(name,now)
  timer()
  agyView.onStore('board',board)
  assert.equal(board.cards[1].state,state)
  assert.ok(agyView.bandTiles.some(t=>t.src.endsWith('/antigravity-'+state+'-90.png')))
  assert.ok(!agyView.fragments.some(t=>t.src.includes('/cloud-off-')))
}
assert.deepEqual(alerts,[])
console.log('OK: expired AGY history, fresh local activity and completion')

// v0.0.4: one local task, two remote tasks, two quota groups, one AGY card.
cfg.notifyDone=true
band.foreground=false
hub={sessions:{}}
now+=2
const usage={status:'SUCCESS',command:{name:'usage',data:{groups:[
  {name:'Gemini Models',description:'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',buckets:[
    {window:'weekly',remaining_fraction:.85,reset_time:new Date((now+200000)*1000).toISOString()},
    {window:'5h',remaining_fraction:.71,reset_time:new Date((now+3600)*1000).toISOString()}]},
  {name:'Claude and GPT models',models:['Claude Sonnet 5.5'],buckets:[
    {window:'weekly',remaining_fraction:0,reset_time:new Date((now+80000)*1000).toISOString()},
    {window:'5h',remaining_fraction:1}]}
]}}}
usageSample=normalizeUsage(usage,now)
const agy=()=>board.cards[1]
const local=(hookEventName='PreInvocation',opts={})=>core.applyEvent(hub,'antigravity',
  {conversationId:'local-123',hookEventName,projectName:'手环',modelName:'gemini-4-neon-medium',...opts},now)
local()
const a={id:'cloud-job-1',project:'测试',model:'Claude Sonnet 5.5',state:'running'}
const b={id:'cloud-job-2',project:'开发',model:'Gemini 4 Carbon',state:'running'}
function cloudTick(...tasks) {
  cloudSample=reduceCloud(cloudSample,{tasks,at:now},now)
  timer()
}
cloudTick(a,b,{...a})
assert.equal(agy().active,3)
assert.equal(agy().tasks.filter(t=>t.source==='cloud').length,2)
assert.deepEqual(Array.from(agy().tasks,t=>t.group).sort(),[0,0,1])
assert.equal(agy().groups[1].windows[1].value,0)
assert.ok(!JSON.stringify(board).includes(a.id))
assert.ok(!JSON.stringify(board).includes('Sonnet'))
assert.deepEqual(alerts,[])
for (const angle of [90,270]) {
  const watch=makePage()
  watch.onConfig({orientation:String(angle),showSeconds:true})
  if(watch.bandAngle!==angle) watch.doFlip()
  assert.equal(watch.digits.length,8)
  assert.equal(watch.clockHeight,240)
  if (now%10===9) {now++;watch.tick()}
  const initial=watch.digits.map(v=>v.src)
  const rev=board.revision
  now++
  watch.tick()
  assert.equal(initial.filter((v,i)=>v!==watch.digits[i].src).length,1)
  assert.equal(board.revision,rev)
  assert.equal(watch.clock.length,8)
  const stamp=watch.digits.map(d=>d.src.split('/').pop().split('-')[0].replace('colon',':'))
  assert.equal((angle===90?stamp:stamp.reverse()).join(''),watch.clock)
  if(angle===90) screenshot('seconds',watch)
  watch.expandAgent('antigravity')
  assert.equal(watch.digits.length,5)
  const seen=new Set()
  for(let i=0;i<3;i++){
    const task=watch.currentTask(agy())
    inspectDetail(watch,'agy-'+task.source)
    seen.add(task.no)
    const has=k=>watch.fragments.some(f=>f.src.includes('/'+k+'-'))
    assert.ok(has(task.group===0?'gemini':'claude-gpt')&&has('remaining')&&has('week'))
    assert.ok(!has('g8230'))
    if(angle===90) screenshot(task.source==='cloud'&&task.group===1?'cloud':'agy-'+task.source+'-active',watch)
    watch.tapPager()
  }
  assert.equal(seen.size,3)
  const selected=watch.selected.antigravity
  watch.selectBandTile('more')
  assert.equal(watch.moreTotal,3)
  for(let i=0;i<3;i++){
    inspectDetail(watch,'agy-'+watch.currentTask(agy()).source)
    if(i<2) assert.ok(watch.fragments.some(f=>f.src.includes('/resets-')))
    if(i===0&&angle===90) screenshot('resets',watch)
    watch.tapPager()
    assert.equal(watch.selected.antigravity,selected)
  }
  watch.selectBandTile('less')
  watch.tapBody()
  assert.equal(watch.digits.length,8)
  watch.openMenu()
  assert.equal(watch.digits.length,5)
  watch.closeMenu()
  assert.equal(watch.digits.length,8)
  watch.onConfig({orientation:String(angle),showSeconds:false})
  assert.equal(watch.digits.length,5)
}
now+=2
local('Stop',{fullyIdle:false,terminationReason:'NO_TOOL_CALL'})
cloudTick({...a,state:'waiting',reason:'approval'},b)
assert.equal(agy().active,3)
assert.equal(agy().cnLabel,'待批准')
assert.deepEqual(alerts.splice(0),['notify','wake'])
now+=2
cloudTick({...a,state:'waiting',reason:'approval'},b)
assert.deepEqual(alerts,[])
now+=2
cloudTick({...a,state:'running'},b)
now+=2
cloudTick({...a,state:'done'},{...b,state:'idle'})
assert.deepEqual(alerts.splice(0),['notify'])
assert.equal(agy().active,1)
assert.equal(agy().doneCount,1)
now+=2
cloudTick({...a,state:'done'},{...b,state:'idle'})
assert.deepEqual(alerts,[])
now+=91
local('PreInvocation',{modelName:'Claude Sonnet 5.5'})
timer()
assert.equal(agy().active,1)
assert.equal(agy().partial,true)
assert.equal(agy().tasks[0].group,1)
assert.equal(agy().cloud,'stale')
now+=2
cloudTick({...a,state:'done'},b)
assert.deepEqual(alerts,[])
now+=2
cloudTick({...b,state:'error'})
assert.equal(agy().state,'error')
assert.deepEqual(alerts.splice(0),['notify','wake'])
now+=2
local('Stop',{fullyIdle:true,terminationReason:'NO_TOOL_CALL'})
cloudTick({...b,state:'idle'})
assert.deepEqual(alerts.splice(0),['notify'])
now++
local('Stop',{fullyIdle:true,terminationReason:'NO_TOOL_CALL'})
timer()
assert.deepEqual(alerts,[])
now+=610
timer()
assert.ok(!agy().groups)
assert.equal(agy().state,'offline')
assert.deepEqual(alerts,[])
console.log('OK: local + two remote tasks, source labels, dedup, background work, group switch, stale/reconnect, quota pages and seconds')

cfg.desktopMinutes=1
cfg.keepAwakeSec=10
band.foreground=true
local()
timer()
assert.deepEqual(alerts,[])
handlers.visibility(true)
timer()
assert.deepEqual(alerts.splice(0),['wake'])
now+=9
timer()
assert.deepEqual(alerts,[])
now++
timer()
assert.deepEqual(alerts.splice(0),['wake'])
now+=50
handlers.visibility(true)
timer()
assert.deepEqual(alerts,[])
handlers.visibility(false)
now+=12
timer()
assert.deepEqual(alerts,[])
cfg.quietStart=new Clock().getHours()
cfg.quietEnd=(cfg.quietStart+1)%24
handlers.visibility(true)
timer()
assert.deepEqual(alerts,[])
cfg.quietStart=-1
band.foreground=false
timer()
assert.deepEqual(alerts,[])
console.log('OK: bounded desktop wake, exit, quiet hours and foreground gate')
