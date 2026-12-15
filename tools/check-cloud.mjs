import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import {normalizeUsage} from '../hub/agy-usage.mjs'
import {checkSource} from '../hub/check-cloud.mjs'
import {reduceCloud} from '../hub/cloud-feed.mjs'
import {mergeCloud,matchGroup,agyQuotas} from '../agent-board/core.js'

const now=Math.floor(Date.now()/1000)
const raw={command:{name:'usage',data:{groups:[
  {name:'Group A',models:['model-a','model-b'],buckets:[{window:'weekly',remaining_count:0}]},
  {name:'Group B',models:['model-c'],buckets:[
    {window:'weekly',remaining_fraction:.15,reset_time:new Date((now+25)*1000).toISOString()},
    {window:'5h',remaining_fraction:0},{window:'5h',remaining_fraction:2},{window:'unknown'}]},
  {name:'old',buckets:[{window:'weekly',remaining_count:9,reset_time:new Date((now-10)*1000).toISOString()}]}
]}},status:'SUCCESS',response:'DO_NOT_SAVE'}
const sample=normalizeUsage(raw,now)
assert.ok(!JSON.stringify(sample).includes('DO_NOT_SAVE'))
assert.throws(()=>normalizeUsage({...raw,status:'ERROR'},now))
const g=agyQuotas(sample,now)
assert.equal(g.length,2)
assert.equal(g[0].windows[0].value,0)
assert.equal(g[0].windows[0].unit,'')
assert.equal(g[1].windows[0].unit,'%')
assert.equal(g[1].windows[0].value,0)
assert.equal(g[1].windows.length,2)
assert.equal(agyQuotas(sample,now+25)[1].windows.length,1)
assert.deepEqual(agyQuotas(sample,now+600),[])
assert.equal(matchGroup(g,'model-b'),0)
assert.equal(matchGroup(g,'model-c'),1)
assert.equal(matchGroup(g,'model-new'),-1)
assert.equal(matchGroup(g.concat(g),'model-a'),-1)
const observed=new Map()
const start={id:'remote-001',state:'running',project:'sample',prompt:'DO_NOT_SAVE'}
const batch=(at,...tasks)=>({at,tasks})
let feed=reduceCloud(null,batch(now,start,start),now)
assert.equal(feed.tasks.length,1)
assert.equal(checkSource(null,now,observed).health,'off')
assert.equal(checkSource(feed,now,observed).counts.running,1)
const finished=reduceCloud(feed,batch(now+2,{...start,state:'done'}),now+2)
assert.equal(checkSource(finished,now+2,observed).transitions,1)
assert.equal(checkSource(finished,now+2,observed).transitions,0)
checkSource(feed,now,observed)
assert.equal(checkSource(feed,now+95,observed).health,'stale')
assert.equal(observed.size,0)
assert.equal(feed.tasks[0].silent,true)
assert.ok(!JSON.stringify(feed).includes(start.id))
assert.ok(!JSON.stringify(feed).includes(start.prompt))
assert.throws(()=>reduceCloud(feed,batch(now-91,start),now))
feed=reduceCloud(feed,batch(now+3,{...start,state:'waiting',reason:'answer'}),now+3)
feed=reduceCloud(feed,batch(now+1,start),now+4)
assert.equal(feed.tasks[0].state,'waiting')
const sessions={}
assert.equal(mergeCloud(sessions,feed,now+5),'live')
assert.equal(Object.values(sessions)[0].waitingFor,'待回答')
assert.equal(mergeCloud({},feed,now+94),'stale')
feed=reduceCloud(feed,batch(now+101,{...start,state:'done'}),now+101)
assert.equal(feed.tasks[0].silent,true)
assert.equal(feed.tasks[0].completed,0)
assert.equal(mergeCloud({},reduceCloud(feed,batch(now+110,{...start,state:'unknown'}),now+110),now+110),'partial')
console.log('OK: isolated quota groups, count vs percent, unknown models, expiry, conflict and resume')

