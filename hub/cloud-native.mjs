import fs from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {saveCloud} from './cloud-feed.mjs'

const host='com.agentboard.cloud'
const file=fileURLToPath(import.meta.url)
const dir=join(homedir(),'Library/Application Support/Google/Chrome/NativeMessagingHosts')
const manifest=join(dir,host+'.json')
const runner=join(dir,host+'.command')
const [mode,id]=process.argv.slice(2)
if (mode==='--install' && /^[a-p]{32}$/.test(id || '')) {
  const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  fs.writeFileSync(runner,'#!/bin/sh\nexec '+quote(process.execPath)+' '+quote(file)+' "$@"\n',{mode:0o700})
  fs.writeFileSync(manifest,JSON.stringify({name:host,description:'Agent Board Cloud',path:runner,
    type:'stdio',allowed_origins:['chrome-extension://'+id+'/']}),{mode:0o600})
  console.log('Installed native host for',id)
} else if (mode==='--uninstall') {
  for(const path of [manifest,runner]) fs.rmSync(path,{force:true})
} else if (/^chrome-extension:\/\/[a-p]{32}\/$/.test(mode || '')) {
  let ok=false
  try {
    const config=JSON.parse(fs.readFileSync(manifest,'utf8'))
    if (!config.allowed_origins.includes(mode)) throw Error()
    function read(length) {
      const buffer=Buffer.alloc(length)
      let offset=0
      while (offset<length) {
        const n=fs.readSync(0,buffer,offset,length-offset)
        if (!n) throw Error()
        offset+=n
      }
      return buffer
    }
    const size=read(4).readUInt32LE()
    if (!size || size>262144) throw Error()
    saveCloud(JSON.parse(read(size).toString('utf8')))
    ok=true
  } catch {}
  const body=Buffer.from(JSON.stringify({ok}))
  const header=Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  process.stdout.write(Buffer.concat([header,body]))
} else {
  console.error('node hub/cloud-native.mjs --install <Chrome extension ID> | --uninstall')
  process.exitCode=1
}
