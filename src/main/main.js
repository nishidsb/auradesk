'use strict'
/**
 * AuraDesk 主进程
 * - 每块屏幕一个透明覆盖层窗口（壁纸/游戏库/播放器）
 * - 一个设置窗口（每屏独立配置）
 * - 音乐播放状态集中管理，只有主屏那个窗口真正持有 <audio>，其余屏只做歌词同步
 */
const {
  app, BrowserWindow, ipcMain, screen, dialog, shell, globalShortcut, protocol, net,
  Tray, Menu, nativeImage, powerSaveBlocker, powerMonitor
} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')

const store = require('./store')
const appearance = require('./appearance')
const library = require('./library')
const steam = require('./sources/steam')
const epic = require('./sources/epic')
const covers = require('./sources/covers')
const smtc = require('./sources/smtc')
const startmenu = require('./sources/startmenu')
const lyrics = require('./lyrics')
const icons = require('./icons')
const taskbar = require('./launcher')
const edgebar = require('./edgebar')
const { createRecentFiles } = require('./recentFiles')
const { log } = require('./logger')
const { createRecoveryController } = require('./renderRecovery')
const { createDwmWatcher } = require('./dwmWatcher')

const CAPTURE = process.argv.includes('--capture')
const DEMO = CAPTURE || process.argv.includes('--demo')

// 单实例（截图模式例外：不抢正在运行的实例，方便随时出图）
if (!CAPTURE && !app.requestSingleInstanceLock()) {
  app.quit()
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'aura',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true }
  }
])

const overlayWins = new Map() // key -> win
const winKey = new Map() // webContents.id -> key
let settingsWin = null
let rebuildTimer = null
let recentFiles = null
let recovery = null
let recoveryTicker = null
let recoveryListeners = []
let gpuTimer = null
let dwmWatcher = null
let recoveringOverlays = false
let overlaysHidden = false
let quitting = false

const playback = {
  index: 0,
  playing: false,
  time: 0,
  duration: 0,
  trackId: null
}

/* ------------------------------------------------------------------ 工具 */

/** 线上封面地址：本地缓存丢了 / 被清理时，卡片还能直接联网拿到海报 */
function remoteCover (g) {
  if (g.coverRemote) return g.coverRemote
  const m = /steam:\/\/rungameid\/(\d+)/.exec(g.target || '')
  if (m) return 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + m[1] + '/library_600x900.jpg'
  return ''
}

function toUrl (p) {
  if (!p) return ''
  const abs = p.replace(/\\/g, '/')
  if (!/^[a-zA-Z]:\//.test(abs)) return ''
  // 封面 / 壁纸文件被删掉或还没下完时别给渲染进程一个必然 404 的地址，
  // 让它退回文字色块，而不是一块黑
  try {
    if (!fs.existsSync(abs)) return ''
  } catch {
    return ''
  }
  return 'aura://local/' + encodeURI(abs)
}

/* 显示器的配置键必须跨重启稳定：Windows 上 display.id 是枚举时分配的，
   重启后可能变，导致按屏存的设置（主屏隐藏等）对不上号而全部回默认。
   EDID 是显示器硬件身份（厂商/型号/序列号），拔插、重启都不变，
   用它做主键；拿不到 EDID 的极少数情况退回旧的 display.id。 */
const crypto = require('node:crypto')
const displayKeyCache = new Map() // display.id -> 稳定 key（buildOverlays 时填充）

function edidKeyOf (display) {
  const e = display.edid
  if (!e) return null
  const raw = [e.manufacturer, e.productCode, e.serialNumber, e.yearOfManufacture]
    .map((x) => (x == null ? '' : String(x))).join('|')
  if (!raw.replace(/\|/g, '')) return null
  return 'e_' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 10)
}

/** 给当前所有显示器分配稳定 key（同一批次内保证唯一、所有调用点一致） */
function assignDisplayKeys (displays) {
  const used = new Map()
  displayKeyCache.clear()
  const sorted = [...displays].sort((a, b) => (a.bounds.x - b.bounds.x) || (a.bounds.y - b.bounds.y))
  for (const d of sorted) {
    // 0.4.2：EDID → 几何 → id 三级回落（id 会漂，只当最后一根稻草）
    let key = edidKeyOf(d) || geoKeyOf(d) || 'd' + d.id
    const n = used.get(key) || 0
    used.set(key, n + 1)
    if (n > 0) key += '_' + n // 两台完全同型号同序列号的显示器才走这里
    displayKeyCache.set(d.id, key)
  }
}

/**
 * 几何键：位置 + 尺寸。
 *
 * 0.4.2 起作为「EDID 拿不到时的主力键」——实测这台机器上 Electron 的 `display.edid`
 * **一个都拿不到**（日志：两块屏全是 `edid=(无)`），所以老逻辑一路回落到 `'d' + display.id`。
 * 而 display.id 是会漂的：配置里已经攒出 5 个 `d<id>` 键（d1769019912 / d1624076786 /
 * d4035016972 / d2595949311 / d742434089），只有 2 块屏，剩下 3 个全是历史漂移的孤儿。
 *
 * 漂移的后果不是「配置丢」，而是**主屏多出一份默认配置**：
 * id 一变 → 新键 → ensureDisplay 用 DEFAULT_DISPLAY（其中 ui.enabled 默认 **true**）→
 * 主屏（他明明关掉了）自己把界面建出来 ⇒ 表现就是「小窗口又回到主屏了」。
 *
 * 屏幕摆在哪是用户真实且稳定的事实（主屏 x=0、左侧副屏 x=-2560），比 id 可靠得多。
 */
function geoKeyOf (display) {
  const b = display && display.bounds
  if (!b) return null
  return 'g' + b.x + '_' + b.y + '_' + b.width + 'x' + b.height
}

function displayKey (display) {
  if (displayKeyCache.has(display.id)) return displayKeyCache.get(display.id)
  return edidKeyOf(display) || geoKeyOf(display) || 'd' + display.id
}

/**
 * 老配置的键是 display.id（跨重启不稳定）。启动时对不上号的屏幕，
 * 按上一次记录的分辨率/几何信息找回旧配置条目并搬到新键下。
 *
 * 0.4.2：**这里原来是「重启后小窗口又跑回主屏」的根因**。
 *   `lastBounds` 只存了 { w, h }，而用户三块屏分辨率完全相同（2560×1440 ×3），
 *   签名一样 → free.find() 捞到哪条算哪条，于是副屏的配置被搬到别块屏，
 *   主屏反倒继承了「副屏」的设置；下一轮再漂一次，配置里就攒出 5 个对不上号的键。
 *   现在：记录并优先精确匹配全几何 (x,y,w,h)；退到同分辨率时**只在候选唯一时**才搬，
 *   有歧义就不动（宁可这块屏用默认值，也不要把别人的设置搬过来）。
 */
function reconcileDisplayKeys () {
  const cfg = store.get()
  const displays = screen.getAllDisplays()
  const curKeys = new Set(displays.map((d) => displayKey(d)))
  const free = Object.keys(cfg.displays).filter((k) => !curKeys.has(k))
  if (!free.length) return
  let moved = 0
  const sigOf = (b) => (b ? b.w + 'x' + b.h + '@' + b.x + ',' + b.y : '')
  for (const d of displays) {
    const key = displayKey(d)
    if (cfg.displays[key]) continue
    const b = d.bounds
    const full = b.width + 'x' + b.height + '@' + b.x + ',' + b.y
    // ① 全几何精确匹配（0.4.2 起 lastBounds 带 x/y）
    let hit = free.find((k) => {
      const lb = cfg.displays[k] && cfg.displays[k].lastBounds
      return lb && lb.x != null && sigOf(lb) === full
    })
    // ② 退到分辨率匹配，但只在候选唯一时才搬——三块同分辨率屏就是在这里出的事
    if (!hit) {
      const cands = free.filter((k) => {
        const lb = cfg.displays[k] && cfg.displays[k].lastBounds
        return lb && (lb.w + 'x' + lb.h) === (b.width + 'x' + b.height)
      })
      if (cands.length === 1) hit = cands[0]
      else if (cands.length > 1) {
        log('[display] ' + full + ' 命中 ' + cands.length + ' 个同分辨率候选，无法判定是哪块 → 不迁移（避免把副屏设置搬到主屏）')
      }
    }
    if (hit) {
      cfg.displays[key] = cfg.displays[hit]
      delete cfg.displays[hit]
      free.splice(free.indexOf(hit), 1)
      moved++
      log('[display] 配置迁移 ' + hit + ' → ' + key + '（' + full + '）')
    }
  }
  if (moved) {
    store.save()
    log('[display] 按几何信息迁移了 ' + moved + ' 个屏幕配置')
  }
}

function primaryKey () {
  const p = screen.getPrimaryDisplay()
  return displayKey(p)
}

/** 「主」屏 = 真的建了界面、且最靠左上的那块屏。
 *  不能直接用 primaryKey()：用户完全可以把卡片条放在副屏（主屏让给游戏 / 浏览器），
 *  这时窗口 key 永远不等于主屏 key → isOwner 恒 false，
 *  结果是手柄轮询整段被跳过（按手柄毫无反应）、音乐也不在这块屏播。 */
