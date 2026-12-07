'use strict'
/**
 * AuraDesk launcher：把「任务栏的功能」融进桌面层（替代而非覆盖）
 *
 * - 常驻 PowerShell 助手（assistant.ps1）扫描运行中的窗口，
 *   按 library 卡片的 exe 路径算出每张卡片的运行状态 { h, min, fg }
 * - 广播 overlay:app-state 给所有覆盖层：卡片悬停显示状态气泡，
 *   点击运行中的卡片 = 切换到那个窗口（未运行 = 启动）
 * - 音量 / 静音 / 音频输出输入设备切换 / 显示桌面 也走这个助手，
 *   由覆盖层右下角时钟旁的小面板承载
 */
const { ipcMain } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const store = require('./store')
const { unpackedPath } = require('./util')
const { log } = require('./logger')
const { matchApps } = require('./match')
const gameExes = require('./gameExes')

/* 悬停气泡的窗口实时预览：渲染层请求 → 助手 PrintWindow 截图存 PNG → 返回 file:// 地址 */
const shotReq = new Map() // reqId -> { resolve, timer }
let shotSeq = 0
function shotsDir () {
  const { app } = require('electron')
  const dir = path.join(app.getPath('userData'), 'shots')
  try { fs.mkdirSync(dir, { recursive: true }) } catch {}
  return dir
}

function requestShot (hwnd, timeout = 1500) {
  const id = 's' + (++shotSeq)
  const file = path.join(shotsDir(), `w${hwnd}-${Date.now()}-${id}.png`)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      shotReq.delete(id)
      resolve({ ok: false, err: 'timeout' })
    }, timeout)
    shotReq.set(id, { resolve, file })
    helperCmd(`shot ${Math.trunc(Number(hwnd))} ${file} ${id}`, 'shot')
  })
}

function onShotReply (msg) {
  const pend = shotReq.get(msg.id)
  if (!pend) return
  shotReq.delete(msg.id)
  clearTimeout(pend.timer)
  if (msg.ok && msg.path) {
    // 同一 hwnd 只留最新一张，避免目录膨胀
    try {
      const base = path.basename(msg.path)
      const m = /^w(\d+)-/.exec(base)
      if (m) {
        for (const f of fs.readdirSync(shotsDir())) {
          if (f.startsWith(`w${m[1]}-`) && f !== base) {
            try { fs.rmSync(path.join(shotsDir(), f), { force: true }) } catch {}
          }
        }
      }
    } catch {}
    pend.resolve({
      ok: true,
      // 必须走 aura:// 协议：CSP 的 img-src 没有 file:，返回 file:// 会被直接拦掉，
      // 表现就是「程序明明在运行，悬停却没有小窗口画面」
      url: 'aura://local/' + encodeURI(msg.path),
      cached: !!msg.cached,
      w: msg.w, h: msg.h, t: msg.t || ''
    })
  } else {
    pend.resolve({ ok: false, err: msg.err || 'shot failed' })
  }
}

const PS = unpackedPath(path.join(__dirname, 'resources', 'assistant.ps1'))

let helper = null
let helperBuf = ''
let scanTimer = null
let retryTimer = null
let latestWindows = []
let latestProcs = []
let latestApps = {} // gameId -> { h, min, fg } 或 { h: null, tray: true }
let latestAppMeta = {} // gameId -> { game: bool }，手柄模式据此判断前台是不是游戏
let latestFg = null // 当前前台窗口 { pn, t, h, game, full }，手柄模式据此判断「桌面在不在前面」
let latestVol = { v: null, m: false }
let latestDevs = { out: [], in: [], cur: '', curIn: '' }
let deps = { broadcastAll: () => {} }

/* ---------------------------------------------------------------- 助手进程 */

function helperCmd (line, tag) {
  if (!helper || !helper.stdin.writable) {
    if (tag) log('[helper] 写入失败（进程不在）: ' + line.slice(0, 200))
    return
  }
  try { helper.stdin.write(line + '\n') } catch (err) {
    if (tag) log('[helper] 写入异常:', err && err.message)
  }
}