const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'board-cloud-'))
try {
  const id='abcdefghijklmnopabcdefghijklmnop'
  const env={...process.env,HOME:tmp,AGENT_HUB_DIR:path.join(tmp,'input')}
  const native=(...args)=>execFileSync(process.execPath,['hub/cloud-native.mjs',...args],{env})
  native('--install',id)
  const manifest=JSON.parse(fs.readFileSync(path.join(tmp,'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.agentboard.cloud.json')))
  assert.deepEqual(manifest.allowed_origins,['chrome-extension://'+id+'/'])
  const send=(msg,origin=manifest.allowed_origins[0])=>{
    const bytes=Buffer.from(JSON.stringify(msg))
    const header=Buffer.alloc(4)
    header.writeUInt32LE(bytes.length)
    const answer=execFileSync(manifest.path,[origin],{input:Buffer.concat([header,bytes]),env})
    assert.equal(answer.readUInt32LE(),answer.length-4)
    return JSON.parse(answer.subarray(4)).ok
  }
  assert.equal(send(batch(now,start),'chrome-extension://'+'a'.repeat(32)+'/'),false)
  assert.equal(send(batch(now,start)),true)
  const read=()=>JSON.parse(fs.readFileSync(path.join(env.AGENT_HUB_DIR,'agy-cloud.json')))
  assert.equal(read().tasks.length,1)
  if (process.argv.includes('--browser')) {
    const bin=process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const file=path.join(tmp,'index.html')
    const source=f=>fs.readFileSync('hub/cloud-extension/'+f+'.js','utf8')
    fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><nav data-project-name="Board">'+
      '<a href="/conversation/test-123"><i data-status="running"></i>DO_NOT_SAVE</a>'+
      '<a href="/chat/test-456"><span role="status">等待批准</span></a>'+
      '<span data-conversation-id="test-789" data-status="completed">DO_NOT_SAVE</span>'+
      '<a href="/chat/test-999">Done</a></nav><article><p data-conversation-id="fake-000" data-status="failed">hidden</p></article>'+
      '<script>const chromeMock={runtime:{sendMessage: async msg=>{window.result=msg}}};'+
      source('rows')+';((chrome)=>{'+source('observe')+'})(chromeMock);boardWatch();'+
      'document.body.textContent=JSON.stringify(window.result)</script>')
    const html=execFileSync(bin,['--headless','--no-first-run','--disable-background-networking','--disable-extensions',
      '--user-data-dir='+path.join(tmp,'profile'),'--dump-dom',pathToFileURL(file).href],
      {encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:25000})
    const message=JSON.parse(html.match(/<body>(.*)<\/body>/s)[1])
    assert.equal(message.tasks.length,3)
    assert.equal(message.partial,true)
    assert.ok(!JSON.stringify(message).includes('DO_NOT_SAVE'))
    let listener
    const chrome={action:{onClicked:{addListener(){}},setBadgeText:async()=>{}},runtime:{
      onMessage:{addListener(fn){listener=fn}},sendNativeMessage:async (host,msg)=>{
        assert.equal(host,manifest.name)
        return {ok:send(msg)}
      }}}
    vm.runInNewContext(source('worker'),{chrome,URL})
    assert.equal(listener(message,{origin:'https://example.com',tab:{id:2},frameId:0}),undefined)
    const ok=await new Promise(resolve=>listener(message,{origin:'https://antigravity.google.com',tab:{id:2},frameId:0},resolve))
    assert.equal(ok,true)
    const rows={}
    assert.equal(mergeCloud(rows,read(),message.at),'partial')
    assert.ok(Object.values(rows).find(t=>t.waitingFor==='待批准'))
    assert.equal(Object.values(rows).filter(t=>t.project==='Board').length,3)
    console.log('OK: Chrome fixture DOM → extension observer → simulated Chrome transport → real native host → board')
  }
  native('--uninstall')
  assert.ok(!fs.existsSync(manifest.path))
  console.log('OK: isolated native host, restricted extension origin, metadata import and uninstall')
} finally {
  fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:250})
}