function ownerKey () {
  const keys = [...overlayWins.keys()].filter((k) => k !== 'demo')
  if (!keys.length) return primaryKey()
  let best = keys[0]
  let bestScore = Infinity
  for (const d of screen.getAllDisplays()) {
    const k = displayKey(d)
    if (!keys.includes(k)) continue
    const score = d.bounds.y * 100000 + d.bounds.x
    if (score < bestScore) { bestScore = score; best = k }
  }
  return best
}

/** 手柄归属屏：鼠标所在的那块屏。多屏时只让一块屏处理手柄，
 *  否则一次按键会被两个窗口各执行一遍（启动两次、翻两格）。 */
function padHostKey () {
  try {
    const pt = screen.getCursorScreenPoint()
    const k = displayKey(screen.getDisplayNearestPoint(pt))
    if (overlayWins.has(k)) return k
  } catch {}
  return ownerKey()
}

let lastPadHost = ''
function tickPadHost () {
  const k = padHostKey()
  if (k === lastPadHost) return
  lastPadHost = k
  broadcast('overlay:pad-host', k)
  log('[pad] 手柄归属屏 → ' + k)
}

function getTrack () {
  const cfg = store.get().global
  if (cfg.musicSource === 'smtc') {
    const live = smtc.snapshot()
    if (!live.active || !live.title) return null
    return {
      id: 'smtc',
      title: live.title,
      artist: live.artist,
      album: live.album,
      cover: live.cover,
      duration: live.duration,
      path: '',
      url: '',
      lyrics: '',
      live: true,
      appId: live.appId
    }
  }
  const { tracks } = cfg
  if (!tracks.length) return DEMO ? DEMO_TRACK : null
  const i = Math.min(Math.max(playback.index, 0), tracks.length - 1)
  return tracks[i]
}

/* 本地曲目：同目录 .lrc 优先，没有就联网找一份（找到后重推一次配置） */
const localLyricCache = new Map() // track.id -> { text, lines }

function localLyricFor (track) {
  if (!track) return { text: '', lines: [] }
  const own = String(track.lyrics || '').trim()
  if (own) return { text: own, lines: library.parseLrc(own) }
  const hit = localLyricCache.get(track.id)
  if (hit) return hit
  if (!lyricBusy.has('t:' + track.id)) {
    lyricBusy.add('t:' + track.id)
    lyrics
      .getLyrics({ title: track.title, artist: track.artist, duration: track.duration })
      .then((text) => {
        const pack = { text: text || '', lines: library.parseLrc(text || '') }
        localLyricCache.set(track.id, pack)
        if (pack.lines.length) refreshAllOverlays()
      })
      .catch(() => {})
      .finally(() => lyricBusy.delete('t:' + track.id))
  }
  return { text: '', lines: [] }
}

/** 组装给渲染进程的载荷（路径统一转成 aura:// URL） */
function payloadForKey (key) {
  const cfg = store.get()
  const display = key === 'demo'
    ? { id: 'demo', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1, primary: true }
    : (screen.getAllDisplays().find((d) => displayKey(d) === key) || screen.getPrimaryDisplay())

  let dcfg = store.displayCfg(key)
  const lib = cfg.global.library

  // 跟随主屏：只镜像壁纸，界面开关与缩放任然独立
  const pk = primaryKey()
  if (key !== 'demo' && key !== pk && dcfg.followPrimary && store.get().displays[pk]) {
    const p = store.get().displays[pk]
    dcfg = { ...dcfg, wallpaper: p.wallpaper }
  }

  // 顺序：用户拖过就完全按拖出来的顺序（global.gameOrder），
  // 没拖过才按「最近玩过的在前」（PS5 也是这个逻辑）
  const userOrder = Array.isArray(cfg.global.gameOrder) ? cfg.global.gameOrder : []
  const ordered = lib.map((g, i) => ({ g, i }))
  if (userOrder.length) {
    const pos = new Map(userOrder.map((id, i) => [id, i]))
    ordered.sort((a, b) => {
      const pa = pos.has(a.g.id) ? pos.get(a.g.id) : Infinity
      const pb = pos.has(b.g.id) ? pos.get(b.g.id) : Infinity
      if (pa !== pb) return pa - pb
      return a.i - b.i
    })
  } else {
    ordered.sort((a, b) => ((b.g.playedAt || 0) - (a.g.playedAt || 0)) || (a.i - b.i))
  }
  const orderedGames = ordered.map((x) => x.g)


  const track = getTrack()
  const lyricPack = track && !track.live ? localLyricFor(track) : null
  const lyrics = lyricPack ? lyricPack.text : ''
  const liveSnap = track && track.live ? smtc.snapshot() : null

  return {
    key,
    screen: {
      width: display.bounds.width,
      height: display.bounds.height,
      scaleFactor: display.scaleFactor,
      primary: !!display.primary,
      label: display.label || ''
    },
    demo: DEMO && !cfg.global.tracks.length,
    cfg: { ...dcfg, wallpaper: { ...dcfg.wallpaper, url: toUrl(dcfg.wallpaper.path) } },
    musicSource: cfg.global.musicSource,
    library: orderedGames.map((g) => ({
      ...g,
      coverUrl: toUrl(g.cover),
      coverRemote: remoteCover(g),
      iconUrl: toUrl(g.icon)
    })),
    gameOrder: userOrder,
    track: track
      ? {
          ...track,
          coverUrl: toUrl(track.cover),
          url: toUrl(track.path),
          lyrics,
          lyricLines: lyricPack ? lyricPack.lines : []
        }
      : null,
    tracks: cfg.global.tracks.length,
    playback: liveSnap
      ? { time: liveSnap.position, duration: liveSnap.duration, playing: liveSnap.playing, trackId: 'smtc' }
      : { ...playback, trackId: track ? track.id : null },
    isOwner: key === ownerKey() || key === 'demo',
    padHost: padHostKey(),
    widgets: cfg.global.widgetIds || [],
    recentFiles: recentSnapshotFor(key)
  }
}

function broadcast (channel, data, exceptId = null) {
  for (const [, win] of overlayWins) {
    if (win.isDestroyed()) continue
    if (exceptId && win.webContents.id === exceptId) continue
    win.webContents.send(channel, data)
  }
}

/* ------------------------------------------------------ Recently added files */

function emptyRecentSnapshot () {
  return { enabled: false, items: [], sources: [], scanning: false, error: '' }
}

function recentSnapshotFor (key) {
  if (!recentFiles || store.displayCfg(key).ui.showRecentFiles === false) return emptyRecentSnapshot()
  return recentFiles.snapshot()
}

function syncRecentFiles () {
  if (CAPTURE || !app.isReady()) return
  try {
    if (!recentFiles) {
      recentFiles = createRecentFiles({
        roots: [
          { id: 'desktop', label: '桌面', path: app.getPath('desktop') },
          { id: 'downloads', label: '下载', path: app.getPath('downloads') }
        ],
        shell,
        statePath: path.join(app.getPath('userData'), 'recent-files-index.json'),
        onChange: () => {
          for (const [key, win] of overlayWins) {
            if (win.isDestroyed() || win.webContents.isDestroyed()) continue
            try { win.webContents.send('recent-files:changed', recentSnapshotFor(key)) } catch {}
          }
        }
      })
    }
    const enabled = [...overlayWins.keys()].some(key => {
      const ui = store.displayCfg(key).ui
      return ui.enabled !== false && ui.showRecentFiles !== false
    })
    recentFiles.setEnabled(enabled)
  } catch (error) {
    log('[recent-files] 初始化失败:', error && error.message)
  }
}

function recentCallerEnabled (event) {
  const key = winKey.get(event.sender.id)
  return !!key && !!recentFiles && store.displayCfg(key).ui.showRecentFiles !== false
}

/* ------------------------------------------------------- 直播歌曲（SMTC） */

let lastCoverKey = ''

/* 当前在播歌曲的歌词。SMTC 只给标题歌手，歌词得自己按名字去网上找，
   找到之前先用空的，找到后再推一次，界面就滚起来了。 */
const liveLyric = { key: '', text: '', lines: [] }
const lyricBusy = new Set()

function trackLyricKey (t) {
  return String((t && t.artist) || '') + '|' + String((t && t.title) || '')
}

function liveTrackPayload () {
  const t = getTrack()
  if (!t) return null
  const ok = trackLyricKey(t) === liveLyric.key
  return {
    ...t,
    coverUrl: toUrl(t.cover),
    lyrics: ok ? liveLyric.text : '',
    lyricLines: ok ? liveLyric.lines : []
  }
}

/** 切歌了就异步去网上找歌词，找到后把 payload 重新推一遍 */
function maybeLookupLyrics (live) {
  if (!live || !live.active || !live.title) return
  const key = trackLyricKey(live)
  if (key === liveLyric.key || lyricBusy.has('s:' + key)) return
  lyricBusy.add('s:' + key)
  lyrics
    .getLyrics({ title: live.title, artist: live.artist, duration: live.duration })
    .then((text) => {
      liveLyric.key = key
      liveLyric.text = text || ''
      liveLyric.lines = library.parseLrc(liveLyric.text)
      // 只有还在放这首才值得重推
      if (trackLyricKey(getTrack() || {}) === key) pushLiveState()
    })
    .catch(() => {})
    .finally(() => lyricBusy.delete('s:' + key))
}

