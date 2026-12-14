// Mac 侧只向手环推送两张卡和心跳。
import {
  publish,
  storage,
  on,
  readFile,
  readDir,
  stat,
  home,
  getStore,
  getConfig,
  onConfig,
  notifyBand,
  wakeBand
} from 'miband/server'
import { DEFAULTS, summarize, fmtElapsed, readTurn, safeLabel, agyQuotas, matchGroup, mergeCloud } from './core.js'

const STATE_FILE = home + '/.agent-hub/state.json'
const CODEX_DIR = home + '/.codex/sessions'
const LABEL = { running: '运行中', waiting: '等你处理', error: '异常', idle: '空闲', done: '空闲', offline: '未同步' }
const NAMES = { codex: 'Codex', antigravity: 'Antigravity' }

let lastPushKey = ''
let lastPushAt = 0
let lastWakeAt = 0
let lastScan = 0
let lastQuota = 0
let files = []
let latestFile = ''
let turns = {}
let codexWindows = []
let groups = []
let quotaUntil = 0
let cloud = 'off'
let desktopStart = 0
let visibleAt = 0
let exited = false

function optionalSample(name) {
  try {
    const data = JSON.parse(readFile(home + '/.agent-hub/agy-' + name + '.json'))
    return data && data.version === 1 ? data : null
  } catch (e) { return null }
}
const pageSize = 5
const indices = { codex: {}, antigravity: {} }
const numbers = { codex: 0, antigravity: 0 }
const focus = {}
const lastRequests = {}
const completed = Object.create(null)
const pendingDone = Object.create(null)
let baseline = 0
let openRequests = {}
let lastCheck = 0
let reminders = {}
let names = {}
let labelsStamp = ''
let incomplete = false
let scanFailed = false
let revision = 0
const epoch = Date.now()
let lastRefresh = 0

// Only persist operational metadata for checking the actual Mac runtime.
function health(step, cards) {
  try {
    storage.set('syncHealth', {
      step, at: Date.now(), epoch, revision, lastRefresh,
      states: cards ? cards.map(c => [c.agent,c.state,c.active]) : []
    })
  } catch (e) {}
}

function list(dir) {
  try {
    return readDir(dir).sort()
  } catch (e) {
    scanFailed = true
    return []
  }
}

function windowName(minutes) {
  if (minutes === 300) return '5H'
  if (minutes === 10080) return '7D'
  if (minutes > 0 && minutes % 1440 === 0) return minutes / 1440 + 'D'
  if (minutes > 0 && minutes % 60 === 0) return minutes / 60 + 'H'
  return minutes > 0 ? minutes + 'M' : 'QT'
}

function fmtReset(resetsAt, nowSec) {
  if (!resetsAt || resetsAt <= nowSec) return ''
  const left = Math.max(0, Math.floor(resetsAt - nowSec))
  if (left >= 86400) return Math.floor(left / 86400) + 'd' + Math.floor((left % 86400) / 3600) + 'h'
  const h = Math.floor(left / 3600)
  const m = Math.floor((left % 3600) / 60)
  return h > 0 ? h + 'h' + (m < 10 ? '0' : '') + m + 'm' : m + 'm'
}

function readCodexQuotas(nowSec, file) {
  if (!file) return []
  let raw = ''
  try {
    raw = readFile(file, { tail: 2 << 20 })
  } catch (e) {
    return []
  }
  const lines = raw.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].indexOf('"rate_limits"') < 0) continue
    let line
    try {
      line = JSON.parse(lines[i])
    } catch (e) {
      continue
    }
    const rl = line.payload && line.payload.rate_limits
    if (!rl) continue
    const out = []
    for (const w of [rl.primary, rl.secondary]) {
      if (!w || w.used_percent == null) continue
      if (w.resets_at && nowSec >= w.resets_at) continue
      const pct = Math.max(0, Math.min(100, Math.round(w.used_percent)))
      out.push({
        name: windowName(w.window_minutes),
        used: pct,
        reset: fmtReset(w.resets_at, nowSec)
      })
    }
    if (out.length) return out
  }
  return []
}

function inQuietHours(cfg) {
  const start = Number(cfg.quietStart)
  const end = Number(cfg.quietEnd)
  if (isNaN(start) || isNaN(end) || start < 0 || start > 23 || end < 0 || end > 23) return false
  if (start === end) return false
  const h = new Date().getHours()
  return start < end ? h >= start && h < end : h >= start || h < end
}

