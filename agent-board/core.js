// Agent 状态核心：把各家 hook 事件归一成会话状态，再按时间推导出每个 agent 的展示状态。
// 看板的纯函数。外部 hub 可能仍使用旧版，读取时兼容其原始会话记录。
//
// 会话状态：idle 空闲 / running 运行 / waiting 等你 / done 刚完成 / error 出错或卡住
// 只记录元信息（agent、会话 id、项目名、会话名、事件名、工具名、时间），不记录代码和对话内容。

export const AGENTS = ['codex', 'antigravity']

export const DEFAULTS = {
  doneHoldSec: 600, // 「刚完成」保留多久再转空闲
  staleSec: 900, // 没有新证据时标记未同步，不能据此认定发生异常
  sessionTtlSec: 86400, // 多久没动静的会话直接丢弃
}

// 静默过期与已结束的会话按最新证据排序，避免旧会话盖住新的空闲状态。
const PRIORITY = { waiting: 3, error: 2, running: 1, offline: 0, done: 0, idle: 0 }

function basename(p) {
  if (!p || typeof p !== 'string') return ''
  const parts = p.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || ''
}

// Only explicitly named metadata is eligible. Never infer names from prompts.
export function safeLabel(value, max = 48) {
  if (typeof value !== 'string') return ''
  const clean = value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
  if (/[/\\@]|(?:sk-|ghp_|github_pat_|Bearer\s+)\S{8,}|[0-9a-f]{24,}/i.test(clean)) return ''
  return Array.from(clean).slice(0, max).join('')
}

// 从各家 payload 里取出统一字段
export function normalize(agent, payload) {
  const p = payload || {}
  if (agent === 'codex') {
    return {
      event: p.hook_event_name || p.hookEventName || '',
      sid: p.session_id || p.sessionId || 'default',
      project: basename(p.cwd),
      tool: p.tool_name || (p.tool_input && p.tool_input.name) || '',
      reason: p.terminationReason || p.termination_reason || '',
      requestId: p.request_id || p.tool_use_id || '',
      error: !!p.error,
    }
  }
  // antigravity
  const ws = Array.isArray(p.workspacePaths) && p.workspacePaths.length ? p.workspacePaths[0] : p.cwd
  return {
    event: p.hookEventName || p.hook_event_name || '',
    sid: p.conversationId || 'default',
    model: safeLabel(p.modelName, 64),
    fullyIdle: typeof p.fullyIdle === 'boolean' ? p.fullyIdle : undefined,
    project: basename(ws),
    tool: (p.toolCall && p.toolCall.name) || '',
    reason: p.terminationReason || '',
    requestId: p.requestId || p.request_id || p.toolUseId || '',
    error: p.error || '',
  }
}

function startRunning(s, now) {
  if (s.state !== 'running' && s.state !== 'waiting') s.turnStart = now
  s.waitingFor = ''
  s.requestId = ''
  delete s.errorKind
  delete s.fullyIdle
  s.state = 'running'
  s.since = s.turnStart || now
}