function pushLiveState () {
  const live = smtc.snapshot()
  maybeLookupLyrics(live)
  const payload = {
    track: liveTrackPayload(),
    playback: {
      time: live.position,
      duration: live.duration,
      playing: live.playing,
      trackId: live.active ? 'smtc' : null
    }
  }
  broadcast('smtc:state', payload)
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('smtc:state', payload)
}

async function maybeLookupCover (live) {
  if (!live.active || live.cover || !live.title) return
  const key = live.title + '|' + live.artist
  if (key === lastCoverKey) return
  lastCoverKey = key
  const file = await covers.onlineCover(live.title, live.artist)
  if (file && smtc.isRunning()) {
    smtc.setCover(file)
    pushLiveState()
  }
}

function onSmtcState (live) {
  if (store.get().global.musicSource !== 'smtc') return
  pushLiveState()
  if (live.active) maybeLookupCover(live)
}

function applyMusicSource () {
  const src = store.get().global.musicSource
  if (src === 'smtc') smtc.start(onSmtcState)
  else {
    smtc.stop()
    refreshAllOverlays()
  }
}

/** 把扫描到的游戏合并进资源库，并追加到主屏两侧 */
function mergeGames (games) {
  const cfg = store.get()
  const byId = new Set(cfg.global.library.map((g) => g.id))
  const byTarget = new Set(cfg.global.library.map((g) => String(g.target || '').toLowerCase()))
  const added = []
  for (const g of games) {
    const t = String(g.target || '').toLowerCase()
    if (byId.has(g.id) || (t && byTarget.has(t))) continue
    cfg.global.library.push(g)
    byId.add(g.id)
    if (t) byTarget.add(t)
    added.push(g)
  }
  store.save()
  refreshAllOverlays()
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:refresh')
  // 新加进来的程序先抠图标；紧接着试一轮 Steam / Epic 封面匹配，
  // 命中就直接用官方海报，不用等下一次启动
  if (added.length) {
    setTimeout(() => autoFillIcons(), 200)
    setTimeout(() => autoFillCovers(), 1400)
  }
  return added.length
}

/* ------------------------------------------------------------ 覆盖层窗口 */

function createOverlay (key, display, opts = {}) {
  if (overlayWins.has(key)) return overlayWins.get(key)

  const b = display.bounds
  const showOnReady = opts.show !== false
  const win = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: CAPTURE ? 1600 : b.width,
    height: CAPTURE ? 900 : b.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    acceptFirstMouse: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/overlay.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      webSecurity: true
    }
  })

  const wcId = win.webContents.id
  winKey.set(wcId, key)
  overlayWins.set(key, win)

  win.loadFile(path.join(__dirname, '../renderer/overlay/index.html'), {
    query: { key, capture: CAPTURE ? '1' : '' }
  })

  // 诊断全链路：overlay 渲染层的日志/报错必须留痕（桌面层曾因无转发成盲区，
  // pet.js 语法错误导致整层空白都查不到）
  {
    const owc = win.webContents
    const short = (u) => String(u || '').split('/').pop()
    owc.on('console-message', (_e, level, message, line, sourceId) => {
      if (level >= 1) log('[overlay] 渲染层:', message, '@', short(sourceId) + ':' + line)
    })
    owc.on('did-fail-load', (_e, code, desc, url) => log('[overlay] 加载失败', code, desc, url))
    owc.on('preload-error', (_e, p, err) => log('[overlay] preload 报错:', p, err && err.message))
    owc.on('render-process-gone', (_e, details) => {
      if (quitting || recoveringOverlays || overlayWins.get(key) !== win) return
      log('[overlay] 渲染进程退出 key=' + key + ' reason=' + details.reason + ' exit=' + details.exitCode)
      triggerOverlayRecovery('renderer-gone:' + details.reason, 700, { key, exitCode: details.exitCode })
    })
  }

  win.once('ready-to-show', () => {
    if (showOnReady && !overlaysHidden) win.showInactive()
    win.setIgnoreMouseEvents(true, { forward: true })
    win.setAlwaysOnTop(!!store.get().global.alwaysOnTop)
    if (CAPTURE) win.setAlwaysOnTop(true, 'screen-saver')
  })

  win.on('closed', () => {
    if (overlayWins.get(key) === win) overlayWins.delete(key)
    winKey.delete(wcId)
  })

  // 用户按 Win+D 显示桌面时，把覆盖层重新叫到桌面之上
  win.on('blur', () => {
    if (!win.isDestroyed() && win.isVisible()) {
      setTimeout(() => {
        if (!win.isDestroyed() && !win.isFocused()) win.setSkipTaskbar(true)
      }, 50)
    }
  })

  return win
}

/* v4 及以前只有一个「只在主屏显示」的总开关。现在改成每屏独立开关，
   这里把老配置换算过去：原来被这个开关藏掉的副屏，标记为本屏不显示。 */
function migratePrimaryOnly () {
  const cfg = store.get()
  if (!cfg.global.primaryOnly) return
  const pKey = primaryKey()
  for (const [key, d] of Object.entries(cfg.displays)) {
    if (key === pKey || !d || !d.ui) continue
    d.ui.enabled = false
  }
  cfg.global.primaryOnly = false
  store.save()
  console.log('[migrate] 「只在主屏显示」已拆成每屏开关')
}

function buildOverlays () {
  const displays = screen.getAllDisplays()
  assignDisplayKeys(displays)
  reconcileDisplayKeys()
  const pKey = primaryKey()
  const present = new Set()
  const edgeSpecs = []
  /* 0.4.2 启动屏况自检：把「每块屏认成了哪个键、有没有 EDID、几何是多少」一次打全。
     不打印这些，配置里攒出 5 个对不上号的键也没人看得出来（实测：两块 2560×1440，
     全是 d<id> 键、没有一个 e_ 键 —— 说明 EDID 一直没拿到，只能靠 id，而 id 会漂）。 */
  try {
    log('[display] 本次启动识别到 ' + displays.length + ' 块屏：')
    for (const d of displays) {
      log('[display]   屏 key=' + displayKey(d) +
        ' | id=' + d.id +
        ' | edid=' + (edidKeyOf(d) || '(无)') +
        ' | bounds=' + d.bounds.x + ',' + d.bounds.y + ' ' + d.bounds.width + 'x' + d.bounds.height +
        ' | scale=' + d.scaleFactor +
        ' | primary=' + (d.id === screen.getPrimaryDisplay().id) +
        ' | 配置=' + (store.get().displays[displayKey(d)] ? '有' : '无（将新建默认值）'))
    }
    const cfgKeys = Object.keys(store.get().displays)
    log('[display] 配置里现存 ' + cfgKeys.length + ' 个键：' +
      cfgKeys.map((k) => k + (store.get().displays[k] && store.get().displays[k].lastBounds
        ? '(' + store.get().displays[k].lastBounds.w + 'x' + store.get().displays[k].lastBounds.h + ')'
        : '(无几何)')).join(' '))
  } catch (e) { log('[display] 屏况自检失败: ' + (e && e.message)) }

  for (const d of displays) {
    const key = displayKey(d)
    const cfg = store.ensureDisplay(key, { primary: key === pKey, primaryKey: pKey })
    // 记录几何信息，供 EDID 变化（换线/换口）后按几何找回配置
    // 0.4.2：必须连 x/y 一起记——只记 w×h 时，三块同分辨率屏的签名完全一样，
    // 迁移会把配置搬到错误的屏上（「重启后又回到主屏」就是这么来的）
    const lb = { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height }
    const old = cfg.lastBounds
    if (!old || old.w !== lb.w || old.h !== lb.h || old.x !== lb.x || old.y !== lb.y) {
      cfg.lastBounds = lb
      store.save()
    }
    // 每屏独立开关：关掉的那块屏不建窗口，连透明覆盖层都没有
    if (cfg.ui && cfg.ui.enabled === false) continue
    present.add(key)
    createOverlay(key, d)
    // 边缘任务条：每屏独立开关（ui.edgeBar，默认开）
    if (!cfg.ui || cfg.ui.edgeBar !== false) {
      edgeSpecs.push({ id: key, display: { bounds: d.bounds } })
    }
  }

  for (const [key, win] of [...overlayWins]) {
    if (!present.has(key)) {
      if (!win.isDestroyed()) win.destroy()
      overlayWins.delete(key)
    }
  }

  edgebar.sync(edgeSpecs)
  syncBounds()
  syncRecentFiles()
}

function syncBounds () {
  for (const [key, win] of overlayWins) {
    if (key === 'demo' || win.isDestroyed()) continue
    const d = screen.getAllDisplays().find((x) => displayKey(x) === key)
    if (!d) continue
    win.setBounds(d.bounds)
  }
}

function refreshAllOverlays () {
  for (const [, win] of overlayWins) {
    if (win.isDestroyed()) continue
    win.webContents.send('overlay:config', payloadForKey(winKey.get(win.webContents.id)))
  }
}

/* ------------------------------------------------------- 透明层故障恢复 */

/** 卡死、GPU 复位或 DWM 重启后，透明窗口的旧表面可能永久合成成黑底。
 *  reload 只换页面不换原生窗口；直接销毁并重新创建 BrowserWindow，
 *  让 DWM/DirectComposition 重新分配透明表面。 */