function safeNotify(title, body, kind, route) {
  let submitted = false
  try {
    notifyBand(title, body)
    submitted = true
  } catch (e) {}
  // Record the host call result only. A successful call cannot confirm vibration.
  try {
    storage.set('lastNotification', { at: Date.now(), kind: kind || 'attention', route: route || 'system', submitted })
  } catch (e) {}
}

// Foreground apps can display and vibrate directly. Older builds and other
// foreground apps won't acknowledge the event, so retain the system path.
function completionNotice(title, body, agent) {
  const band = getStore('band')
  if (!band || !band.connected || !band.foreground) {
    safeNotify(title, body, 'done')
    return
  }
  const id = epoch + '/' + (revision + 1)
  const at = Date.now()
  pendingDone[id] = { title, body, at }
  setTimeout(() => finishNotice(id, false), 4500)
  return { id, at, agent }
}

function finishNotice(id, received) {
  const item = pendingDone[id]
  if (!item) return
  delete pendingDone[id]
  if (received) {
    storage.set('lastNotification', { at: Date.now(), kind: 'done', route: 'board', received: true })
    return
  }
  const cfg = getConfig() || {}
  if (Date.now() - item.at < 10000 && cfg.notifyDone !== false &&
      (cfg.alert || 'notify') === 'notify' && !inQuietHours(cfg)) {
    safeNotify(item.title, item.body, 'done', 'systemFallback')
  }
}

function safeWake() {
  try {
    wakeBand()
  } catch (e) {}
}

// A resumed thread can live under an old date. Discover by modification time,
// then only reread changed tails. Keep the complete text out of the cache.
function discover(now) {
  scanFailed = false
  const recent = []
  for (const y of list(CODEX_DIR)) {
    if (!/^\d{4}$/.test(y)) continue
    for (const m of list(CODEX_DIR + '/' + y)) {
      const month = CODEX_DIR + '/' + y + '/' + m
      for (const d of list(month)) {
        const dir = month + '/' + d
        for (const f of list(dir)) {
          const match = f.match(/-([a-f0-9-]{36})\.jsonl$/i)
          if (!match) continue
          const path = dir + '/' + f
          try {
            const info = stat(path)
            if (!info) { scanFailed = true; continue }
            const stamp = Number(info.mtime)
            const seconds = stamp > 1e11 ? stamp / 1000 : stamp
            if (seconds > 1e9 && now - seconds > DEFAULTS.sessionTtlSec) continue
            recent.push({ path, sid: match[1], mtime: info.mtime })
          } catch (e) { scanFailed = true }
        }
      }
    }
  }
  files = recent.sort((a, b) => b.mtime - a.mtime)
  lastScan = now
}

// A local exporter writes display names only. It never grants wristkit
// access to the Codex database. New names apply without restarting the app.
function loadNames(force) {
  const file = home + '/.agent-hub/board-labels.json'
  try {
    const meta = stat(file)
    const stamp = meta.mtime + '/' + meta.size
    if (!force && stamp === labelsStamp) return
    names = JSON.parse(readFile(file)) || {}
    labelsStamp = stamp
  } catch (e) {
    names = {}
    labelsStamp = ''
  }
}

function decorate(sessions, cache) {
  const cfg = getConfig() || {}
  const aliases = Object.create(null)
  for (const pair of String(cfg.projectAliases || '').split(/[;；\n]/)) {
    const i = pair.indexOf('=')
    const name = safeLabel(pair.slice(i + 1), 32)
    if (i > 0 && name) aliases[pair.slice(0, i).trim()] = name
  }
  for (const id of Object.keys(sessions)) {
    const s = sessions[id]
    if (!s || typeof s !== 'object') continue
    const local = names[id] || {}
    const turn = cache[id] && cache[id].turn || {}
    const folder = safeLabel(short(s.project || turn.project), 32)
    const label = safeLabel(local.project || s.projectName || turn.projectName, 32)
    const repo = safeLabel(local.repo || s.repo || turn.repo, 32)
    const project = aliases[label] || aliases[folder] || aliases[repo] || label || repo || folder
    let title = cfg.showTitles === false ? '' : safeLabel(local.title || s.title || turn.title)
    for (const prefix of [project, label, repo, folder]) {
      if (!prefix) continue
      if (title === prefix) title = ''
      if (title.indexOf(prefix + ' · ') === 0) title = title.slice(prefix.length + 3)
    }
    sessions[id] = Object.assign({}, s, {project, title})
  }
}