// 事件 → 会话状态迁移。返回新的 state 对象（会原地修改传入的 state）。
export function applyEvent(state, agent, payload, now) {
  state = state && typeof state === 'object' ? state : {}
  state.version = 1
  state.sessions = state.sessions || {}
  const n = normalize(agent, payload)
  if (!n.event) return state
  const key = `${agent}:${n.sid}`
  const s = state.sessions[key] || { agent, sid: n.sid, state: 'idle', since: now, turnStart: 0 }
  if (n.project) s.project = n.project
  if (n.model) s.model = n.model
  if (agent === 'antigravity' && n.event === 'Stop') {
    s.fullyIdle = n.fullyIdle
    if (s.lastEvent === 'Stop' && s.state === 'done' && !n.error && !['USER_CANCELED','ERROR'].includes(n.reason)) return state
  }
  const label = safeLabel(payload.projectName || payload.project_name, 32)
  const title = safeLabel(payload.thread_name || payload.session_title || payload.conversationTitle || payload.sessionTitle)
  if (label) s.projectName = label
  if (title) s.title = title
  s.lastEvent = n.event
  s.lastTs = now

  switch (n.event) {
    case 'SessionStart':
      if (!state.sessions[key]) {
        s.state = 'idle'
        s.since = now
      }
      break
    case 'UserPromptSubmit': // codex
    case 'PreInvocation': // antigravity
    case 'PostInvocation':
    case 'PreToolUse':
    case 'PostToolUse':
      startRunning(s, now)
      s.tool = n.event === 'PostToolUse' ? '' : n.tool || s.tool || ''
      break
    case 'RequestUserInput':
    case 'PermissionRequest': {
      const waitingFor = n.event === 'RequestUserInput' ? '待回答' : '待批准'
      if (s.state !== 'running' && s.state !== 'waiting') s.turnStart = now
      if (s.state !== 'waiting' || s.waitingFor !== waitingFor || s.requestId !== n.requestId) s.since = now
      s.requestId = n.requestId
      s.waitingFor = waitingFor
      s.state = 'waiting'
      s.tool = n.tool || ''
      break
    }
    case 'Stop':
      s.waitingFor = ''
      s.requestId = ''
      s.tool = ''
      if (n.reason === 'ERROR' || n.error) {
        s.state = 'error'
        s.errorKind = 'error'
      } else if (n.reason === 'USER_CANCELED') {
        s.state = 'idle'
      } else if (agent === 'antigravity' && n.fullyIdle === false) {
        startRunning(s, now)
        s.fullyIdle = false
        break
      } else if (agent === 'antigravity' && n.reason && n.reason !== 'NO_TOOL_CALL') {
        s.state = 'offline'
      } else {
        delete s.errorKind
        s.state = 'done'
        s.doneCount = (s.doneCount || 0) + 1
      }
      s.since = now
      break
    default:
      // 未知事件只刷新时间，不改状态
      break
  }
  state.sessions[key] = s
  state.updatedAt = now
  return state
}

// 推导单个会话此刻的展示状态（考虑时间）
export function effective(s, now, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {})
  const quiet = now - (s.lastTs || 0)
  if (quiet > o.staleSec && (s.state === 'running' || s.state === 'waiting'))
    return { state: 'offline', since: s.lastTs }
  if (s.state === 'error' && quiet > o.staleSec) return { state: 'idle', since: s.lastTs }
  if (s.state === 'done' && now - s.since > o.doneHoldSec) return { state: 'idle', since: s.since }
  return { state: s.state, since: s.since }
}

// 汇总：每个 agent 一行，取它所有会话里最需要关注的那个
export function summarize(state, now, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {})
  const sessions = (state && state.sessions) || {}
  const rows = {}
  for (const agent of AGENTS) rows[agent] = { agent, state: 'offline', since: 0, project: '', active: 0 }
  for (const s of Object.values(sessions)) {
    if (!s || !AGENTS.includes(s.agent) || !Object.prototype.hasOwnProperty.call(PRIORITY, s.state)) continue
    if (now - (s.lastTs || 0) > o.sessionTtlSec) continue
    const e = effective(s, now, o)
    const row = rows[s.agent]
    if (e.state === 'running' || e.state === 'waiting') row.active++
    const better =
      PRIORITY[e.state] > PRIORITY[row.state] ||
      (PRIORITY[e.state] === PRIORITY[row.state] && (s.lastTs || 0) > (row._ts || 0))
    if (better) {
      Object.assign(row, {
        state: e.state,
        since: e.since || 0,
        project: s.project || '',
        title: s.title || '',
        tool: s.tool || '',
        waitingFor: s.waitingFor || '',
        _ts: s.lastTs || 0,
      })
    }
  }
  return AGENTS.map((a) => {
    const r = rows[a]
    delete r._ts
    r.elapsed = r.since ? Math.max(0, now - r.since) : 0
    return r
  })
}