function rebuildOverlaysForRecovery (info) {
  if (quitting || recoveringOverlays) return
  const before = []
  for (const [key, win] of overlayWins) {
    if (win.isDestroyed()) continue
    before.push(key + ':' + win.webContents.id)
  }
  recoveringOverlays = true
  try {
    for (const [key, win] of [...overlayWins]) {
      if (overlayWins.get(key) === win) overlayWins.delete(key)
      if (!win.isDestroyed()) win.destroy()
    }
    buildOverlays()
  } catch (error) {
    log('[recovery] rebuild failed: ' + String(error && (error.stack || error.message) || error))
  } finally {
    recoveringOverlays = false
  }
  refreshTrayMenu()
  const after = [...overlayWins].map(([key, win]) => {
    let id = 'destroyed'
    try { if (!win.isDestroyed()) id = win.webContents.id } catch {}
    return key + ':' + id
  })
  log('[recovery] overlays rebuilt reasons=' + info.reasons.join('+') +
    ' visible=' + !overlaysHidden +
    ' before=[' + before.join(',') + '] after=[' + after.join(',') + ']')
}

function triggerOverlayRecovery (reason, delay, detail = null) {
  if (quitting || !recovery) return
  recovery.trigger(reason, delay, detail)
}

function startRecoveryWatch () {
  if (recovery) return
  recovery = createRecoveryController({ recover: rebuildOverlaysForRecovery, log })
  // Monotonic interval: after a hard system freeze the first tick sees the
  // whole pause as a gap, even when Windows emits no power resume event.
  recoveryTicker = setInterval(() => recovery.tick(), 1000)
  if (recoveryTicker.unref) recoveryTicker.unref()

  const onSuspend = () => log('[recovery] system suspend')
  const onResume = () => {
    log('[recovery] system resume')
    triggerOverlayRecovery('system-resume', 1200)
  }
  powerMonitor.on('suspend', onSuspend)
  powerMonitor.on('resume', onResume)
  recoveryListeners = [['suspend', onSuspend], ['resume', onResume]]

  if (process.platform === 'win32') {
    dwmWatcher = createDwmWatcher({
      log,
      onChange: ({ previous, current }) => triggerOverlayRecovery('dwm-restart', 1000, { previous, current })
    })
    dwmWatcher.start()
  }
  log('[recovery] transparency watchdog started (stall=8000ms)')
}

/* -------------------------------------------------------------- 设置窗口 */

function openSettings () {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show()
    settingsWin.focus()
    return settingsWin
  }
  settingsWin = new BrowserWindow({
    width: 1080,
    height: 740,
    minWidth: 900,
    minHeight: 620,
    frame: false,
    backgroundColor: appearance.snapshot().dark ? '#191919' : '#f3f3f3',
    show: false,
    title: 'AuraDesk 设置',
    icon: path.join(__dirname, 'resources', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/settings.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  settingsWin.loadFile(path.join(__dirname, '../renderer/settings/index.html'))
  settingsWin.once('ready-to-show', () => settingsWin.show())
  settingsWin.on('closed', () => { settingsWin = null })
  return settingsWin
}

function displayList () {
  const pKey = primaryKey()
  return screen.getAllDisplays()
    .sort((a, b) => (a.bounds.x - b.bounds.x) || (a.bounds.y - b.bounds.y))
    .map((d, i) => {
      const key = displayKey(d)
      const cfg = store.ensureDisplay(key, { primary: key === pKey, primaryKey: pKey })
      return {
        key,
        index: i + 1,
        label: cfg.label || (key === pKey ? '主屏' : `显示器 ${i + 1}`),
        primary: key === pKey,
        width: d.bounds.width,
        height: d.bounds.height,
        x: d.bounds.x,
        y: d.bounds.y,
        scaleFactor: d.scaleFactor,
        cfg: { ...cfg, wallpaper: { ...cfg.wallpaper, url: toUrl(cfg.wallpaper.path) } }
      }
    })
}

/* ------------------------------------------------------------------ 启动 */

const pendingLaunches = new Map()

function launchGame (id) {
  if (pendingLaunches.has(id)) return pendingLaunches.get(id)
  const pending = performLaunch(id).finally(() => pendingLaunches.delete(id))
  pendingLaunches.set(id, pending)
  return pending
}

async function performLaunch (id) {
  const g = store.get().global.library.find((x) => x.id === id)
  log('[launch] id=' + id + ' →', g ? (g.name + ' target=' + (g.target || '') + ' kind=' + g.kind) : '（卡片不存在）')
  if (!g) return { ok: false, message: '卡片不存在' }
  try {
    if (g.kind === 'url') {
      await shell.openExternal(g.target)
    } else {
      let target = g.target
      if (g.kind === 'lnk' && !fs.existsSync(target)) {
        if (g.exe && fs.existsSync(g.exe)) target = g.exe
        else return { ok: false, message: '快捷方式已失效：' + g.name }
      }
      if (!target || !fs.existsSync(target)) return { ok: false, message: '文件不存在：' + (target || g.name) }
      // Electron resolves openPath with an error string when Windows fails to open it.
      const error = await shell.openPath(target)
      if (error) return { ok: false, message: '启动失败：' + error }
    }
    g.playedAt = Date.now()
    store.save()
    return { ok: true }
  } catch (err) {
    return { ok: false, message: (err && err.message) || '启动失败，请重试' }
  }
}

/* ---------------------------------------------------------------- 托盘 */

let tray = null

function toggleOverlays () {
  const shouldHide = !overlaysHidden
  for (const [, w] of overlayWins) {
    if (w.isDestroyed()) continue
    if (shouldHide) w.hide()
    else w.showInactive()
  }
  overlaysHidden = shouldHide
  refreshTrayMenu()
  return !shouldHide
}

function refreshTrayMenu () {
  if (!tray || tray.isDestroyed()) return
  const g = store.get().global
  const visible = !overlaysHidden && [...overlayWins.values()].some((w) => !w.isDestroyed())
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开设置…', accelerator: g.hotkeySettings || undefined, click: () => openSettings() },
    { label: visible ? '隐藏桌面层' : '显示桌面层', accelerator: g.hotkeyToggle || undefined, click: toggleOverlays },
    {
      // 桌面歌词全局快捷开关：任一块屏开着就算「开」，点一下全部屏一起关/开
      // （每屏独立开关在 设置 → 选屏幕 → 桌面层 → 歌词）。遍历配置里的所有屏，
      // 不只 overlay 窗口——被整屏关掉（ui.enabled=false）的屏配置也要一起翻
      label: '桌面歌词',
      type: 'checkbox',
      checked: Object.keys(store.get().displays).some((key) => store.displayCfg(key).ui.showLyrics !== false),
      click: (item) => {
        const keys = new Set([...Object.keys(store.get().displays), ...overlayWins.keys()])
        for (const key of keys) store.patchDisplay(key, { ui: { showLyrics: item.checked } })
        refreshAllOverlays()
        refreshTrayMenu()
      }
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: !!g.autoLaunch,
      click: (item) => {
        store.patchGlobal({ autoLaunch: item.checked })
        try {
          app.setLoginItemSettings({ openAtLogin: item.checked, path: process.execPath, args: ['--silent'] })
        } catch {}
        refreshTrayMenu()
      }
    },
    { label: '打开配置目录', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    {
      label: '退出 AuraDesk',
      click: () => {
        store.flush()
        app.quit()
      }
    }
  ]))
}

function createTray () {
  if (tray && !tray.isDestroyed()) return
  try {
    const dir = path.join(__dirname, 'resources')
    let img = nativeImage.createFromPath(path.join(dir, 'tray-32.png'))
    if (img.isEmpty()) img = nativeImage.createFromPath(path.join(dir, 'tray-64.png'))
    tray = new Tray(img)
    tray.setToolTip('AuraDesk · 桌面层')
    tray.on('click', () => openSettings())
    tray.on('double-click', () => openSettings())
    refreshTrayMenu()
  } catch (err) {
    console.warn('[tray] 创建失败', err)
    tray = null
  }
}

function registerShortcuts () {
  globalShortcut.unregisterAll()
  const g = store.get().global
  try {
    if (g.hotkeyToggle) globalShortcut.register(g.hotkeyToggle, toggleOverlays)
    if (g.hotkeySettings) globalShortcut.register(g.hotkeySettings, openSettings)
  } catch (err) {
    console.warn('[hotkey] 注册失败', err)
  }
  refreshTrayMenu()
}

// Windows 原生遮挡计算会把置底/透明/穿透窗口判定为「被遮挡」而暂停其合成帧，
// 桌宠等常驻透明窗口的 rAF/渲染会被冻结在第一帧。禁用该特性才能让画面持续刷新
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
// 同类问题第二层：窗口被判遮挡后 renderer 会整体被挂起（上屏停住）。
// 实测 renderer 在产帧（canvas 位图在变）但屏幕不动，必须再禁掉这个
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// 同类问题第三层：renderer 进程整体「后台化」降级（timer/rAF/合成全被节流）。
// 0.3.25 心跳证实：动画时间在涨、GL 在画，但屏幕冻结在第一帧 → renderer 呈现被节流
app.commandLine.appendSwitch('disable-renderer-backgrounding')
// 2D canvas 走 CPU 光栅化：本机 GPU 合成对透明窗口中的 canvas 纹理层有 bug
// （角色区域灰框/薄纱，内容位图实测干净）。canvas 变软件位图后合成路径不同可绕开；
// 桌宠画布仅 300x520，CPU 光栅化无压力。注意：不可用 disable-gpu-compositing
// （0.3.20 实测会把透明窗口整体变灰）
app.commandLine.appendSwitch('disable-accelerated-2d-canvas')
// 注意：不要加 disable-gpu-compositing——软件合成会把透明窗口底色变灰
// （0.3.20 实测翻车）。桌宠已改为渲染进 overlay 窗口，不再依赖独立透明小窗口