function readSessions(now, force) {
  let sessions = {}
  try {
    const raw = JSON.parse(readFile(STATE_FILE))
    if (raw && raw.sessions && typeof raw.sessions === 'object') sessions = raw.sessions
  } catch (e) {}
  if (force || now - lastScan >= 6) discover(now)
  incomplete = scanFailed
  const cache = {}
  let newest = -1
  latestFile = ''
  for (const file of files) {
    const id = 'codex:' + file.sid
    const old = turns[id]
    try {
      const info = stat(file.path)
      if (!info) { incomplete = true; continue }
      if (info.mtime > newest) {
        newest = info.mtime
        latestFile = file.path
      }
      const key = info.mtime + '/' + info.size
      let turn = old && old.turn
      if (force || !old || old.key !== key) {
        const raw = readFile(file.path, { tail: old && turn ? 262144 : 1048576 })
        turn = readTurn(raw, turn)
      }
      cache[id] = { key, turn }
      if (!turn) { incomplete = true; continue }
      const hook = sessions[id]
      if (hook && hook.state === 'waiting' && !hook.waitingFor) hook.waitingFor = '待批准'
      if (!hook || turn.lastTs > hook.lastTs ||
          (turn.lastTs === hook.lastTs && ['done', 'idle', 'error'].includes(turn.state))) {
        sessions[id] = Object.assign({}, turn, {
          project: turn.project || (hook && hook.project) || '',
          doneCount: Math.max(turn.doneCount, (hook && hook.doneCount) || 0)
        })
      }
    } catch (e) { incomplete = true }
  }
  const feed = optionalSample('cloud')
  cloud = !feed && cloud !== 'off' ? 'stale' : mergeCloud(sessions,feed,now)
  const usage = optionalSample('usage')
  groups = agyQuotas(usage,now)
  quotaUntil = groups.length ? Number(usage.at) + 600 : 0
  loadNames(force)
  decorate(sessions, cache)
  turns = cache
  return sessions
}

const rank = { waiting: 0, error: 1, running: 2 }

function short(value) {
  return String(value || '').split(/[\\/]/).pop().slice(0, 32)
}

function taskView(task, now) {
  const s = task.session
  const elapsed = Math.max(0, now - (s.since || s.lastTs))
  return {
    no: task.no, state: s.state,
    source:s.agent === 'antigravity' ? (s.source === 'cloud' ? 'cloud' : 'local') : undefined,
    group:s.agent === 'antigravity' && groups.length ? matchGroup(groups,s.model) : undefined,
    cnLabel: s.state === 'waiting' ? s.waitingFor || (s.lastEvent === 'PermissionRequest' ? '待批准' : LABEL.waiting) : LABEL[s.state],
    dur: elapsed < 60 ? '<1m' : fmtElapsed(elapsed),
    project: s.project || '', title: s.title || '', tool: safeLabel(short(s.tool), 32)
  }
}

