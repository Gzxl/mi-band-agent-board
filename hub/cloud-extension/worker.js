const origin='https://antigravity.google.com'
function badge(tabId,text) {
  chrome.action.setBadgeText({tabId,text}).catch(()=>{})
}
chrome.action.onClicked.addListener(async tab=>{
  if (!tab.url || new URL(tab.url).origin!==origin) return badge(tab.id,'AGY?')
  try {
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['rows.js','observe.js']})
  } catch {badge(tab.id,'ERR')}
})
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if (sender.origin!==origin || !sender.tab || sender.frameId!==0) return
  const id=sender.tab.id
  if (msg.stop) {badge(id,'');return}
  if (!msg.tasks?.length) {badge(id,'?');return}
  chrome.runtime.sendNativeMessage('com.agentboard.cloud',msg).then(result=>{
    badge(id,result?.ok ? String(msg.tasks.length) : 'ERR')
    reply(!!result?.ok)
  }).catch(()=>{badge(id,'ERR'); reply(false)})
  return true
})