app.whenReady().then(() => {
  appearance.start((senderId) => {
    const key = winKey.get(senderId) || edgebar.keyForContents(senderId)
    return key ? store.displayCfg(key).ui.panelOpacity : undefined
  })
  // 常驻透明桌面层依赖持续合成上屏：阻止系统/Chromium 出于节能挂起渲染
  try {
    const psbId = powerSaveBlocker.start('prevent-app-suspension')
    log('[boot] powerSaveBlocker prevent-app-suspension started, id=' + psbId)
  } catch (e) { log('[boot] powerSaveBlocker 启动失败: ' + e.message) }
  protocol.handle('aura', async (request) => {
    const u = new URL(request.url)
    const abs = decodeURIComponent(u.pathname.replace(/^\//, ''))
    const res = await net.fetch(pathToFileURL(abs).toString())
    // spine 贴图走 Image + crossOrigin=anonymous，Chromium 要求 CORS 头，否则 Couldn't load image
    const headers = new Headers({ 'access-control-allow-origin': '*' })
    const ct = res.headers.get('content-type')
    if (ct) headers.set('content-type', ct)
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  })

  if (CAPTURE) return runCapture()

  log('[boot] 显示器: ' + JSON.stringify(screen.getAllDisplays().map((d) => ({ w: d.bounds.width, h: d.bounds.height, primary: d.id === screen.getPrimaryDisplay().id }))))
  migratePrimaryOnly()
  buildOverlays()
  // 手柄归属屏：鼠标挪到哪块屏，手柄就归那块屏的窗口处理（多屏不能同时处理，
  // 否则按一次 A 会启动两次）。渲染层 mousemove 会即时上报，这里只做兜底轮询。
  tickPadHost()
  setInterval(tickPadHost, 800)
  /** 向所有覆盖层 + 边缘任务条广播（伴侣工具执行结果也要发给卡片刷新状态） */
  const broadcastAll = (ch, data) => {
    for (const [, w] of overlayWins) {
      if (!w.isDestroyed()) w.webContents.send(ch, data)
    }
    edgebar.send(ch, data)
  }
  taskbar.registerIpc()
  taskbar.setDeps({ broadcastAll })
  taskbar.start()
  edgebar.registerIpc()
  // v0.4.1：桌宠/AI 全部移除（AI 对话与桌面角色已由 Ryza Assistant 承担）
  registerShortcuts()
  createTray()
  applyMusicSource()
  startRecoveryWatch()
  startGpuWatchdog()

  screen.on('display-added', () => triggerOverlayRecovery('display-added', 700))
  screen.on('display-removed', () => triggerOverlayRecovery('display-removed', 700))
  screen.on('display-metrics-changed', () => triggerOverlayRecovery('display-metrics-changed', 700))

  if (!store.get().global.tracks.length && !fs.existsSync(path.join(app.getPath('userData'), 'config.json'))) {
    setTimeout(() => { if (!settingsWin) openSettings() }, 1200)
  }

  // 缓存目录被清理 / 换机器之后，封面路径还在但文件没了，桌面就只剩色块。
  // 启动后静默补一次，不用用户自己去设置里点按钮。
  setTimeout(() => autoFillCovers(), 4000)
  // 本地程序的图标更快也更便宜（纯本地 shell 调用），先补图标再补封面
  setTimeout(() => autoFillIcons(), 1200)
  }).catch((err) => {
    // whenReady 流程里任何一步抛异常都必须留痕——否则整个桌面层静默消失
    log('[boot] 启动流程异常:', err && (err.stack || err.message))
  })

/* ---- GPU 异常治理 ----
   开机自启动时 GPU 进程经常还没就绪甚至先崩一次，透明窗口一旦在
   GPU 不可用状态下渲染就会变成一块不透明白底；运行中显卡复位也可能
   留下永久黑底。GPU 重启完成后、以及 GPU 状态从不可用恢复可用时，
   直接重建覆盖层窗口（只 reload 会保留已经损坏的原生透明表面）。 */
let gpuWasBad = false

function startGpuWatchdog () {
  // GPU 进程崩溃：等它自己重启完再重建透明窗口
  app.on('child-process-gone', (_e, details) => {
    if (String(details.type).toUpperCase() !== 'GPU') return
    log('[gpu] process gone reason=' + details.reason + ' exit=' + details.exitCode)
    triggerOverlayRecovery('gpu-process-gone:' + details.reason, 2600, { exitCode: details.exitCode })
  })
  // GPU 状态可能开机初期反复横跳，也可能在显卡复位后变化：变好之后重建一次
  gpuTimer = setInterval(() => {
    try {
      const s = app.getGPUFeatureStatus()
      const bad = !!s.gpu && !/enable/i.test(s.gpu)
      if (gpuWasBad && !bad) {
        gpuWasBad = false
        triggerOverlayRecovery('gpu-recovered', 1200)
      } else if (bad) {
        gpuWasBad = true
      }
    } catch { /* 忽略 */ }
  }, 2000)
  if (gpuTimer.unref) gpuTimer.unref()
}

/** 给没有海报的程序抠出 exe / lnk 里的图标 */
async function autoFillIcons () {
  const cfg = store.get()
  const lib = cfg.global.library || []
  try {
    const res = await icons.ensureIcons(lib)
    if (!res.ok) return
    store.save()
    refreshAllOverlays()
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:refresh')
    console.log('[icons] 自动补全 ' + res.ok + '/' + res.total)
  } catch (err) {
    console.log('[icons] 自动补全失败：' + (err && err.message))
  }
}

async function autoFillCovers () {
  const cfg = store.get()
  const lib = cfg.global.library || []
  const missing = lib.filter((g) => !g.cover || !fs.existsSync(g.cover))
  if (!missing.length) return
  try {
    const res = await covers.fillMissingCovers(lib, String(cfg.global.sgdbKey || '').trim())
    store.save()
    refreshAllOverlays()
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:refresh')
    console.log('[covers] 启动自动补全 ' + res.ok + '/' + res.total)
  } catch (err) {
    console.log('[covers] 自动补全失败：' + (err && err.message))
  }
}

function queueRebuild () {
  clearTimeout(rebuildTimer)
  rebuildTimer = setTimeout(() => {
    buildOverlays()
    refreshAllOverlays()
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:refresh')
  }, 400)
}

app.on('window-all-closed', () => {
  // 桌面层是常驻的：设置窗口关掉、或按快捷键隐藏了桌面层，都不应该退出，
  // 否则托盘图标跟着消失，用户就再也找不回来了。退出统一走托盘菜单。
  if (process.platform === 'darwin' || recoveringOverlays) return
  store.flush()
  if (!tray || tray.isDestroyed()) app.quit()
})

app.on('will-quit', () => {
  quitting = true
  if (recoveryTicker) clearInterval(recoveryTicker)
  if (gpuTimer) clearInterval(gpuTimer)
  if (recovery) recovery.dispose()
  if (dwmWatcher) dwmWatcher.stop()
  for (const [event, listener] of recoveryListeners) powerMonitor.removeListener(event, listener)
  recoveryListeners = []
  recentFiles?.dispose()
  appearance.dispose()
  globalShortcut.unregisterAll()
  smtc.stop()
  taskbar.stop()
  edgebar.stop()
  store.flush()
  if (tray && !tray.isDestroyed()) tray.destroy()
})

/* -------------------------------------------------------------------- IPC */

ipcMain.handle('overlay:init', (e) => {
  const key = winKey.get(e.sender.id) || 'demo'
  return payloadForKey(key)
})

ipcMain.handle('recent-files:get', event => recentCallerEnabled(event) ? recentFiles.snapshot() : emptyRecentSnapshot())
ipcMain.handle('recent-files:refresh', event => recentCallerEnabled(event) ? recentFiles.refresh() : emptyRecentSnapshot())
ipcMain.handle('recent-files:open', (event, id) => recentCallerEnabled(event) ? recentFiles.open(id) : { ok: false, code: 'DISABLED', message: '最近文件已关闭' })
ipcMain.handle('recent-files:reveal', (event, id) => recentCallerEnabled(event) ? recentFiles.reveal(id) : { ok: false, code: 'DISABLED', message: '最近文件已关闭' })

/* 输入穿透：v0.3.38 起弃用 setShape（SetWindowRgn 会裁剪视觉——热区矩形同时是
   可见区域，导致角色区域灰框、拖动时被裁）。改为标准桌宠方案：窗口整窗穿透
   + {forward:true} 转发鼠标事件给渲染层，渲染层判断光标是否在热元素上，
   动态切换穿透。窗口始终是完整矩形，无 region 裁剪。 */
ipcMain.on('overlay:ignore-mouse', (e, on) => {
  const win = overlayWins.get(winKey.get(e.sender.id))
  if (!win || win.isDestroyed()) return
  try { win.setIgnoreMouseEvents(!!on, { forward: !!on }) } catch {}
  // 切回穿透 = 鼠标已经离开热区。原生 title tooltip（卡片上的「游戏名/Steam/启动串」
  // 白框）靠鼠标消息收尾，穿透后它再也收不到「离开」，会永久压在屏幕最上层
  // （全屏其他程序也盖不住）。这里从主进程注入一条合成的 mouseLeave，
  // 走正常输入管线喂给 Chromium 的 tooltip 控制器，强制它收掉。
  if (on) {
    try {
      win.webContents.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1, button: 'left', clickCount: 0 })
    } catch {}
  }
})