// Only the Mac knows session IDs. The band gets per-agent numbers and
// five detail records at a time, plus an ordered index for stable selection.
function buildCards(sessions, now, requests) {
  return summarize({ sessions }, now).map((row) => {
    const agent = row.agent
    const tasks = []
    const ended = []
    const ids = indices[agent]
    const agy = agent === 'antigravity'
    let partial = agy ? (cloud === 'stale' || cloud === 'partial') : incomplete
    // Invalidate paging handles for tasks removed by an expired data source.
    for (const id of Object.keys(ids)) {
      if (!sessions[id] || now - sessions[id].lastTs > DEFAULTS.sessionTtlSec) delete ids[id]
    }
    let doneCount = 0
    for (const id of Object.keys(sessions)) {
      const s = sessions[id]
      if (!s || s.agent !== agent || now - s.lastTs > DEFAULTS.sessionTtlSec) continue
      doneCount += s.doneCount || 0
      if (s.state === 'done' || s.state === 'idle' || (s.state === 'error' && s.lastTs && now - s.lastTs > DEFAULTS.staleSec)) {
        if (ids[id] && s.state === 'done') ended.push(ids[id])
        delete ids[id]
        continue
      }
      if (!(s.state in rank) || !s.lastTs || now - s.lastTs > DEFAULTS.staleSec) {
        if (row.state in rank || row.state === 'offline') partial = true
        continue
      }
      if (!ids[id]) ids[id] = ++numbers[agent]
      tasks.push({ no: ids[id], id, session: s })
    }
    tasks.sort((a,b) => rank[a.session.state] - rank[b.session.state] ||
      (a.session.turnStart || a.session.since) - (b.session.turnStart || b.session.since) || a.no - b.no)
    let attention = 0
    for (const task of tasks) {
      const s = task.session
      if (s.state === 'running' || s.silent) continue
      attention++
      const origin = [agent, task.id, s.turnId || s.turnStart, s.state, s.waitingFor || ''].join('|')
      const key = s.requestId ? origin + '|' + s.requestId : openRequests[origin] || origin + '|' + s.since
      requests[key] = { agent, origin, view: taskView(task, now), at: s.since || s.lastTs }
    }
    const selected = tasks.findIndex(t => t.no === focus[agent])
    const start = Math.floor(Math.max(0,selected) / pageSize) * pageSize
    const state = tasks.length ? tasks[0].session.state : partial || row.state === 'offline' ? 'offline' : 'idle'
    const live = state !== 'offline'
    const quotas = live && agent === 'codex' ? codexWindows : []
    const top = tasks.length ? taskView(tasks[0], now) : {}
    return {
      agent, fullName: NAMES[agent], state, cnLabel: top.cnLabel || LABEL[state],
      source: top.source, group: top.group,
      cloud: agy ? cloud : undefined,
      groups: agy && groups.length ? groups.map(g => ({name:g.name,windows:g.windows})) : undefined,
      quotaUntil: agy && groups.length ? quotaUntil : undefined,
      dur: top.dur || '', project: top.project || (live ? row.project : ''), tool: top.tool || '',
      title: tasks.length ? top.title : (live ? row.title || '' : ''),
      active: tasks.length, attention, partial, doneCount, ended,
      order: tasks.map(t => t.no),
      tasks: tasks.slice(start, start + pageSize).map(t => taskView(t, now)),
      quotaPct: quotas.reduce((n,q) => Math.max(n,q.used),-1), quotas
    }
  })
}

// Track successful turns independently of the aggregate card. A short task can
// finish between polls, and another session can still be running on the card.
function newCompletions(sessions, now, continuous) {
  const result = []
  if (!continuous) baseline = now
  for (const id of Object.keys(completed)) {
    if (now - completed[id].at > DEFAULTS.sessionTtlSec) delete completed[id]
  }
  for (const id of Object.keys(sessions)) {
    const s = sessions[id]
    if (!s || s.state !== 'done' || !NAMES[s.agent]) continue
    const at = s.since || s.lastTs
    if (!at || at > now || now - at > 15) continue
    const prev = completed[id]
    // Hook and session log may describe the same turn with different timestamps.
    if (prev) {
      if (at < prev.at) continue
      const sameTurn = prev.turnId && s.turnId
        ? prev.turnId === s.turnId
        : at === prev.at || (s.turnStart && (s.turnStart < prev.at || s.turnStart === prev.start))
      if (sameTurn) {
        if (s.turnId) prev.turnId = s.turnId
        continue
      }
    }
    completed[id] = { at, turnId: s.turnId, start: s.turnStart }
    if (continuous && !s.silent && at >= baseline) result.push(s)
  }
  return result
}