function start () {
  if (helper) return
  try {
    helper = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', PS
    ], { windowsHide: true, env: { ...process.env, AURA_PID: String(process.pid) } })
  } catch (err) {
    console.warn('[launcher] 助手进程启动失败', err)
    log('[helper] 启动失败:', err && err.message)
    scheduleRetry()
    return
  }
  log('[helper] 已启动 pid=' + helper.pid)
  // Pipe failures arrive asynchronously, including when the helper exits during shutdown.
  helper.stdin.on('error', (err) => log('[helper] stdin error:', err && err.message))
  helper.stdout.setEncoding('utf8')
  helper.stdout.on('data', (d) => {
    helperBuf += d
    let i
    while ((i = helperBuf.indexOf('\n')) >= 0) {
      const line = helperBuf.slice(0, i).trim()
      helperBuf = helperBuf.slice(i + 1)
      if (line.startsWith('{')) onHelperLine(line)
      else if (line) log('[helper-out]', line.slice(0, 400))
    }
  })
  // 助手的报错全走 stderr，之前根本没监听——ps1 报错时这里完全失聪
  helper.stderr.setEncoding('utf8')
  helper.stderr.on('data', (d) => {
    const s = String(d).trim()
    if (s) log('[helper-stderr]', s.slice(0, 800))
  })
  const restart = () => {
    log('[helper] 退出，准备重启')
    helper = null
    scheduleRetry()
  }
  helper.on('error', (err) => {
    log('[helper] error 事件:', err && err.message)
    restart()
  })
  helper.on('exit', (code) => {
    log('[helper] exit 事件 code=' + code)
    restart()
  })
  helperCmd('scan')
  clearInterval(scanTimer)
  scanTimer = setInterval(() => helperCmd('scan'), 1500)
}

let retryCount = 0
function scheduleRetry () {
  clearTimeout(retryTimer)
  retryTimer = setTimeout(start, Math.min(3000 * (++retryCount), 30000))
}

function stop () {
  clearInterval(scanTimer)
  clearTimeout(retryTimer)
  if (helper) {
    try { helper.stdin.write('quit\n'); helper.kill() } catch {}
    helper = null
  }
}

let lastWinSig = ''
let lastFgSig = ''
function onHelperLine (line) {
  let msg
  try { msg = JSON.parse(line) } catch {
    log('[helper] 非 JSON 输出:', line.slice(0, 400))
    return
  }
  if (msg.type === 'windows' && Array.isArray(msg.list)) {
    const sig = msg.list.length + ':' + msg.procs.length
    if (sig !== lastWinSig) {
      lastWinSig = sig
      log('[scan] 窗口数=' + msg.list.length + ' 进程数=' + (Array.isArray(msg.procs) ? msg.procs.length : 0) +
        ' list=' + JSON.stringify(msg.list.slice(0, 12)))
    }
    latestWindows = msg.list
    latestProcs = Array.isArray(msg.procs) ? msg.procs : []
    rebuildApps()
    deps.broadcastAll('overlay:app-state', latestApps)
    // 前台窗口：手柄模式据此判断该不该接管。
    // 只给 pn/t 时渲染层没法区分「桌面」和「浏览器/游戏」，只能白名单放行 explorer，
    // 于是任何窗口在前台（浏览器、微信…）都判成「不是桌面」→ 手柄插上毫无反应。
    // 所以这里直接算好两个语义标记：game（前台是游戏卡窗口）/ full（前台全屏）
    // 「游戏」必须同时是全屏：窗口化的程序（聊天/浏览器/IDE，哪怕它恰好也在库里）
    // 根本不会独占手柄，判成游戏只会让手柄永远不接管
    const fgw = latestWindows.find((w) => w.fg) || null
    const full = isFullWindow(fgw)
    const fg = fgw
      ? { pn: fgw.pn || '', t: fgw.t || '', h: fgw.h, game: isGameWindow(fgw) && full, full }
      : null
    const fgSig = fg ? fg.pn + '|' + fg.t + '|' + fg.game + '|' + fg.full : ''
    if (fgSig !== lastFgSig) {
      lastFgSig = fgSig
      latestFg = fg
      deps.broadcastAll('overlay:fg', latestFg)
      log('[fg] 前台=' + (fg ? `${fg.pn} game=${fg.game} full=${fg.full} h=${fg.h} 卡=${fgCardId(fgw)}` : '空（桌面）'))
    }
    // 边缘任务条：所有运行中窗口的轻量列表（1.5s 一次，渲染层做签名去重）
    deps.broadcastAll('edgebar:win-list', latestWindows.map((w) => ({
      h: w.h, t: w.t, pn: w.pn, min: !!w.min, fg: !!w.fg
    })))
  } else if (msg.act !== undefined && msg.ok !== undefined && !msg.type) {
    // toggle 指令的执行结果（act = 是否真的切到了前台）
    log('[toggle] 助手结果:', line.slice(0, 300))
    deps.broadcastAll('overlay:toggle-result', { ok: !!msg.ok, act: !!msg.act, err: msg.err || '' })
  } else if (msg.type === 'shot') {
    onShotReply(msg)
  } else if (msg.type === 'vol') {
    if (msg.v != null) {
      latestVol = { v: msg.v, m: !!msg.m }
      deps.broadcastAll('overlay:volume-state', latestVol)
    }
  } else if (msg.type === 'devs' && msg.d) {
    latestDevs = { out: msg.d.out || [], in: msg.d.in || [], cur: msg.d.cur || '', curIn: msg.d.curIn || '' }
    deps.broadcastAll('overlay:audio-devs', latestDevs)
  }
}