ipcMain.handle('overlay:library-open', (e, open) => {
  const win = overlayWins.get(winKey.get(e.sender.id))
  if (!win || win.isDestroyed()) return false
  win.setFocusable(!!open)
  if (open) win.focus()
  return true
})

/* 手柄归属：渲染层收到真实 mousemove 就上报「我这边有鼠标」，
   比主进程 800ms 轮询光标位置更跟手（鼠标刚移到副屏，手柄马上归副屏） */
ipcMain.on('overlay:pad-here', (e) => {
  const key = winKey.get(e.sender.id)
  if (!key || key === 'demo') return
  if (key === lastPadHost) return
  lastPadHost = key
  broadcast('overlay:pad-host', key)
})

/* 渲染层未捕获异常：boot 挂掉 / 按钮没绑上这类问题，只有这里能看到 */
ipcMain.on('overlay:renderer-error', (_e, kind, msg, stack) => {
  log('[renderer] ' + kind + ':', String(msg || '').slice(0, 500), String(stack || '').slice(0, 800))
})

ipcMain.on('overlay:open-settings', () => openSettings())

ipcMain.handle('overlay:task-manager', async () => {
  try {
    const target = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Taskmgr.exe')
    const error = await shell.openPath(target)
    return error ? { ok: false, message: '打开任务管理器失败：' + error } : { ok: true }
  } catch (error) {
    return { ok: false, message: '打开任务管理器失败：' + (error.message || String(error)) }
  }
})

ipcMain.on('overlay:hide', () => {
  overlaysHidden = true
  for (const [, w] of overlayWins) if (!w.isDestroyed()) w.hide()
  refreshTrayMenu()
})

ipcMain.on('overlay:quit', () => app.quit())

/* ---------------- Listen1：左下角播放器没歌时，点一下就把它叫起来 ---------------- */

/** 候选路径：先看资源库里用户自己加的，再找常见安装目录，最后扫开始菜单 */
function listen1Candidates () {
  const out = []
  try {
    for (const g of store.get().global.library || []) {
      const s = `${g.name || ''} ${g.target || ''} ${g.exe || ''}`
      if (/listen\s*1/i.test(s) && g.target && g.kind !== 'folder') out.push(g.target)
    }
  } catch {}
  const env = process.env
  const dirs = [
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : '',
    env.LOCALAPPDATA || '',
    env.APPDATA || '',
    'C:\\Program Files',
    'C:\\Program Files (x86)'
  ]
  for (const d of dirs) {
    if (!d) continue
    out.push(path.join(d, 'Listen1', 'Listen1.exe'))
    out.push(path.join(d, 'listen1', 'listen1.exe'))
  }
  return out
}

async function findListen1 () {
  for (const p of listen1Candidates()) {
    try { if (p && fs.existsSync(p)) return p } catch {}
  }
  try {
    const list = await startmenu.scanStartMenu()
    const hit = (list || []).find((x) => /listen\s*1/i.test(x.name || ''))
    if (hit) return hit.target
  } catch (err) {
    log('[listen1] 开始菜单扫描失败', err && err.message)
  }
  return ''
}

ipcMain.handle('overlay:open-listen1', async () => {
  let target = ''
  try { target = await findListen1() } catch {}
  if (!target) {
    log('[listen1] 没找到安装位置（资源库 / 常见目录 / 开始菜单都没命中）')
    return { ok: false, message: '没找到 Listen1，先把它加到设置 →「资源库」里' }
  }
  log('[listen1] 打开 ' + target)
  const err = await shell.openPath(target)
  if (err) return { ok: false, message: '打开失败：' + err }
  return { ok: true, target }
})

ipcMain.handle('overlay:launch', (e, id) => launchGame(id))

/* ---------------- 与 Ryza Assistant 的卡片联动 ----------------
 * 卡片是渲染层 DOM，别的进程看不到位置；这里把每张卡的屏幕矩形写到临时文件，
 * Ryza 读到就能走过去、坐在某张卡上。反向读它写的宠物状态，用来放大被坐的那张卡
 * （只是视觉承重，不触发启动）。两边都只碰自己的文件，不会互相覆盖。 */
const PETLINK_DIR = require('node:os').tmpdir()
const CARDS_FILE = path.join(PETLINK_DIR, 'auradesk-cards.json')
const PET_FILE = path.join(PETLINK_DIR, 'ryza-pet.json')
let lastPetSig = ''

let lastCardsLog = 0
ipcMain.on('petlink:cards', (_e, list) => {
  try {
    const cards = (Array.isArray(list) ? list : []).slice(0, 64).map((c) => ({
      id: String(c && c.id || ''),
      name: String(c && c.name || '').slice(0, 80),
      x: Math.round(Number(c && c.x) || 0),
      y: Math.round(Number(c && c.y) || 0),
      w: Math.round(Number(c && c.w) || 0),
      h: Math.round(Number(c && c.h) || 0)
    }))
    fs.writeFileSync(CARDS_FILE, JSON.stringify({ ts: Date.now(), cards }))
    // 周期上报会每 5s 来一次，日志只在首次和数量变化时打
    if (Date.now() - lastCardsLog > 30000) {
      lastCardsLog = Date.now()
      log('[petlink] 卡片矩形已写: ' + cards.length + ' 张')
    }
  } catch (err) { log('[petlink] 写卡片失败:', err && err.message) }
})

function pollPetState () {
  let pet = null
  try {
    const raw = JSON.parse(fs.readFileSync(PET_FILE, 'utf8'))
    const p = raw && raw.pet
    if (p && typeof p === 'object') pet = { cardId: String(p.cardId || ''), mode: String(p.mode || '') }
  } catch {}
  const sig = pet ? pet.cardId + '|' + pet.mode : ''
  if (sig === lastPetSig) return
  lastPetSig = sig
  for (const [, win] of overlayWins) {
    try { win.webContents.send('petlink:state', pet) } catch {}
  }
}
setInterval(pollPetState, 800).unref?.()

// 拖拽排好的顺序：整份 id 列表存下来，比记「第几个挪到第几个」更抗增删
ipcMain.handle('games:set-order', (e, ids) => {
  if (!Array.isArray(ids)) return false
  const clean = ids.map((x) => String(x)).filter(Boolean)
  if (!clean.length) return false
  store.patchGlobal({ gameOrder: clean })
  refreshAllOverlays()
  return true
})

// 右键菜单：在资源管理器里定位这个程序（Steam / Epic 的启动 id 没有本地路径）
ipcMain.handle('overlay:reveal', (e, id) => {
  const g = store.get().global.library.find((x) => x.id === id)
  if (!g || !g.target) return false
  const target = String(g.target)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return false
  if (/^ms-/i.test(target)) return false
  if (!fs.existsSync(target)) return false
  shell.showItemInFolder(target)
  return true
})

ipcMain.handle('overlay:remove', (e, id) => {
  const cfg = store.get()
  cfg.global.library = cfg.global.library.filter((g) => g.id !== id)
  for (const key of Object.keys(cfg.displays)) {
    const d = cfg.displays[key]
    d.leftIds = d.leftIds.filter((x) => x !== id)
    d.rightIds = d.rightIds.filter((x) => x !== id)
  }
  store.save()
  refreshAllOverlays()
  return true
})

ipcMain.on('player:command', (e, cmd, arg) => {
  // 直播歌曲：指令直接转给系统媒体会话（Listen1 / 网易云 / Spotify…）
  if (store.get().global.musicSource === 'smtc') {
    if (cmd === 'seek') {
      const sec = Number(arg)
      if (isFinite(sec)) smtc.seek(sec)
      return
    }
    const map = { toggle: 'toggle', next: 'next', prev: 'prev', play: 'play', pause: 'pause' }
    if (map[cmd]) smtc.control(map[cmd])
    return
  }
  // 本地文件：转给持有 audio 的窗口
  const owner = overlayWins.get(primaryKey()) || overlayWins.get('demo')
  if (owner && !owner.isDestroyed()) owner.webContents.send('player:cmd', cmd, arg)
  if (cmd === 'toggle') playback.playing = !playback.playing
  if (cmd === 'seek' && isFinite(Number(arg))) playback.time = Number(arg)
  broadcast('player:state', { ...playback })
})

ipcMain.on('player:tick', (e, state) => {
  const prevId = playback.trackId
  Object.assign(playback, state)
  if (state.trackId !== prevId) {
    const idx = store.get().global.tracks.findIndex((t) => t.id === state.trackId)
    if (idx >= 0) {
      playback.index = idx
      const g = store.get().global
      g.musicIndex = idx
      store.save()
    }
  }
  broadcast('player:sync', { ...playback }, e.sender.id)
})

/* ------------------------------------------------------------------ 设置 */