// 丢弃过期会话，防止 state.json 无限变大
export function prune(state, now, opts) {
  const o = Object.assign({}, DEFAULTS, opts || {})
  for (const [k, s] of Object.entries((state && state.sessions) || {})) {
    if (now - (s.lastTs || 0) > o.sessionTtlSec) delete state.sessions[k]
  }
  return state
}

export function fmtElapsed(sec) {
  if (sec < 60) return `${sec}s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m`
  return `${Math.floor(sec / 3600)}h${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}`
}

// Only retain lifecycle metadata. A tail may begin in the middle of a JSON line.
// An individual failed tool call does not imply a failed turn.
export function readTurn(raw, previous) {
  let session = previous
  let project = previous ? previous.project : ''
  let repo = previous ? previous.repo : ''
  let title = previous ? previous.title : ''
  let projectName = previous ? previous.projectName : ''
  for (const line of raw.split('\n')) {
    if (!line || line[0] !== '{') continue
    let record
    try { record = JSON.parse(line) } catch (e) { continue }
    const p = record.payload
    if (!p) continue
    if (record.type === 'turn_context' || record.type === 'session_meta') {
      project = basename(p.cwd) || project
      projectName = safeLabel(p.project_name || p.projectName, 32) || projectName
      const remote = p.git && (p.git.repository_url || p.git.origin_url)
      if (remote) repo = safeLabel(basename(remote).replace(/\.git$/, ''), 32)
      title = safeLabel(p.thread_name || p.session_title) || title
      continue
    }
    if (record.type === 'event_msg' && p.type === 'thread_name_updated') {
      title = safeLabel(p.thread_name)
      continue
    }
    const stamp = Date.parse(record.timestamp)
    if (!stamp || (previous && stamp <= previous.stamp)) continue
    if (session && session.turnId && p.turn_id && p.turn_id !== session.turnId &&
        p.type !== 'task_started' && (p.type === 'task_complete' || p.type === 'turn_aborted' ||
        p.type === 'turn_failed') && p.started_at && p.started_at < session.turnStart) continue
    let next = ''
    let waitingFor = ''
    if (record.type === 'event_msg') {
      switch (p.type) {
        case 'task_started':
          next = 'running'
          break
        case 'item_completed':
          if (p.item && ['CommandExecution', 'McpToolCall', 'AgentMessage', 'FileChange', 'Reasoning', 'FunctionCallOutput'].includes(p.item.type)) {
            if (session && session.state === 'waiting' && !['CommandExecution','FileChange','FunctionCallOutput'].includes(p.item.type)) break
            next = 'running'
          }
          break
        case 'task_complete': next = p.error ? 'error' : 'done'; break
        case 'turn_aborted': next = 'idle'; break
        case 'turn_failed': next = 'error'; break
        case 'request_user_input': next = 'waiting'; waitingFor = '待回答'; break
        case 'exec_approval_request':
        case 'apply_patch_approval_request': next = 'waiting'; waitingFor = '待批准'; break
      }
    } else if (record.type === 'response_item') {
      if (p.type === 'function_call' && p.name === 'request_user_input') {
        next = 'waiting'
        waitingFor = '待回答'
      } else if ((p.type === 'function_call_output' || p.type === 'custom_tool_call_output') &&
                 (!session || session.state !== 'waiting' || !session.callId || p.call_id === session.callId)) {
        next = 'running'
      }
    }
    if (!next) continue
    if (next === 'running' && session && ['done','idle','error'].includes(session.state) &&
        p.type !== 'task_started' && session.turnId && p.turn_id === session.turnId) continue
    const now = Math.floor(stamp / 1000)
    const requestId = p.request_id || p.approval_id || p.call_id || p.id || ''
    const continued = session && session.state === next && p.type !== 'task_started' &&
      (next !== 'waiting' || (waitingFor === session.waitingFor && (!requestId || requestId === session.requestId)))
    const started = p.type === 'task_started' || !session ? now : session.turnStart
    session = {
      agent: 'codex', state: next, project, projectName, repo, title, stamp, lastTs: now, waitingFor,
      turnStart: started || now, turnId: p.turn_id || (session && session.turnId) || '',
      requestId: next === 'waiting' ? (requestId || (continued && session.requestId) || '') : '',
      callId: next === 'waiting' ? p.call_id || '' : '',
      since: continued ? session.since : next === 'running' ? started || now : now,
      doneCount: ((session && session.doneCount) || 0) + (next === 'done' ? 1 : 0)
    }
  }
  return session && Object.assign({}, session, {project, projectName, repo, title})
}