/* ------------------------------------------------- 卡片 ↔ 运行窗口匹配 */

/* 匹配算法在 match.js（纯函数、可单测）；这里只负责把库条目变成 exe 候选。
   Steam/Epic 卡片只有协议地址，必须从 appmanifest 反查安装目录下的 exe，
   否则「游戏明明在运行，悬停却没有小窗口」。 */

/** Steam/Epic 卡片的 exe 反查：目录只解析一次，结果按 appid 缓存 */
let steamDirsCache = null
function steamDirs () {
  if (steamDirsCache) return steamDirsCache
  const libs = new Set()
  try {
    const steam = require('./sources/steam')
    for (const r of steam.findRoots()) for (const l of steam.libraryPaths(r)) libs.add(l)
  } catch { /* 没装 Steam 就是空表，不影响其它卡片 */ }
  steamDirsCache = [...libs]
  return steamDirsCache
}

const steamCandCache = new Map()
/* 每个 appid 要递归扫安装目录，24 个已装游戏一次扫完 ~340ms 会卡主线程。
   每轮只查一小批（1.5s 一轮），几轮就补齐，期间卡片先靠标题匹配兜底。 */
const STEAM_BUDGET = 8
let steamBudget = STEAM_BUDGET
function steamCands (appId) {
  const id = String(appId || '')
  if (!id) return []
  if (steamCandCache.has(id)) return steamCandCache.get(id)
  if (steamBudget <= 0) return []
  steamBudget--
  const out = gameExes.exesOfApp(steamDirs(), id)
  steamCandCache.set(id, out)
  return out
}

function isStoreEntry (g) {
  const t = String(g.target || '')
  return g.source === 'steam' || g.source === 'epic' ||
    /^steam:////rungameid///i.test(t) || /^com\.epicgames\.launcher:/i.test(t)
}

function storeAppId (g) {
  const t = String(g.target || '')
  const m = /steam:////rungameid//(/d+)/i.exec(t) || /appName=([^&?/]+)/i.exec(t)
  return String(g.appId || (m ? m[1] : '') || '')
}

/** 卡片可用来匹配运行程序的 exe 候选（小写全路径） */
function entryCands (g) {
  const out = []
  if (g.exe) out.push(String(g.exe).toLowerCase())
  if (g.target && /\.exe$/i.test(g.target)) out.push(String(g.target).toLowerCase())
  if (!out.length && isStoreEntry(g)) for (const e of steamCands(storeAppId(g))) out.push(e)
  return out
}

let lastAppsSig = ''

/** 前台窗口属于哪张卡片（任意类型），没有则空串 */
function fgCardId (w) {
  const h = Math.trunc(Number(w && w.h))
  if (!Number.isFinite(h)) return ''
  for (const id of Object.keys(latestApps)) {
    const a = latestApps[id]
    if (a && a.h != null && Math.trunc(Number(a.h)) === h) return id
  }
  return ''
}

/** 前台是不是商店游戏（Steam/Epic 卡）的窗口 */
function isGameWindow (w) {
  const id = fgCardId(w)
  return !!(id && latestAppMeta[id] && latestAppMeta[id].game)
}

/** 前台窗口是不是基本铺满所在屏幕（最大化 / 全屏游戏 / 全屏视频） */
function isFullWindow (w) {
  const r = w && w.r
  if (!Array.isArray(r) || r.length < 4) return false
  const ww = Number(r[2])
  const hh = Number(r[3])
  if (!(ww > 0) || !(hh > 0)) return false
  try {
    const { screen } = require('electron')
    const b = screen.getDisplayMatching({ x: Number(r[0]) || 0, y: Number(r[1]) || 0, width: ww, height: hh }).bounds
    return ww >= b.width * 0.92 && hh >= b.height * 0.92
  } catch { return false }
}

function rebuildApps () {
  steamBudget = STEAM_BUDGET
  let lib = []
  try { lib = store.get().global.library || [] } catch {}

  const entries = []
  const meta = {}
  for (const g of lib) {
    meta[g.id] = { game: isStoreEntry(g) }
    // 协议类（ms-settings: / ms-screenclip:）没有可执行文件，也没有可匹配的窗口
    if (!isStoreEntry(g) && (g.kind === 'url' || g.kind === 'folder')) continue
    entries.push({ id: g.id, name: g.name, cands: entryCands(g) })
  }

  const { map, orphans } = matchApps(entries, latestWindows, latestProcs)
  latestApps = map
  latestAppMeta = meta
  const sig = JSON.stringify(map)
  if (sig !== lastAppsSig) {
    lastAppsSig = sig
    log('[scan] 卡片运行状态映射: ' + (sig === '{}' ? '（空——没有任何卡片匹配到运行中的程序）' : sig))
    // 有窗口却没人认领 = 匹配盲区，直接点名，省得下次再靠猜
    if (orphans.length) log('[scan] 运行中但没对应卡片: ' + orphans.join(' ;; '))
  }
}