ipcMain.handle('settings:init', () => {
  const cfg = store.get()
  return {
    displays: displayList(),
    global: {
      ...cfg.global,
      library: cfg.global.library.map((g) => ({ ...g, coverUrl: toUrl(g.cover) })),
      tracks: cfg.global.tracks.map((t) => ({ ...t, coverUrl: toUrl(t.cover), lyrics: '' }))
    },
    primaryKey: primaryKey()
  }
})

ipcMain.handle('settings:patch-display', (e, key, patch) => {
  store.patchDisplay(key, patch)
  syncRecentFiles()
  if (patch?.ui && 'panelOpacity' in patch.ui) appearance.broadcast()
  // 本屏开关一变就得重建窗口：关掉的屏连透明层都不留，打开的屏立刻出现
  if (patch && patch.ui && ('enabled' in patch.ui || 'edgeBar' in patch.ui)) queueRebuild()
  refreshAllOverlays()
  return payloadForKey(key)
})

ipcMain.handle('settings:patch-global', (e, patch) => {
  store.patchGlobal(patch)
  if ('alwaysOnTop' in patch) {
    for (const [, w] of overlayWins) if (!w.isDestroyed()) w.setAlwaysOnTop(!!patch.alwaysOnTop)
  }
  if ('autoLaunch' in patch) {
    try {
      app.setLoginItemSettings({ openAtLogin: !!patch.autoLaunch, path: process.execPath, args: ['--silent'] })
    } catch (err) {
      console.warn('[autoLaunch] 设置失败', err)
    }
  }
  if ('hotkeyToggle' in patch || 'hotkeySettings' in patch) registerShortcuts()
  if ('musicSource' in patch) applyMusicSource()
  if ('edgeBarOn' in patch || 'edgeBarBottom' in patch) queueRebuild()
  refreshTrayMenu()
  refreshAllOverlays()
  return { ok: true }
})

/* ------------------------------------------------ Steam / Epic / 封面补全 */

function progressToSettings (payload) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('import:progress', payload)
}

ipcMain.handle('settings:import-steam', async () => {
  try {
    const res = await steam.scanSteam((p) => progressToSettings({ kind: 'steam', ...p }))
    const added = mergeGames(res.games)
    return { ok: true, added, scanned: res.scanned, roots: res.roots.length }
  } catch (err) {
    return { ok: false, message: String(err && err.message) }
  }
})

ipcMain.handle('settings:import-epic', async () => {
  try {
    const res = await epic.scanEpic((p) => progressToSettings({ kind: 'epic', ...p }))
    const added = mergeGames(res.games)
    return { ok: true, added, scanned: res.games.length, dirs: res.dirs.length, catalog: res.cached }
  } catch (err) {
    return { ok: false, message: String(err && err.message) }
  }
})

ipcMain.handle('settings:fill-covers', async () => {
  const cfg = store.get()
  const key = String(cfg.global.sgdbKey || '').trim()
  try {
    const res = await covers.fillMissingCovers(cfg.global.library, key, (p) => progressToSettings({ kind: 'covers', ...p }))
    store.save()
    refreshAllOverlays()
    return { ok: true, total: res.total, filled: res.ok, noKey: !key && res.ok < res.total }
  } catch (err) {
    return { ok: false, message: String(err && err.message) }
  }
})

/* ---------------------------------------------- 开始菜单 / 任意平台游戏 */

let lastStartMenu = []

ipcMain.handle('settings:scan-startmenu', async () => {
  try {
    lastStartMenu = await startmenu.scanStartMenu()
    return { ok: true, items: lastStartMenu }
  } catch (err) {
    return { ok: false, message: String(err && err.message) }
  }
})

/** 后台逐张补封面，不阻塞导入返回 */
async function fillCoversFor (ids) {
  const cfg = store.get()
  const list = cfg.global.library.filter((g) => ids.includes(g.id) && !g.cover)
  let done = 0
  for (const g of list) {
    const file = await covers.freeCover(g.name)
    if (file) g.cover = file
    done++
    progressToSettings({ kind: 'covers', done, total: list.length, name: g.name, ok: done })
    if (done % 4 === 0) {
      store.save()
      refreshAllOverlays()
    }
  }
  store.save()
  refreshAllOverlays()
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('settings:refresh')
}

ipcMain.handle('settings:import-startmenu', async (e, ids) => {
  try {
    const picked = lastStartMenu.filter((g) => ids.includes(g.id))
    if (!picked.length) return { ok: false, message: '没有选中任何程序' }
    const added = mergeGames(picked)
    const newIds = store.get().global.library.filter((g) => picked.some((p) => p.id === g.id)).map((g) => g.id)
    fillCoversFor(newIds)
    return { ok: true, added, scanned: picked.length }
  } catch (err) {
    return { ok: false, message: String(err && err.message) }
  }
})

ipcMain.handle('settings:smtc-status', () => smtc.snapshot())

ipcMain.handle('settings:pick-wallpaper', async (e, key, kind) => {
  if (kind === 'reset') {
    // 复位 = 回到「跟随桌面」，而不是画一张内置渐变把人家的壁纸盖掉
    store.patchDisplay(key, { wallpaper: { type: 'desktop', path: '' } })
    refreshAllOverlays()
    return payloadForKey(key)
  }
  const res = await dialog.showOpenDialog(settingsWin, {
    title: '选择壁纸',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'avif'] }]
  })
  if (res.canceled || !res.filePaths[0]) return null
  store.patchDisplay(key, { wallpaper: { type: 'image', path: res.filePaths[0] } })
  refreshAllOverlays()
  return payloadForKey(key)
})

ipcMain.handle('settings:add-games', async () => {
  const res = await dialog.showOpenDialog(settingsWin, {
    title: '选择程序（可多选）',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '程序', extensions: ['exe', 'lnk', 'bat', 'cmd'] }]
  })
  if (res.canceled) return null
  const cfg = store.get()
  const added = res.filePaths.map((f) => library.gameFromExe(f))
  cfg.global.library.push(...added)
  store.save()
  refreshAllOverlays()
  // 图标 + Steam/Epic 封面匹配，跟上
  setTimeout(() => autoFillIcons(), 200)
  setTimeout(() => autoFillCovers(), 1400)
  return added
})

ipcMain.handle('settings:scan-folder', async () => {
  const res = await dialog.showOpenDialog(settingsWin, {
    title: '选择游戏安装目录（会向下扫描 2 层）',
    properties: ['openDirectory']
  })
  if (res.canceled) return null
  const found = library.scanGamesInFolder(res.filePaths[0])
  const cfg = store.get()
  const exists = new Set(cfg.global.library.map((g) => g.target.toLowerCase()))
  const added = found.filter((g) => !exists.has(g.target.toLowerCase()))
  cfg.global.library.push(...added)
  store.save()
  refreshAllOverlays()
  if (added.length) {
    setTimeout(() => autoFillIcons(), 200)
    setTimeout(() => autoFillCovers(), 1400)
  }
  return added
})

ipcMain.handle('settings:set-cover', async (e, gameId) => {
  const res = await dialog.showOpenDialog(settingsWin, {
    title: '选择封面图（建议 2:3 竖图）',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }]
  })
  if (res.canceled || !res.filePaths[0]) return null
  const cfg = store.get()
  const g = cfg.global.library.find((x) => x.id === gameId)
  if (!g) return null
  g.cover = res.filePaths[0]
  store.save()
  refreshAllOverlays()
  return { ...g, coverUrl: toUrl(g.cover) }
})

ipcMain.handle('settings:remove-game', (e, gameId) => {
  const cfg = store.get()
  cfg.global.library = cfg.global.library.filter((g) => g.id !== gameId)
  for (const key of Object.keys(cfg.displays)) {
    const d = cfg.displays[key]
    d.leftIds = d.leftIds.filter((id) => id !== gameId)
    d.rightIds = d.rightIds.filter((id) => id !== gameId)
  }
  store.save()
  refreshAllOverlays()
  return true
})

ipcMain.handle('settings:rename-game', (e, gameId, name) => {
  const cfg = store.get()
  const g = cfg.global.library.find((x) => x.id === gameId)
  if (g) g.name = name
  store.save()
  refreshAllOverlays()
  return true
})

ipcMain.handle('settings:add-music', async () => {
  const res = await dialog.showOpenDialog(settingsWin, {
    title: '选择音乐文件夹',
    properties: ['openDirectory', 'multiSelections']
  })
  if (res.canceled) return null
  const cfg = store.get()
  const set = new Set([...cfg.global.musicFolders, ...res.filePaths])
  cfg.global.musicFolders = [...set]
  store.save()
  return { scanning: true }
})

ipcMain.handle('settings:scan-music', async (e) => {
  const cfg = store.get()
  if (!cfg.global.musicFolders.length) return { tracks: [] }
  const tracks = await library.scanMusic(cfg.global.musicFolders, (p) => {
    if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('music:progress', p)
  })
  cfg.global.tracks = tracks
  store.save()
  refreshAllOverlays()
  broadcast('player:library', true)
  return { tracks: tracks.map((t) => ({ ...t, coverUrl: toUrl(t.cover), lyrics: '' })) }
})

ipcMain.handle('settings:remove-music-folder', async (e, folder) => {
  const cfg = store.get()
  cfg.global.musicFolders = cfg.global.musicFolders.filter((f) => f !== folder)
  store.save()
  return true
})

