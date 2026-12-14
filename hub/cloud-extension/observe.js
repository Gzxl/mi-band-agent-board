(() => {
  if (globalThis.boardWatch) {
    globalThis.boardWatch()
    globalThis.boardWatch=null
    chrome.runtime.sendMessage({stop:true}).catch(()=>{})
    return
  }
  let last=0
  const report=()=>{
    const now=Date.now()
    if (now-last<1500) return
    last=now
    chrome.runtime.sendMessage(globalThis.boardRows(document,Math.floor(now/1000))).catch(()=>{})
  }
  const observer=new MutationObserver(report)
  observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,
    attributeFilter:['data-status','aria-label','title','data-state']})
  const timer=setInterval(report,8000)
  globalThis.boardWatch=()=>{observer.disconnect();clearInterval(timer)}
  report()
})()