/* ---------------------------------------------------------------- IPC */

/** 句柄有效性：必须在最近一次 scan 的窗口列表里（失效/复用 HWND 绝不能去 toggle，
 *  否则 SwitchToThisWindow 会误激活别的窗口、任务栏闪红点） */
function windowAlive (h) {
  const n = Math.trunc(Number(h))
  return Number.isFinite(n) && n > 0 && latestWindows.some((w) => Math.trunc(Number(w.h)) === n)
}

function registerIpc () {
  ipcMain.handle('overlay:app-state', () => latestApps)
  ipcMain.handle('overlay:fg', () => latestFg)
  ipcMain.handle('overlay:window-shot', (_e, hwnd) => {
    const h = Number(hwnd)
    if (!Number.isFinite(h) || h <= 0) return { ok: false, err: 'bad hwnd' }
    return requestShot(h)
  })
  ipcMain.handle('overlay:audio-devs', () => {
    helperCmd('devs')
    return latestDevs
  })
  ipcMain.handle('overlay:volume-state', () => latestVol)

  ipcMain.on('overlay:toggle-app', (_e, id) => {
    const a = latestApps[id]
    if (a && Number.isFinite(Number(a.h))) {
      if (!windowAlive(a.h)) {
        // 卡片映射可能是上一轮 scan 的旧数据：窗口刚被关掉/句柄复用时直接拒绝
        log('[toggle] id=' + id + ' h=' + a.h + ' 不在当前窗口列表（已关闭或句柄失效），拒绝切换')
        deps.broadcastAll('overlay:toggle-result', { ok: false, act: false, err: '该窗口可能已关闭，请稍后再试' })
        return
      }
      log('[toggle] 收到切换 id=' + id + ' → h=' + a.h + ' min=' + a.min + ' fg=' + a.fg)
      helperCmd(`toggle ${Math.trunc(Number(a.h))}`, 'toggle')
    } else {
      log('[toggle] 收到切换 id=' + id + ' 但无可切窗口，latestApps=' + JSON.stringify(latestApps).slice(0, 600))
      deps.broadcastAll('overlay:toggle-result', { ok: false, act: false, err: '没有找到该程序正在运行的窗口' })
    }
  })

  // 边缘任务条：直接按窗口句柄切换
  ipcMain.on('edgebar:toggle-hwnd', (_e, h) => {
    const n = Math.trunc(Number(h))
    if (!Number.isFinite(n) || n <= 0 || n > 0x7fffffff) return
    if (!windowAlive(n)) {
      log('[toggle] 边缘任务条 h=' + n + ' 不在当前窗口列表（已关闭或句柄失效），拒绝切换')
      deps.broadcastAll('overlay:toggle-result', { ok: false, act: false, err: '该窗口可能已关闭' })
      return
    }
    log('[toggle] 边缘任务条切换 h=' + n)
    helperCmd(`toggle ${n}`, 'toggle')
  })

  ipcMain.on('overlay:volume', (_e, v) => {
    if (Number.isFinite(Number(v))) helperCmd(`vol ${Math.max(0, Math.min(100, Math.trunc(Number(v))))}`)
  })

  ipcMain.on('overlay:mute', () => helperCmd('mute'))

  ipcMain.on('overlay:set-dev', (_e, flow, id) => {
    if ((flow !== 'out' && flow !== 'in') || typeof id !== 'string' || !/^[0-9.{}a-fA-F-]+$/.test(id)) return
    helperCmd(`set${flow} ${id}`)
  })

  ipcMain.on('overlay:show-desktop', () => helperCmd('desk'))
}

module.exports = {
  registerIpc,
  start,
  stop,
  setDeps (d) { deps = { ...deps, ...d } },
  // 桌面状态与动作（供内部与调试使用）
  get latestWindows () { return latestWindows },
  get latestApps () { return latestApps },
  get latestFg () { return latestFg },
  toggleByHandle (h) {
    const n = Math.trunc(Number(h))
    if (!Number.isFinite(n) || n <= 0 || n > 0x7fffffff) return false
    if (!windowAlive(n)) {
      log('[toggle] AI 工具 toggleByHandle h=' + n + ' 不在当前窗口列表，拒绝切换')
      return false
    }
    helperCmd(`toggle ${n}`, 'toggle')
    return true
  },
  helperCmdPublic (line) { helperCmd(line) }
}