ipcMain.handle('settings:open-folder', (e, p) => { shell.openPath(p) })

ipcMain.handle('settings:window', (e, action) => {
  if (!settingsWin) return
  if (action === 'close') settingsWin.close()
  if (action === 'min') settingsWin.minimize()
})

ipcMain.handle('settings:quit', () => app.quit())

ipcMain.handle('settings:open-settings-folder', () => shell.openPath(app.getPath('userData')))

/* --------------------------------------------------------------- 截图模式 */

const DEMO_TRACK = {
  id: 't_demo',
  title: '夜に駆ける',
  artist: 'YOASOBI · THE BOOK',
  album: 'THE BOOK',
  cover: '',
  duration: 189,
  lyrics: [
    '[00:00.00]沈むように溶けてゆくように',
    '[00:12.00]二人だけの空が広がる夜に',
    '[00:24.00]「さよなら」だけだった',
    '[00:36.00]その一言で全てが分かった',
    '[00:48.00]日が沈み出した空と君の姿',
    '[01:00.00]フェンス越しに重なっていた',
    '[01:12.00]初めて会った日から',
    '[01:24.00]僕の心の全てを奪った',
    '[01:36.00]どこか儚い空気を纏う君は',
    '[01:48.00]寂しい目をしてたんだ',
    '[02:00.00]いつだってチックタックと',
    '[02:12.00]鳴る世界で何故だ',
    '[02:24.00]針は進み続ける',
    '[02:36.00]息を止めて',
    '[02:48.00]その笑顔が消えないように',
    '[03:00.00]願ってた'
  ].join('\n')
}

/* 侧栏几何自检：PROBE=1 启动截图模式时跑一次。
   检查点：两栏上下沿是否一致、行数对不对、最后一张卡有没有被切掉。 */
async function probeRails (win, outDir) {
  try {
    const geo = await win.webContents.executeJavaScript(`(() => {
      const box = (id) => {
        const el = document.getElementById(id)
        if (!el) return null
        const b = el.getBoundingClientRect()
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), sh: el.scrollHeight, n: el.children.length }
      }
      const tiles = [...document.querySelectorAll('#gridL .tile')]
      const first = tiles[0]
      const fb = first && first.getBoundingClientRect()
      const gEl = document.getElementById('gridL')
      const gb = gEl.getBoundingClientRect()
      return {
        L: box('gridL'), R: box('gridR'),
        tiles: tiles.length,
        scrollable: gEl.scrollHeight > gEl.clientHeight + 2,
        // 顶部第一行要完整露出来（滚动位置在 0 时不能被裁掉上沿）
        topOK: !fb || (fb.top >= gb.top - 1 && gEl.scrollTop === 0),
        railW: getComputedStyle(document.documentElement).getPropertyValue('--rail-w')
      }
    })()`)
    console.log('[probe] ' + JSON.stringify(geo))
    // 歌词探针：demo 曲目带时间轴，正常应该正在显示当前句
    const ly = await win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById('lyrics')
      const cs = getComputedStyle(el)
      return { hidden: el.hidden, html: el.innerHTML, opacity: cs.opacity, text: el.textContent }
    })()`)
    console.log('[probe lyrics] ' + JSON.stringify(ly))
    for (const id of ['gridL', 'gridR']) {
      const r = await win.webContents.executeJavaScript(
        `(() => { const b = document.getElementById('${id}').getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } })()`
      )
      const img = await win.webContents.capturePage(r)
      fs.writeFileSync(path.join(outDir, 'probe-' + id + '.png'), img.toPNG())
    }
    // 滚一段再截一张，确认下面真的还有内容
    await win.webContents.executeJavaScript("document.getElementById('gridL').scrollTop = 400")
    await new Promise((r) => setTimeout(r, 260))
    const box2 = await win.webContents.executeJavaScript(
      "(() => { const b = document.getElementById('gridL').getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } })()"
    )
    const img2 = await win.webContents.capturePage(box2)
    fs.writeFileSync(path.join(outDir, 'probe-scrolled.png'), img2.toPNG())
    // 滚到底：最后一行必须是完整的，不能露出半张
    const tail = await win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById('gridL')
      el.scrollTop = el.scrollHeight
      const tiles = [...el.querySelectorAll('.tile')]
      const last = tiles[tiles.length - 1].getBoundingClientRect()
      const gb = el.getBoundingClientRect()
      return { lastBottom: Math.round(last.bottom), gridBottom: Math.round(gb.bottom), tailOk: last.bottom <= gb.bottom + 1 }
    })()`)
    console.log('[probe] bottom ' + JSON.stringify(tail))
    // 探针会把栏滚下去，拍正式截图前还原到顶部
    await win.webContents.executeJavaScript("document.getElementById('gridL').scrollTop = 0")
    await new Promise((r) => setTimeout(r, 200))
  } catch (err) {
    console.error('[probe] 失败', err && err.message)
  }
}

async function runCapture () {
  setTimeout(() => {
    console.error('[capture] 超时退出')
    app.quit()
  }, 15000)

  const win = createOverlay('demo', {
    id: 'demo',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1,
    primary: true
  }, { capture: true })

  playback.time = 113
  playback.duration = 189
  playback.playing = true
  playback.trackId = DEMO_TRACK.id

  const outDir = path.join(app.getAppPath(), 'captures')
  fs.mkdirSync(outDir, { recursive: true })
  win.showInactive()

  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const shoot = async (w, name) => {
    try {
      const img = await w.webContents.capturePage()
      fs.writeFileSync(path.join(outDir, name), img.toPNG())
      console.log('[capture] ' + name + ' ' + JSON.stringify(img.getSize()))
    } catch (err) {
      console.error('[capture] ' + name + ' 失败', err)
    }
  }

  await wait(2600)
  // 截图自查时窗口是透明的，垫一层假壁纸，否则白底上看不清半透明白字
  try {
    await win.webContents.executeJavaScript(
      "(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;z-index:0;background:radial-gradient(120% 90% at 18% 12%, #2b3a5c 0%, #1a2233 46%, #0d1119 100%)'; document.body.insertBefore(d, document.body.firstChild) })()"
    )
    await wait(300)
  } catch {}

  // 截图里的播放器 / 歌词：模拟一次「Listen1 正在放歌」的 SMTC 推送。
  // 歌词走真实的联网抓取，截图看到的就是用户实际会看到的东西。
  try {
    const lrcText = await lyrics.getLyrics({ title: '夜に駆ける', artist: 'YOASOBI', duration: 189 })
    win.webContents.send('smtc:state', {
      track: {
        ...DEMO_TRACK,
        id: 'smtc',
        artist: 'YOASOBI',
        live: true,
        coverUrl: '',
        lyrics: lrcText,
        lyricLines: library.parseLrc(lrcText)
      },
      playback: { time: 113, duration: 189, playing: true, trackId: 'smtc' }
    })
    await wait(500)
  } catch {}

  if (process.env.PROBE) {
    const snap = () => win.webContents.executeJavaScript(`(() => { const cs = getComputedStyle(document.documentElement); const t = document.querySelector('#gridL .tile'); const tb = t && t.getBoundingClientRect(); return { fs: cs.fontSize, dim: cs.getPropertyValue('--dim'), railW: cs.getPropertyValue('--rail-w'), tileW: tb && Math.round(tb.width), scale: S.cfg.ui.scale } })()`)
    console.log('[uiprobe A] ' + JSON.stringify(await snap()))
    await win.webContents.executeJavaScript("S.cfg.ui.scale = 1.3; S.cfg.wallpaper.dim = .55; render(); 1")
    await wait(400)
    console.log('[uiprobe B] ' + JSON.stringify(await snap()))
    await shoot(win, 'probe-ui.png')
    await win.webContents.executeJavaScript("S.cfg.ui.scale = 1; S.cfg.wallpaper.dim = .06; render(); 1")
    await wait(300)
  }
  // PROBE=1 时打印侧栏盒模型并单独截出两栏：用来确认「没有半张卡 / 两栏对齐」
  if (process.env.PROBE) await probeRails(win, outDir)
  await shoot(win, 'overlay.png')

  // 悬停第一张侧栏封面：验证名字浮出 + 白描边
  try {
    const pt = await win.webContents.executeJavaScript(
      "(() => { const el = document.querySelector('#gridL .tile'); if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } })()"
    )
    if (pt) {
      win.webContents.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y })
      await wait(600)
      await shoot(win, 'overlay-hover.png')
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(win.getBounds().width / 2), y: Math.round(win.getBounds().height / 2) })
      await wait(300)
    }
  } catch (err) {
    console.error('[capture] 悬停截图失败', err)
  }

  // 切到游戏库再截一张：验证网格、筛选条与播放器共存
  try {
    await win.webContents.executeJavaScript("document.getElementById('dockLib').click()")
    await wait(900)
    await shoot(win, 'library.png')
    await win.webContents.executeJavaScript("document.getElementById('libBack').click()")
    await wait(300)
  } catch (err) {
    console.error('[capture] 游戏库截图失败', err)
  }

  const st = openSettings()
  await wait(2200)
  await shoot(st, 'settings.png')

  // 兜底：无论截图是否成功，最多 12 秒后退出
  setTimeout(() => app.quit(), 200)
}