function checkAlerts(cards, requests, sessions, now) {
  const cfg = getConfig() || {}
  const mode = cfg.alert || 'notify'
  const enabled = mode !== 'off' && !inQuietHours(cfg)
  const fresh = []
  const repeat = []
  const minutes = Math.floor(Number(cfg.remindMin == null ? 5 : cfg.remindMin))
  const delay = minutes > 0 && minutes <= 14 ? minutes * 60 : 0
  const continuous = lastCheck && now >= lastCheck && now - lastCheck < 90
  // Consume completions even when muted, so changing settings never replays them.
  const done = newCompletions(sessions, now, continuous)
  if (cfg.notifyDone === false) done.length = 0
  const next = {}
  openRequests = {}
  // A reminder is armed only for a new waiting request. Expire the timer
  // on resolution, restart, mute or a long pause. Never catch up old alerts.
  for (const key of Object.keys(requests)) {
    const req = requests[key]
    openRequests[req.origin] = key
    const isNew = continuous && !lastRequests[key] && now >= req.at && now - req.at <= 15
    if (enabled && isNew) fresh.push(req)
    if (enabled && delay && continuous && req.view.state === 'waiting') {
      const since = isNew ? now : reminders[key]
      if (since && now - since >= delay) repeat.push(req)
      else if (since) next[key] = since
    }
    lastRequests[key] = now
  }
  reminders = next
  for (const key of Object.keys(lastRequests)) {
    if (now - lastRequests[key] > DEFAULTS.sessionTtlSec) delete lastRequests[key]
  }
  lastCheck = now
  if (!enabled) return
  let notice
  const batch = fresh.concat(repeat)
  if (batch.length || done.length) {
    const first = batch[0]
    if (mode === 'notify') {
      const suffix = done.length ? ' · ' + done.length + ' 项完成' : ''
      if (!first) {
        const title = done.length === 1 ? NAMES[done[0].agent] + ' 已完成' : done.length + ' 项已完成'
        const labels = done.slice(0, 3).map(s => {
          const name = [s.project, s.title].filter(Boolean).join(' · ')
          return done.length === 1 ? name || '任务已完成' : [NAMES[s.agent], name].filter(Boolean).join(' ')
        })
        notice = completionNotice(title, labels.join(' · '), done.length === 1 ? done[0].agent : 'batch')
      } else if (batch.length === 1) {
        const n = first.view
        const reason = repeat.length ? '仍' + n.cnLabel + ' · ' + minutes + '分钟' : n.cnLabel
        const count = cards.find(c => c.agent === first.agent).active
        const summary = [n.project, n.title].filter(Boolean).join(' · ')
        const prefix = count > 1 || !summary ? '#' + (n.no < 10 ? '0' : '') + n.no + ' ' : ''
        safeNotify(NAMES[first.agent] + ' ' + reason + suffix, (prefix + summary).trim())
      } else {
        const labels = batch.slice(0, 3).map(r => {
          const t = r.view
          return [NAMES[r.agent], t.project, '#' + t.no, t.cnLabel].filter(Boolean).join(' ')
        })
        safeNotify(batch.length + ' 项' + (fresh.length ? '需要处理' : '仍在等待') + suffix, labels.join(' · '))
      }
    }
    // A completion notification should not force a closed board back to the front.
    if (batch.length || mode === 'wake') {
      safeWake()
      lastWakeAt = now
    }
  }
  const limit = Math.min(60,Math.floor(Number(cfg.desktopMinutes) || 0)) * 60
  const band = getStore('band')
  const running = cards.some(c => c.active > c.attention)
  if (!running || limit <= 0) desktopStart = 0
  const visible = visibleAt && now - visibleAt < 65 && band && band.connected && band.foreground
  if (running && limit > 0 && visible && !desktopStart) desktopStart = now
  const desktop = running && visible && now - desktopStart < limit
  if (!exited && (desktop || (cfg.keepAwake && cards.some(c => c.state === 'waiting')))) {
    const gap = Math.max(5, Math.min(60, Number(cfg.keepAwakeSec) || 50))
    if (now - lastWakeAt >= gap) {
      safeWake()
      lastWakeAt = now
    }
  }
  return notice
}

function sync(force, pageOnly) {
  const now = Math.floor(Date.now() / 1000)
  const sessions = readSessions(now, force && !pageOnly)
  if ((force && !pageOnly) || now - lastQuota >= 60) {
    codexWindows = readCodexQuotas(now, latestFile)
    lastQuota = now
  }
  const requests = {}
  const cards = buildCards(sessions, now, requests)
  const notice = checkAlerts(cards, requests, sessions, now)
  const key = JSON.stringify(cards)
  if (notice || force || key !== lastPushKey || now - lastPushAt >= 30) {
    publish('board', { cards, sentAt: now, epoch, revision: ++revision, notice })
    health('published',cards)
    lastPushKey = key
    lastPushAt = now
  }
}

function run(force, pageOnly) {
  try { sync(force, pageOnly) } catch (e) {
    health('failed')
    console.error('Agent 看板同步失败', String(e && e.name || 'Error'))
  }
}

health('started')
on('doneAck', id => finishNotice(id, true))
on('visibility', visible => {
  if (visible === true) {
    visibleAt = Math.floor(Date.now()/1000)
    exited = false
  } else {
    visibleAt = 0
    desktopStart = 0
    exited = true
  }
})
on('page', req => {
  if (!req || (req.agent !== 'codex' && req.agent !== 'antigravity') || req.epoch !== epoch) return
  focus[req.agent] = Number(req.no)
  run(true, true)
})
on('refresh', () => {
  lastRefresh = Date.now()
  run(true)
})
onConfig(() => run(true))
run(true)
setInterval(() => run(false), 2000)
