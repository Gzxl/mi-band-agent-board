// Runs only in the user-selected Antigravity tab. No cookies, storage,
// requests, transcript, links or titles are passed to the native host.
globalThis.boardRows=function boardRows(doc,at) {
  const tasks=new Map()
  let partial=false
  const labels=[
    [/^(running|working|thinking|in progress|executing|运行中|进行中|思考中|执行中)$/i,'running'],
    [/^(awaiting approval|approval required|needs approval|待批准|等待批准|等待审批)$/i,'waiting','approval'],
    [/^(needs input|waiting for (user )?input|awaiting response|待回答|等待回复|等待输入)$/i,'waiting','answer'],
    [/^(failed|error|失败|出错|异常)$/i,'error'],
    [/^(completed|done|succeeded|已完成|完成|成功)$/i,'done'],
    [/^(cancelled|canceled|stopped|已取消|已停止)$/i,'idle']
  ]
  const candidates=doc.querySelectorAll('nav a[href],aside a[href],[role="navigation"] a[href],[data-conversation-id],[data-remote-conversation-id],[data-task-id]')
  for (const link of candidates) {
    if (!link.getClientRects().length || link.closest('article,[role="log"],[data-message-id],[data-local-conversation-id],[data-source="local"]')) continue
    const path=link.pathname || ''
    const match=path.match(/\/(?:conversations?|chats?|agents?|tasks?|c)\/([a-z0-9_-]{6,128})\/?$/i)
    const id=link.dataset.remoteConversationId || link.dataset.conversationId || link.dataset.taskId || match?.[1]
    if (!id || !/^[a-z0-9_-]{6,128}$/i.test(id)) continue
    const row=link.closest('[role="listitem"],li,[data-conversation-id],[data-remote-conversation-id],[data-task-id]') || link
    const states=[]
    for (const node of [row, ...row.querySelectorAll('[data-status],[data-state],[role="status"],[aria-label],svg title,[title]')]) {
      const values=[node.dataset.status,node.dataset.state,node.getAttribute('aria-label'),node.getAttribute('title')]
      if (node.matches('[role="status"],svg title')) values.push(node.textContent)
      for (const v of values) {
        if (!v || v.length>64) continue
        const key=v.trim().replace(/^(status|状态)\s*[:：]\s*/i,'').replace(/[_-]/g,' ')
        const status=labels.find(([re])=>re.test(key))
        if (status) states.push(status)
      }
    }
    if (!states.length || states.some(x=>x!==states[0])) {partial=true;continue}
    const [,state,reason]=states[0]
    const project=row.dataset.projectName || row.closest('[data-project-name]')?.dataset.projectName
    const model=row.dataset.modelName
    const time=Date.parse(row.dataset.updatedAt || '')
    tasks.set(id,{id,state,reason,project,model,updatedAt:Number.isFinite(time)?Math.floor(time/1000):undefined})
  }
  return {at,partial:partial || tasks.size>100,tasks:[...tasks.values()].slice(0,100)}
}