// Keep account data on the Mac. The band receives small display groups and
// one numeric group index per task, never the list of model identifiers.
export function agyQuotas(sample, now) {
  if (!sample || sample.version !== 1 || !(sample.at <= now + 10 && sample.at > now - 600) || !Array.isArray(sample.groups)) return []
  const groups = []
  for (const g of sample.groups.slice(0,12)) {
    const name = safeLabel(g && g.name, 48)
    if (!name || !Array.isArray(g.buckets)) continue
    const short = /^gemini models$/i.test(name) ? 'Gemini' : /^claude and gpt models$/i.test(name) ? 'C+GPT' : name
    const windows = []
    for (const b of g.buckets.slice(0,8)) {
      const key = safeLabel(b && b.window, 16)
      if (!key || (b.reset && !(b.reset > now))) continue
      const label = key === 'weekly' ? 'W' : key.toUpperCase()
      const unit = Number.isInteger(b.pct) && b.pct >= 0 && b.pct <= 100 ? '%' : ''
      if (!unit && !(Number.isSafeInteger(b.count) && b.count >= 0)) continue
      const value = unit ? b.pct : b.count
      windows.push({label, value, unit, reset:b.reset || 0})
    }
    windows.sort((a,b) => (a.label === '5H' ? 0 : 1) - (b.label === '5H' ? 0 : 1))
    if (windows.length) groups.push({name:short, windows, models:Array.isArray(g.models) ? g.models : []})
  }
  return groups
}

export function matchGroup(groups, model) {
  const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g,'')
  const id = key(model)
  if (!id) return -1
  let match = -1
  for (let i = 0; i < groups.length; i++) {
    const found = groups[i].models.some(m => {
      const k = key(m)
      return k && (id === k || (id.startsWith(k) && /^(low|medium|high|minimal|xhigh)$/.test(id.slice(k.length))))
    })
    if (found) {
      if (match !== -1) return -1
      match = i
    }
  }
  return match
}

// A cloud feed is optional. A missing row, an unrecognized status or a
// disconnected collector provides no evidence that a job finished.
export function mergeCloud(sessions, feed, now) {
  if (!feed) return 'off'
  if (feed.version !== 1 || !Array.isArray(feed.tasks) || !(feed.at <= now + 10 && feed.at > now - 90)) return 'stale'
  let partial = !!feed.partial
  for (const t of feed.tasks.slice(0,100)) {
    const closed = t && ['done','idle','error'].includes(t.state)
    if (!t || !/^[a-f0-9]{32}$/.test(t.id) || !['running','waiting','done','error','idle'].includes(t.state) ||
        !(t.seen > now - (closed ? DEFAULTS.sessionTtlSec : 90) && t.seen <= now + 10 && t.changed > 0 && t.changed <= t.seen)) {
      partial = true
      continue
    }
    const id = 'antigravity:cloud:' + t.id
    if (sessions[id] && sessions[id].since >= t.changed) continue
    sessions[id] = {
      agent:'antigravity', source:'cloud', state:t.state, project:safeLabel(t.project,32),
      model:safeLabel(t.model,64), lastTs:closed ? t.changed : t.seen, since:t.changed,
      turnStart:t.start || t.changed, turnId:String(t.round || t.start || t.changed),
      waitingFor:t.reason === 'approval' ? '待批准' : t.reason === 'answer' ? '待回答' : '',
      doneCount:Math.max(0,Math.floor(Number(t.completed) || 0)), silent:t.silent === true
    }
  }
  return partial || feed.tasks.length > 100 || !feed.tasks.length ? 'partial' : 'live'
}
