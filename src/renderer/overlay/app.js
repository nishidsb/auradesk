'use strict'
/* ============================================================
   AuraDesk 覆盖层渲染逻辑
   - 桌面常态：左右封面 + 像素导航 + 左下播放器 + 右下时钟
   - 收藏室：独立来源菜单、搜索、排序与右键管理
   - 进度条支持拖拽（本地音频与 Listen1/SMTC 直播都能跳）
   ============================================================ */

const ICONS = {
  grid: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  gamepad: '<path d="M5 6h14v3h3v9h-6v-3H8v3H2V9h3zM7 9v5M4 12h6"/><path d="M16 10h2v2h-2zM19 13h2v2h-2z" fill="currentColor" stroke="none"/>',
  chat: '<path d="M20.4 12.2c0 3.7-3.8 6.7-8.4 6.7-1.2 0-2.3-.2-3.3-.6L4.3 20l1.4-3.4c-1-1.2-1.6-2.7-1.6-4.4 0-3.7 3.8-6.7 8.3-6.7s8 3 8 6.7z"/>',
  broadcast: '<circle cx="12" cy="12" r="2"/><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 15.8a5.4 5.4 0 0 0 0-7.6M5.4 5.4a9.3 9.3 0 0 0 0 13.2M18.6 18.6a9.3 9.3 0 0 0 0-13.2"/>',
  bag: '<path d="M6.2 8h11.6l-1.1 12H7.3L6.2 8z"/><path d="M9.2 8V6.4a2.8 2.8 0 0 1 5.6 0V8"/>',
  gem: '<path d="M12 3.4l7.4 6.2L12 20.6 4.6 9.6z"/><path d="M4.6 9.6h14.8"/>',
  camera: '<rect x="3" y="7" width="18" height="13" rx="3"/><circle cx="12" cy="13.6" r="3.4"/><path d="M8.2 7l1.4-2.2h4.8L15.8 7"/>',
  music: '<path d="M9.2 18.2V5.6l9.6-1.9v11.6"/><circle cx="6.9" cy="18.4" r="2.3"/><circle cx="16.5" cy="15.2" r="2.3"/>',
  gear: '<path d="M9 3h6v3h3v3h3v6h-3v3h-3v3H9v-3H6v-3H3V9h3V6h3zM9 9h6v6H9z"/>',
  folder: '<path d="M3 5h7v3h11v12H3zM3 10h18"/>',
  terminal: '<rect x="3" y="4.4" width="18" height="15.2" rx="3"/><path d="M7.2 9.4l3 2.9-3 2.9M12.6 15.4h4.2"/>',
  monitor: '<rect x="3" y="4.2" width="18" height="12.2" rx="2.4"/><path d="M8.4 20.2h7.2M12 16.4v3.8"/>',
  search: '<path d="M7 3h7v3h3v8h-3v3H7v-3H4V6h3zM16 16h3v3h3v3"/>',
  play: '<path d="M8.4 5.8l10.4 6.2-10.4 6.2z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7.2" y="5.6" width="3.4" height="12.8" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.4" y="5.6" width="3.4" height="12.8" rx="1.2" fill="currentColor" stroke="none"/>',
  prev: '<path d="M18.6 6.2v11.6L9.8 12z" fill="currentColor" stroke="none"/><rect x="5.4" y="6.2" width="2.2" height="11.6" rx="1" fill="currentColor" stroke="none"/>',
  next: '<path d="M5.4 6.2v11.6L14.2 12z" fill="currentColor" stroke="none"/><rect x="16.4" y="6.2" width="2.2" height="11.6" rx="1" fill="currentColor" stroke="none"/>',
  wifi: '<path d="M4.2 9.4a11 11 0 0 1 15.6 0"/><path d="M7.4 12.6a7 7 0 0 1 9.2 0"/><circle cx="12" cy="16.8" r="1.2" fill="currentColor" stroke="none"/>',
  sun: '<circle cx="8" cy="8.2" r="3"/><path d="M8 2.8v1.6M2.8 8.2h1.6M3.9 4.1l1.1 1.1M12.1 4.1l-1.1 1.1"/><path d="M9.8 19.8h7.6a2.6 2.6 0 0 0 .4-5.2 3.6 3.6 0 0 0-6.8-1 2.7 2.7 0 0 0-1.2 6.2z"/>',
  note: '<path d="M9 18V7l9-1.8v9"/><circle cx="6.8" cy="18.2" r="2.2"/><circle cx="15.8" cy="15.6" r="2.2"/>',
  volume: '<path d="M3 9h4V6h3V3h3v18h-3v-3H7v-3H3z" fill="currentColor" stroke="none"/><path d="M17 8v8M21 5v14"/>',
  mic: '<path d="M9 3h6v11H9zM5 10v6h3v2h8v-2h3v-6M12 18v3M8 21h8"/>',
  desktop: '<path d="M3 4h18v13H3zM12 17v4M8 21h8M9 9h6M12 6v6"/>',
  eyeoff: '<path d="M3.2 3.2l17.6 17.6"/><path d="M10.6 6.5A9.6 9.6 0 0 1 12 6.4c5.2 0 8.8 4.4 8.8 5.6 0 .7-1.2 2.4-3.2 3.7"/><path d="M6.1 8.3C4.1 9.6 3.2 11.2 3.2 12c0 1.2 3.6 5.6 8.8 5.6 1.4 0 2.7-.3 3.8-.8"/><path d="M9.9 10.1a3 3 0 0 0 4.1 4.2"/>',
  chevL: '<path d="M14.6 5.6L8 12l6.6 6.4"/>',
  chevR: '<path d="M9.4 5.6L16 12l-6.6 6.4"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 8a7 7 0 0 1 11-2l3 3M4 15l3 3a7 7 0 0 0 11-2"/>',
  tasks: '<path d="M3 4h18v16H3zM7 15V9M12 15V7M17 15v-4"/>',
  list: '<path d="M4 3h16v18H4zM8 3v18M12 8h5M12 12h5M12 16h3"/>'
}

const WIDGET_DEFS = {
  w_steam: { icon: 'gamepad', label: '游戏库', action: 'library' },
  w_discord: { icon: 'chat', label: '聊天' },
  w_obs: { icon: 'broadcast', label: '录制/直播' },
  w_shop: { icon: 'bag', label: '商店' },
  w_gem: { icon: 'gem', label: '助手' },
  w_camera: { icon: 'camera', label: '截图' },
  w_music: { icon: 'music', label: '音乐' },
  w_folder: { icon: 'folder', label: '文件夹' },
  w_terminal: { icon: 'terminal', label: '终端' },
  w_monitor: { icon: 'monitor', label: '显示器' },
  w_settings: { icon: 'gear', label: '设置', action: 'settings' }
}

const $ = (id) => document.getElementById(id)
const clamp01 = (n) => Math.max(0, Math.min(1, n))

/* 调 window.aura 的某个接口；预览/冒烟环境里没有这个接口时安静地返回 null。
   注意：绝不能把函数命名为 aura —— preload 通过 contextBridge 注入的 window.aura
   是不可配置属性，顶层再声明同名 function 会直接 SyntaxError「already been declared」，
   整个渲染层连一行都不会执行（v0.3.1 首包就是这么白的）。 */
function auraCall (name, ...args) {
  try {
    return window.aura && typeof window.aura[name] === 'function' ? window.aura[name](...args) : null
  } catch { return null }
}

/* 未捕获异常上报主进程写日志：渲染层挂了在用户机器上谁都看不见，
   日志里能看到 boot 断在哪一步（沙箱复现不了的问题的关键线索） */
function reportErr (kind, err) {
  try {
    const e = err && err.reason ? err.reason : err
    window.aura && window.aura.reportError &&
      window.aura.reportError(kind, (e && e.message) || String(e), (e && e.stack) || '')
  } catch {}
}
window.addEventListener('error', (e) => reportErr('error', e.error || e.message))
window.addEventListener('unhandledrejection', (e) => reportErr('unhandledrejection', e.reason))

// Keep keyboard feedback separate from programmatic focus after closing a panel.
document.addEventListener('keydown', () => document.body.classList.add('keyboard-nav'), true)
document.addEventListener('pointerdown', () => document.body.classList.remove('keyboard-nav'), true)

function setToolbarTip (button, label) {
  button.dataset.tip = label
  if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', label)
  button.removeAttribute('title')
}

const syncCompanionVisibility = () => document.documentElement.classList.toggle('companion-paused', document.hidden)
document.addEventListener('visibilitychange', syncCompanionVisibility)
syncCompanionVisibility()

let S = null
let audio = null
let lyricIdx = -2
let simTime = 0
let simTimer = null
let tickTimer = null
let liveClock = null
let libOpen = false
let libQuery = ''
let libSrc = 'all'
let libOrder = 'default'
let libView = []
let games = []
const launchingGames = new Set()
let libraryReturnFocus = null

// launcher：卡片运行状态（id -> {h,min,fg}）、音量、音频设备
let apps = {}
let vol = { v: null, m: false }
let devs = { out: [], in: [], cur: '', curIn: '' }
let hoverGame = null // 当前悬停的卡片对应游戏（气泡跟随状态刷新）

function svg (name, cls) {
  const body = ICONS[name] || ICONS.gem
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"${cls ? ` class="${cls}"` : ''}>${body}</svg>`
}

function esc (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function fmt (sec) {
  if (!sec || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return m + ':' + String(s).padStart(2, '0')
}

/* -------------------------------------------------------- 缩放与壁纸 */

function applyScale () {
  const h = window.innerHeight || 1080
  const w = window.innerWidth || 1920
  const adaptive = Math.min(1, w / 1100, h / 700)
  // Every component uses the same rem scale; only small screens need a baseline reduction.
  document.documentElement.style.setProperty('--ui', (adaptive * uiZoom()).toFixed(4))
}

function applyWallpaper () {
  const wp = (S && S.cfg.wallpaper) || {}
  const type = wp.type || 'desktop'
  // desktop：整窗透明，壁纸交给桌面（Wallpaper Engine / 系统壁纸），我们只画组件
  document.body.dataset.wall = type
  const dim = wp.dim == null ? 0.06 : wp.dim
  document.documentElement.style.setProperty('--dim', dim)
}

/* --------------------------------------------------------- 侧边栏 */

function renderDock () {
  const ui = S.cfg.ui
  const dock = $('dock')
  dock.hidden = ui.showDock === false
  dock.dataset.side = 'left'

  const host = $('iconsL')
  if (host) host.hidden = ui.showDock === false
  if (host && dock.parentElement !== host) host.appendChild(dock)

  $('dockLib').innerHTML = svg('list')
  $('dockLib').classList.toggle('is-active', libOpen)
  $('dockSet').innerHTML = svg('gear')
  $('dockOut').innerHTML = svg('volume')
  $('dockIn').innerHTML = svg('mic')
  $('dockTasks').innerHTML = svg('tasks')
  renderDockAudio()
}

/** 静音时喇叭图标划一道斜线（一眼看出没声） */
function renderDockAudio () {
  const b = $('dockOut')
  if (!b) return
  b.classList.toggle('is-off', !!vol.m)
  setToolbarTip(b, vol.v == null ? '音量 / 输出设备' : `音量 ${vol.v}%${vol.m ? ' · 已静音' : ''} · 输出设备`)
}

/* ------------------------------------------------- 桌面四列封面 */

/* 左右各两列封面，中间留壁纸。
   平台图标用来筛「只看这一家的」，点一下切换，再点回到全部。 */

let railSrc = 'all'

const PLAT_DEFS = [
  { id: 'all', label: '全部游戏', icon: 'grid' },
  { id: 'steam', label: 'Steam', icon: 'gamepad' },
  { id: 'epic', label: 'Epic', icon: 'gem' },
  { id: 'local', label: '本地 / 快捷方式', icon: 'folder' }
]

function platDefs () {
  return PLAT_DEFS.filter((d) => d.id === 'all' || games.some((g) => inTab(g, d.id)))
}

function railList () {
  const raw = gameList()
  // 拖过顺序之后就以用户摆的为准，不再按「有没有封面」自动排
  const mine = Array.isArray(S.gameOrder) && S.gameOrder.length
  if (railSrc !== 'all') {
    const list = raw.filter((g) => inTab(g, railSrc))
    return mine ? list : sortByArt(list)
  }
  // 没拖过时：有封面的排前面（Steam/Epic 的海报是桌面主体，色块放后面）
  // （Array#sort 是稳定的，同组内保持原来的「最近玩过」顺序）
  return mine ? raw : sortByArt(raw)
}

function sortByArt (list) {
  const hasArt = (g) => !!(g.coverUrl || g.coverRemote || g.iconUrl)
  return list.slice().sort((a, b) => (hasArt(a) ? 0 : 1) - (hasArt(b) ? 0 : 1))
}

// Four desktop columns, split into two on either side of the wallpaper.
function railSide (index) {
  return index % 4 < 2 ? 0 : 1
}

function railSlot (index) {
  return Math.floor(index / 4) * 2 + index % 2
}

function railRowCount () {
  const n = Number(S && S.cfg && S.cfg.ui && S.cfg.ui.railRows)
  return [3, 4, 5].includes(n) ? n : 4
}

function fitRail (rows) {
  const host = $('rails')
  const grid = $('gridL')
  if (!host || !grid || !host.clientHeight) return
  const rootStyle = getComputedStyle(document.documentElement)
  const ratio = parseFloat(rootStyle.getPropertyValue('--tile-ratio')) || 1.5
  const gridStyle = getComputedStyle(grid)
  const gap = parseFloat(gridStyle.rowGap) || 12
  const columnGap = parseFloat(gridStyle.columnGap) || gap
  const padding = (parseFloat(gridStyle.paddingTop) || 0) + (parseFloat(gridStyle.paddingBottom) || 0)
  const paddingX = (parseFloat(gridStyle.paddingLeft) || 0) + (parseFloat(gridStyle.paddingRight) || 0)
  const available = Math.max(1, host.clientHeight - padding - gap * (rows - 1) - 2)
  const scale = uiZoom()
  const adaptive = (parseFloat(rootStyle.fontSize) || 16) / 16 / scale
  // Reserve a central area and size all four columns for the slider's 140% limit.
  const center = Math.min(innerWidth * .5, 630 * adaptive)
  const availableWidth = Math.max(1, (host.clientWidth - center - columnGap * 2 - paddingX * 2) / 4)
  const baseWidth = Math.min(196 * adaptive, availableWidth / 1.4, available / rows / ratio / 1.4)
  const width = Math.max(1, Math.floor(baseWidth * scale))
  document.documentElement.style.setProperty('--rail-w', width + 'px')
  document.documentElement.style.setProperty('--rail-h', (width * ratio) + 'px')
  const height = Math.ceil(rows * width * ratio + (rows - 1) * gap + padding)
  for (const id of ['gridL', 'gridR']) {
    const element = $(id)
    if (element) {
      element.style.height = height + 'px'
      element.style.maxHeight = height + 'px'
    }
  }
}

/** 设置里的「界面比例」，钳在滑块允许的范围里 */
function uiZoom () {
  const n = Number(S && S.cfg && S.cfg.ui && S.cfg.ui.scale)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.max(.75, Math.min(1.4, n))
}

function fillRail (box, list, quiet) {
  if (!box) return
  box.innerHTML = ''
  list.forEach((g, i) => {
    const el = makeTile(g, i, quiet)
    tileMap.set(String(g.id), el)
    box.appendChild(el)
  })
  // 滚到顶就不画顶部渐隐，滚到底就不画底部渐隐：
  // 不滚动时看起来就是干净的整行卡片，能滚的时候才露一点提示
  const sync = () => {
    const more = box.scrollHeight > box.clientHeight + 2
    const atTop = box.scrollTop <= 4
    const atBot = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
    box.classList.toggle('ovf-top', more && !atTop)
    box.classList.toggle('ovf-bot', more && !atBot)
  }
  box._sync = sync
  if (!box._scrollBound) {
    box._scrollBound = true
    box.addEventListener('scroll', () => box._sync && box._sync(), { passive: true })
  }
  box.scrollTop = 0
  requestAnimationFrame(sync)
}

let lastRailPaint = 0

function renderRails () {
  games = gameList()
  const rows = railRowCount()
  // 一屏放 rows 行，多的往下滚（滚轮 / 触控板），不裁也不丢
  const list = railList()
  // Each global row reads left to right across the four desktop columns.
  const left = []
  const right = []
  list.forEach((g, i) => (railSide(i) === 0 ? left : right).push(g))
  fitRail(rows)
  // 拖完顺序 / 改个开关会重建一遍卡片，这时候别重播入场动画，不然闪一下
  const quiet = performance.now() - lastRailPaint < 900
  lastRailPaint = performance.now()
  tileMap.clear()
  fillRail($('gridL'), left, quiet)
  fillRail($('gridR'), right, quiet)
  const empty = list.length === 0
  $('rails').hidden = empty
  $('railEmpty').hidden = !empty
  if ($('railSummary')) $('railSummary').textContent = `${list.length} 个`
  refreshTileStates()
  renderFocus()
}

/* ------------------------------------------------- 拖拽调整卡片位置 */

/* 四列共享一个全局顺序。拖到哪一格，就插到那一格，再按每侧两列排布。
   松手后整份顺序存进配置，下次启动还是这个样子。 */

const tileMap = new Map() // game.id -> 卡片元素
const DND = {
  el: null,        // 按下去的那张卡
  pointerId: 0,
  from: { x: 0, y: 0 },
  grab: { x: 0, y: 0 },   // 指针相对卡片左上角的偏移
  active: false,
  ghost: null,
  hole: null,      // 原位置上的虚线空格：告诉用户松手会落到这里
  list: [],        // 拖拽开始时的顺序（只含当前筛选出来的）
  idx: -1,
  x: 0,
  y: 0,
  raf: 0,
  suppressUntil: 0
}

function railTileOf (target) {
  if (!target || !target.closest) return null
  return target.closest('.rail-grid .tile')
}

function onRailDown (e) {
  if (libOpen || e.button !== 0 || e.pointerType !== 'mouse') return
  const el = railTileOf(e.target)
  if (!el) return
  DND.el = el
  DND.pointerId = e.pointerId
  DND.from = { x: e.clientX, y: e.clientY }
  DND.active = false
  window.addEventListener('pointermove', onRailMove, true)
  window.addEventListener('pointerup', onRailUp, true)
  window.addEventListener('pointercancel', onRailUp, true)
}

function onRailMove (e) {
  if (!DND.el) return
  if (!DND.active) {
    const dx = e.clientX - DND.from.x
    const dy = e.clientY - DND.from.y
    if (dx * dx + dy * dy < 36) return
    if (!startDrag(e)) return
  }
  DND.x = e.clientX
  DND.y = e.clientY
  if (DND.raf) return
  DND.raf = requestAnimationFrame(() => {
    DND.raf = 0
    moveGhost()
    reorderToCursor()
  })
}

function startDrag (e) {
  const el = DND.el
  const id = String(el.dataset.id || '')
  const list = railList().slice()
  const idx = list.findIndex((g) => String(g.id) === id)
  if (idx < 0) return false
  const r = el.getBoundingClientRect()
  DND.active = true
  DND.list = list
  DND.idx = idx
  DND.grab = { x: DND.from.x - r.left, y: DND.from.y - r.top }
  DND.x = DND.from.x
  DND.y = DND.from.y

  // 跟着鼠标走的浮层：直接克隆卡片，连封面一起带过来
  const ghost = el.cloneNode(true)
  ghost.className = 'tile tile-ghost'
  ghost.style.width = r.width + 'px'
  ghost.style.height = r.height + 'px'
  ghost.style.left = r.left + 'px'
  ghost.style.top = r.top + 'px'
  document.body.appendChild(ghost)
  DND.ghost = ghost
  el.classList.add('is-dragging')
  // 原位换成虚线空格（同样大小）：被拿起来的卡从原位消失，空格就是落点，
  // 别的卡让开时也会带着动画滑过去，不会「凭空换位置」
  const hole = document.createElement('div')
  hole.className = 'tile-hole'
  hole.style.width = r.width + 'px'
  hole.style.height = r.height + 'px'
  if (el.parentElement) {
    el.parentElement.insertBefore(hole, el)
    // 真卡先摘下来：DOM 里只留空格占位，避免重排时和自己打架
    el.remove()
  }
  DND.hole = hole
  document.body.classList.add('rail-dragging')
  hideAppBubble()
  hideCtx()
  // 拖出卡片范围后不能让鼠标穿透，否则事件直接丢了
  scheduleShape()
  try { el.setPointerCapture(e.pointerId) } catch {}
  return true
}

function moveGhost () {
  const gh = DND.ghost
  if (!gh) return
  const x = DND.x - DND.grab.x - parseFloat(gh.style.left || 0)
  const y = DND.y - DND.grab.y - parseFloat(gh.style.top || 0)
  gh.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(1.06)`
}

/** 离指针最近的那张卡就是目标位置 */
function nearestSlot (x, y) {
  let best = -1
  let bestD = Infinity
  DND.list.forEach((g, i) => {
    const el = tileMap.get(String(g.id))
    // 被拖的那张已经摘出 DOM（占位是 .tile-hole），不能参与吸附
    if (!el || el === DND.el || !el.isConnected) return
    const r = el.getBoundingClientRect()
    if (r.width < 2) return
    const dx = r.left + r.width / 2 - x
    const dy = r.top + r.height / 2 - y
    const d = dx * dx + dy * dy
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

function reorderToCursor () {
  if (!DND.active) return
  const target = nearestSlot(DND.x, DND.y)
  if (target < 0 || target === DND.idx) return
  const [item] = DND.list.splice(DND.idx, 1)
  DND.list.splice(target, 0, item)
  DND.idx = target
  placeTiles(true)
}

/** 按 DND.list 重新摆放两栏。appendChild / insertBefore 只搬节点，图片不会重新加载。
 *  被拖那张换成虚线空格占位，别的卡带着 FLIP 动画滑到新位置 */
function placeTiles (animate) {
  const L = $('gridL')
  const R = $('gridR')
  if (!L || !R) return
  const wantL = []
  const wantR = []
  DND.list.forEach((g, i) => {
    const el = tileMap.get(String(g.id))
    if (!el || el === DND.el) return
    ;(railSide(i) === 0 ? wantL : wantR).push(el)
  })
  if (DND.hole) {
    const col = railSide(DND.idx) === 0 ? wantL : wantR
    const at = Math.min(col.length, railSlot(Math.max(0, DND.idx)))
    col.splice(at, 0, DND.hole)
  }
  // FLIP：先记下每张卡原来的位置，DOM 搬完后再让它从原位滑回来
  const first = animate ? new Map() : null
  if (first) {
    for (const el of [...wantL, ...wantR]) {
      if (el !== DND.hole) first.set(el, el.getBoundingClientRect())
    }
  }
  ;[[L, wantL], [R, wantR]].forEach(([box, want]) => {
    want.forEach((el, i) => {
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null)
    })
    if (box._sync) box._sync()
  })
  if (first) flipTiles(first)
}

/** 让被挤开的卡从旧坐标滑到新坐标（不瞬移，眼睛才跟得住） */
function flipTiles (first) {
  const moved = []
  for (const [el, r] of first) {
    const nr = el.getBoundingClientRect()
    const dx = r.left - nr.left
    const dy = r.top - nr.top
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
    el.style.transition = 'none'
    el.style.transform = `translate(${dx}px, ${dy}px)`
    moved.push(el)
  }
  if (!moved.length) return
  requestAnimationFrame(() => {
    for (const el of moved) {
      el.classList.add('flip-anim')
      el.style.transition = ''
      el.style.transform = ''
    }
    setTimeout(() => {
      for (const el of moved) {
        el.classList.remove('flip-anim')
        el.style.transition = ''
      }
    }, 340)
  })
}

/** 松手：空格换成真卡，两栏按最终顺序落位 */
function settleTiles () {
  const L = $('gridL')
  const R = $('gridR')
  const el = DND.el
  if (DND.hole) { DND.hole.remove(); DND.hole = null }
  if (!el || !L || !R) return
  el.classList.remove('is-dragging')
  const wantL = []
  const wantR = []
  DND.list.forEach((g, i) => {
    const n = String(g.id) === String(el.dataset.id) ? el : tileMap.get(String(g.id))
    if (!n) return
    ;(railSide(i) === 0 ? wantL : wantR).push(n)
  })
  ;[[L, wantL], [R, wantR]].forEach(([box, want]) => {
    want.forEach((n, i) => {
      if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null)
    })
    if (box._sync) box._sync()
  })
}

function onRailUp () {
  window.removeEventListener('pointermove', onRailMove, true)
  window.removeEventListener('pointerup', onRailUp, true)
  window.removeEventListener('pointercancel', onRailUp, true)
  if (!DND.active) {
    DND.el = null
    return
  }
  commitOrder()
  settleTiles()
  if (DND.ghost) {
    DND.ghost.remove()
    DND.ghost = null
  }
  document.body.classList.remove('rail-dragging')
  DND.el = null
  DND.active = false
  // 松手后按当前热区恢复输入形状
  scheduleShape()
  // 松手这一下还会补一个 click，别让它顺手把游戏启动起来
  DND.suppressUntil = performance.now() + 400
}

/**
 * 把当前筛选下的新顺序映射回完整顺序：
 * 只挪被拖的这几张占的格子，没显示出来的游戏原地不动。
 */
function commitOrder () {
  const subset = DND.list.slice()
  const full = gameList()
  const set = new Set(subset.map((g) => String(g.id)))
  const slots = []
  full.forEach((g, i) => {
    if (set.has(String(g.id))) slots.push(i)
  })
  if (!slots.length || slots.length !== subset.length) return
  const out = full.slice()
  slots.forEach((slot, i) => { out[slot] = subset[i] })
  const ids = out.map((g) => String(g.id))
  S.gameOrder = ids
  auraCall('setGameOrder', ids)
}

/* --------------------------------------------------------- 游戏库 */

/* 这里刻意不用 PS5 手柄那套「悬停选中 + 确认键启动」：
   鼠标滑过只是高亮，点封面就启动，右键才有多余操作。 */

const SRC_TABS = [
  { id: 'all', label: '全部' },
  { id: 'steam', label: 'Steam' },
  { id: 'epic', label: 'Epic' },
  { id: 'local', label: '本地' }
]

function gameList () {
  const lib = (S.library || []).slice()
  if (!lib.length && S.games) lib.push(...(S.games.left || []), ...(S.games.right || []))
  return lib
}

function sourceLabel (g) {
  if (g.source === 'steam') return 'Steam'
  if (g.source === 'epic') return 'Epic'
  if (g.source === 'startmenu') return '开始菜单'
  if (g.kind === 'lnk') return '快捷方式'
  return '本地程序'
}

function hueOf (g) {
  if (g.hue != null) return g.hue
  let h = 0
  const name = String(g.name || '')
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360
  return h
}

function inTab (g, tab) {
  if (tab === 'all') return true
  if (tab === 'steam') return g.source === 'steam'
  if (tab === 'epic') return g.source === 'epic'
  return g.source !== 'steam' && g.source !== 'epic'
}

function viewGames () {
  const normalize = (value) => String(value || '').normalize('NFKC').toLocaleLowerCase()
  const terms = normalize(libQuery).trim().split(/\s+/).filter(Boolean)
  const list = games.filter((g) => {
    if (!inTab(g, libSrc)) return false
    const name = normalize(g.name)
    return terms.every((term) => name.includes(term))
  })
  if (libOrder === 'name') list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN', { numeric: true, sensitivity: 'base' }))
  if (libOrder === 'recent') {
    const played = (game) => typeof game.playedAt === 'number' ? game.playedAt : (Date.parse(game.playedAt) || 0)
    list.sort((a, b) => played(b) - played(a))
  }
  return list
}

function renderChips () {
  const box = $('libChips')
  box.innerHTML = ''
  if (!games.length) return
  for (const tab of SRC_TABS) {
    const n = games.filter((g) => inTab(g, tab.id)).length
    if (tab.id !== 'all' && !n) continue
    const b = document.createElement('button')
    b.className = 'chip'
    b.dataset.hot = ''
    b.classList.toggle('is-on', libSrc === tab.id)
    b.innerHTML = `${esc(tab.label)}<span class="n">${n}</span>`
    b.addEventListener('click', () => {
      if (libSrc === tab.id) return
      libSrc = tab.id
      renderLibrary()
    })
    box.appendChild(b)
  }
}

function renderLibrary () {
  const grid = $('libGrid')
  const empty = $('libEmpty')
  const focusedId = grid.contains(document.activeElement) ? document.activeElement.dataset.id : null
  grid.innerHTML = ''
  $('libCount').textContent = `${games.length} 项`
  $('libSort').value = libOrder
  $('libSearchClear').hidden = !libQuery
  renderChips()

  libView = viewGames()
  const filtered = libView.length !== games.length

  if (!libView.length) {
    empty.hidden = false
    $('libEmptyTitle').textContent = games.length ? '没有匹配的游戏' : '还没有游戏'
    $('libEmptySub').textContent = games.length
      ? '换个关键词，或选择左侧的「全部」。'
      : '从 Steam / Epic 导入，或者扫描开始菜单里已经装好的程序'
    $('libEmptyBtn').hidden = false
    $('libEmptyBtn').textContent = games.length ? '清除搜索与筛选' : '打开设置 →「资源库」'
    $('libSub').textContent = games.length ? '换个关键词试试' : '先往库里放点东西'
    $('libGlow').classList.remove('on')
    return
  }

  empty.hidden = true
  $('libSub').textContent = filtered ? `${libView.length} 项匹配的收藏` : '选择一段旅程'

  libView.forEach((g, i) => grid.appendChild(makeTile(g, i)))

  // 末尾放一个添加入口，省得为了加一个程序去翻设置
  const add = document.createElement('button')
  add.className = 'tile tile-add'
  add.dataset.hot = ''
  add.title = '打开设置添加游戏'
  add.innerHTML = `<div class="tile-art">${svg('plus')}</div><span class="tile-caption"><span class="tile-name">添加游戏</span><span class="tile-meta">打开资源库设置</span></span>`
  add.addEventListener('click', () => auraCall('openSettings'))
  grid.appendChild(add)

  setAmbient(libView[0])
  if (focusedId) {
    const tile = [...grid.children].find((el) => el.dataset.id === focusedId)
    if (tile) tile.focus({ preventScroll: true })
    else $('libSearch').focus({ preventScroll: true })
  }
}

/* 一张封面卡片：两侧栏和整页库共用，单击直接启动 */
function makeTile (g, i, quiet) {
  const b = document.createElement('button')
  b.className = 'tile'
  b.dataset.hot = ''
  b.dataset.id = g.id
  b.classList.toggle('is-launching', launchingGames.has(g.id))
  b.setAttribute('aria-busy', String(launchingGames.has(g.id)))
  b._game = g // 触屏长按弹菜单时要从元素反查游戏
  b.title = `${g.name} · ${sourceLabel(g)}`
  b.setAttribute('aria-label', `${g.name} · ${sourceLabel(g)}`)
  b.style.setProperty('--h', hueOf(g))
  b.style.animationDelay = Math.min((i || 0) * 12, 180) + 'ms'
  if (quiet) b.classList.add('no-in')
  b.innerHTML = tileArtHtml(g) +
    `<span class="tile-caption"><span class="tile-name">${esc(g.name)}</span><span class="tile-meta">${esc(sourceLabel(g))}</span></span>` +
    `<span class="tile-open" aria-hidden="true">${svg('chevR')}</span><span class="tile-live" aria-hidden="true"></span>`
  const running = apps[g.id]
  b.classList.toggle('is-running', !!(running && (running.h != null || running.tray)))

  const img = b.querySelector('.tile-img')
  if (img) {
    img.addEventListener('error', () => {
      // 本地缓存没了就换线上地址再试一次，两张都挂才退回图标 / 色块
      if (g.coverRemote && !img.dataset.retried && img.getAttribute('src') !== g.coverRemote) {
        img.dataset.retried = '1'
        img.src = g.coverRemote
        return
      }
      downgradeArt(b, g)
    })
  }

  b.addEventListener('pointerenter', () => { setAmbient(g); setFocusGame(g); showAppBubble(b, g) })
  b.addEventListener('focus', () => { setAmbient(g); setFocusGame(g) })
  b.addEventListener('pointerleave', () => { if (hoverGame === g) scheduleBubbleHide(); setFocusGame(null) })
  b.addEventListener('click', () => {
    // 刚刚拖完的那一下不算点击
    if (performance.now() < DND.suppressUntil) return
    onLaunch(b, g)
  })
  b.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (DND.active) return
    openCtx(e.clientX, e.clientY, g)
  })
  return b
}

/* 卡片悬停状态气泡：程序在运行时，悬停放大的同时旁边弹出聊天气泡。
   挂在 body 上用 fixed 定位——侧栏是滚动容器，挂卡片里会被 overflow 裁掉 */
/* 状态文案：tray = 只有进程没有窗口，别写「运行中」——用户会理解成「我明明没开」 */
function appStateText (a) {
  if (!a) return ''
  if (a.tray) return '后台驻留 · 没有窗口'
  if (a.fg) return '运行中 · 正在前台'
  if (a.min) return '运行中 · 最小化'
  return '运行中 · 在后台'
}

function refreshTileStates () {
  for (const tile of document.querySelectorAll('.tile[data-id]')) {
    const state = apps[tile.dataset.id]
    tile.classList.toggle('is-running', !!(state && (state.h != null || state.tray)))
  }
}

let bubbleShotTimer = null
let bubbleHideTimer = null

/* 延迟隐藏：鼠标从卡片移进气泡要经过一小段空隙，直接隐藏会让气泡永远点不到 */
function scheduleBubbleHide () {
  clearTimeout(bubbleHideTimer)
  bubbleHideTimer = setTimeout(() => { bubbleHideTimer = null; hideAppBubble() }, 260)
}

function hideAppBubble () {
  clearTimeout(bubbleHideTimer)
  bubbleHideTimer = null
  clearInterval(bubbleShotTimer)
  bubbleShotTimer = null
  const b = document.getElementById('appBubble')
  if (b) b.remove()
  hoverGame = null
  scheduleShape()
}

function showAppBubble (tile, g) {
  const a = apps[g.id]
  hideAppBubble()
  // 只有「运行中」才出现小窗口：没在运行就什么都不弹（点击卡片照样能启动）
  if (!a || (!a.h && !a.tray)) { hoverGame = null; return }
  hoverGame = g
  const r = tile.getBoundingClientRect()
  if (!r.width) return
  // 运行中：能截到就给实时画面；最小化 / 托盘 / UWP 截不到就退到图标 + 准确状态
  const art = g.coverUrl || g.coverRemote || g.iconUrl || ''
  const bubble = document.createElement('div')
  bubble.id = 'appBubble'
  bubble.className = 'app-bubble' + (a.fg ? ' live' : '')
  bubble.setAttribute('data-hot', '')
  bubble.innerHTML =
    '<div class="bubble-shot-wrap on">' +
      '<div class="bubble-fallback">' +
        (art ? `<img src="${esc(art)}" alt="" draggable="false">` : `<div class="bf-name">${esc(g.name)}</div>`) +
      '</div>' +
      '<img class="bubble-shot" alt="" draggable="false">' +
      '<img class="bubble-shot alt" alt="" draggable="false">' +
    '</div>' +
    `<div class="bubble-state">${esc(appStateText(a))}</div>`
  bubble.style.left = Math.round(r.left + r.width / 2) + 'px'
  bubble.style.top = Math.round(r.top - 6) + 'px'
  // 气泡本身可点 = 打开 / 切换到这个程序（与点卡片同效）
  bubble.addEventListener('pointerenter', () => clearTimeout(bubbleHideTimer))
  bubble.addEventListener('pointerleave', scheduleBubbleHide)
  bubble.addEventListener('click', () => {
    if (performance.now() < DND.suppressUntil) return
    hideAppBubble()
    onLaunch(tile, g)
  })
  document.body.appendChild(bubble)
  scheduleShape()

  // 有窗口句柄才做实时预览（托盘驻留没有句柄，只留图标与文字状态）
  if (a.h == null || !Number.isFinite(Number(a.h))) return
  const imgs = bubble.querySelectorAll('.bubble-shot')
  let front = imgs[0]
  let lastUrl = ''
  const pull = async () => {
    if (hoverGame !== g) return
    try {
      const s = await window.aura.windowShot(a.h)
      if (!s || !s.ok || !s.url || hoverGame !== g) return
      if (s.url === lastUrl) return
      lastUrl = s.url
      const state = bubble.querySelector('.bubble-state')
      if (state) state.textContent = s.cached ? '最小化 · 最后画面' : appStateText(a)
      // 先离屏解码，加载完成后交叉切换——换图不再闪
      const probe = new Image()
      probe.onload = () => {
        if (hoverGame !== g) return
        const back = front === imgs[0] ? imgs[1] : imgs[0]
        back.src = s.url
        back.classList.add('on')
        front.classList.remove('on')
        front = back
      }
      probe.src = s.url
    } catch { /* 截图失败保持图标气泡 */ }
  }
  pull()
  bubbleShotTimer = setInterval(pull, 2500) // 悬停期间低频刷新，窗口画面保持"活的"
}

/** 运行状态推送更新：只改状态文字，不重建气泡（重建会让预览每 1.5s 闪一次） */
function refreshHoverBubble () {
  if (!hoverGame) return
  const tile = document.querySelector(`.tile[data-id="${CSS.escape(hoverGame.id)}"]`)
  if (!tile) { hoverGame = null; return }
  const a = apps[hoverGame.id]
  // 程序退出了 → 小窗口跟着收起来（运行中才有，不是常驻）
  if (!a || (!a.h && !a.tray)) { hideAppBubble(); return }
  const bubble = document.getElementById('appBubble')
  if (!bubble) { showAppBubble(tile, hoverGame); return }
  const st = bubble.querySelector('.bubble-state')
  if (st) st.textContent = appStateText(a)
  bubble.classList.toggle('live', !!a.fg)
}

/** 封面 > 程序图标 > 名字色块，三级回退 */
function tileArtHtml (g) {
  if (g.coverUrl || g.coverRemote) {
    return `<div class="tile-art"><img class="tile-img" src="${esc(g.coverUrl || g.coverRemote)}" alt="" loading="lazy" draggable="false"></div>`
  }
  if (g.iconUrl) return iconArtHtml(g)
  const initial = String(g.name || '?').trim().slice(0, 1).toUpperCase()
  return `<div class="tile-art"><div class="tile-fallback" data-initial="${esc(initial)}">${esc(initial)}</div></div>`
}

/* 没有海报的程序：原图标居中，同一张图放大 + 模糊当背景，比纯色块有辨识度 */
function iconArtHtml (g) {
  const src = esc(g.iconUrl || '')
  return `<div class="tile-art tile-art-icon">` +
    `<img class="tile-icon-bg" src="${src}" alt="" draggable="false">` +
    `<span class="tile-icon-veil"></span>` +
    `<img class="tile-icon" src="${src}" alt="" draggable="false">` +
    `</div>`
}

function downgradeArt (b, g) {
  const box = b.querySelector('.tile-art')
  if (!box) return
  if (g.iconUrl) {
    const holder = document.createElement('div')
    holder.innerHTML = iconArtHtml(g)
    b.replaceChild(holder.firstElementChild, box)
    return
  }
  if (box.querySelector('.tile-fallback')) return
  box.className = 'tile-art'
  const initial = String(g.name || '?').trim().slice(0, 1).toUpperCase()
  box.innerHTML = `<div class="tile-fallback">${esc(initial)}</div>`
}

/* 只是背景氛围色，不参与任何选中逻辑 */
function setAmbient (g) {
  if (!g) return
  const glow = $('libGlow')
  if (g.coverUrl) {
    glow.style.backgroundImage = `url("${g.coverUrl}")`
    glow.classList.add('on')
  } else if (g.hue != null) {
    glow.style.backgroundImage = 'linear-gradient(140deg, var(--accent), var(--panel))'
    glow.classList.add('on')
  } else {
    glow.classList.remove('on')
  }
}

/* 桌面中央的信息区：鼠标停在哪张封面就显示哪款，没悬停时显示最近在玩的。
   两列封面中间那块空间本来就空着，放这个比留白有用。 */
let focusGame = null

function renderFocus () {
  const box = $('focus')
  if (!box) return
  // 只在真的悬停到某张封面时出现：默认挑一款塞在中间反而像「选错了东西」
  const g = focusGame
  if (!g || libOpen) { box.hidden = true; return }
  box.hidden = false
  $('focusKicker').textContent = sourceLabel(g)
  $('focusTitle').textContent = g.name || ''
  const parts = []
  const a = apps[g.id]
  if (a && (a.h != null || a.tray)) parts.push(appStateText(a))
  else if (g.playedAt) parts.push('上次启动 ' + new Date(g.playedAt).toLocaleDateString('zh-CN'))
  $('focusMeta').textContent = parts.join(' · ')
}

function setFocusGame (g) {
  if (focusGame === g) return
  focusGame = g
  renderFocus()
}

function openLib () {
  if (libOpen) { closeLib(); return }
  libraryReturnFocus = document.activeElement
  games = gameList()
  libOpen = true
  libQuery = ''
  libSrc = 'all'
  hideAppBubble()
  $('libSearch').value = ''
  $('library').hidden = false
  document.body.classList.add('lib-open')
  renderLibrary()
  renderDock()
  $('libScroll').scrollTop = 0
  $('libSearch').focus({ preventScroll: true })
  const focused = auraCall('setLibraryOpen', true)
  if (focused && focused.then) focused.then(() => {
    if (libOpen) $('libSearch').focus({ preventScroll: true })
  }).catch((err) => reportErr('library-focus', err))
  // 整块面板都在吃鼠标，热区切到全窗
  scheduleShape()
}

function closeLib () {
  if (!libOpen) return
  libOpen = false
  const released = auraCall('setLibraryOpen', false)
  if (released && released.catch) released.catch((err) => reportErr('library-focus', err))
  hideCtx()
  hideAppBubble()
  $('library').hidden = true
  document.body.classList.remove('lib-open')
  $('libGlow').classList.remove('on')
  renderDock()
  renderRails()
  if (libraryReturnFocus && libraryReturnFocus.isConnected && libraryReturnFocus !== document.body) {
    libraryReturnFocus.focus({ preventScroll: true })
  } else if (!$('dock').hidden) {
    $('dockLib').focus({ preventScroll: true })
  }
  libraryReturnFocus = null
  scheduleShape()
}

/* 方向键在网格里走位，回车直接启动（按钮原生行为） */
function moveFocus (delta) {
  const els = [...$('libGrid').children]
  if (!els.length) return
  const i = els.indexOf(document.activeElement)
  const next = i < 0
    ? (delta < 0 ? els.length - 1 : 0)
    : Math.max(0, Math.min(els.length - 1, i + delta))
  els[next].focus({ preventScroll: false })
}

function gridColumns () {
  const els = [...$('libGrid').children]
  if (!els.length) return 1
  const top = els[0].offsetTop
  let n = 0
  for (const el of els) {
    if (el.offsetTop !== top) break
    n++
  }
  return Math.max(1, n)
}

function scrollPage (dir) {
  const box = $('libScroll')
  const d = box.clientHeight * 0.9 * dir
  if (typeof box.scrollBy === 'function') box.scrollBy({ top: d, behavior: 'smooth' })
  else box.scrollTop += d
}

/* ------------------------------------------------------- 右键菜单 */

let ctxGame = null

function openCtx (x, y, g) {
  ctxGame = g
  const m = $('ctx')
  m.hidden = false
  m.style.left = '0px'
  m.style.top = '0px'
  const r = m.getBoundingClientRect()
  const w = r.width || 172
  const h = r.height || 120
  m.style.left = Math.min(x, Math.max(0, window.innerWidth - w - 8)) + 'px'
  m.style.top = Math.min(y, Math.max(0, window.innerHeight - h - 8)) + 'px'
  // 菜单开着的时候整窗接输入，不然移向菜单的路上就断在热区外了
  scheduleShape()
}

function hideCtx () {
  if (ctxGame) ctxGame = null
  const m = $('ctx')
  if (m.hidden) return
  m.hidden = true
  scheduleShape()
}

async function ctxAction (act) {
  const g = ctxGame
  hideCtx()
  if (!g) return
  if (act === 'launch') {
    const tile = [...document.querySelectorAll('.tile')].find((el) => el.dataset.id === String(g.id))
    await onLaunch(tile, g)
    return
  }
  if (act === 'reveal') {
    const ok = await window.aura.reveal(g.id)
    if (ok === false) toast('这条没有本地文件位置')
    return
  }
  if (act === 'remove') {
    await window.aura.remove(g.id)
    toast(`已移除「${g.name}」`)
  }
}

function markLaunching (id, busy) {
  for (const tile of document.querySelectorAll('.tile')) {
    if (tile.dataset.id !== String(id)) continue
    tile.classList.toggle('is-launching', busy)
    tile.setAttribute('aria-busy', String(busy))
  }
}

async function onLaunch (tile, game) {
  hideCtx()
  if (launchingGames.has(game.id)) return
  const a = apps[game.id]
  if (a && a.h != null) {
    toast('正在切换到「' + game.name + '」')
    auraCall('toggleApp', game.id)
    if (libOpen) closeLib()
    return
  }
  launchingGames.add(game.id)
  markLaunching(game.id, true)
  toast('正在启动「' + game.name + '」')
  try {
    const res = await window.aura.launch(game.id)
    if (!res || !res.ok) {
      toast((res && res.message) || '启动失败，请重试')
      return
    }
    toast('已启动「' + game.name + '」')
    if (libOpen) closeLib()
  } catch (err) {
    reportErr('launch', err)
    toast('启动失败：' + ((err && err.message) || '请重试'))
  } finally {
    launchingGames.delete(game.id)
    markLaunching(game.id, false)
  }
}

/* ---------------------------------------------------------- 播放器 */

async function setupPlayer () {
  setPlayingIcon(true)
  $('pPrev').innerHTML = svg('prev')
  $('pNext').innerHTML = svg('next')

  clearInterval(tickTimer)
  tickTimer = null
  renderPlayerMeta()

  if (!S.track) {
    applyProgress(0, 0)
    updateLyrics(0)
    return
  }

  // 直播歌曲（系统媒体会话 / Listen1）：没有本地音频，只跟随主进程推送
  if (S.track.live) {
    if (audio) {
      try { audio.pause() } catch {}
      audio = null
    }
    clearInterval(simTimer)
    simTimer = null
    liveClock = {
      time: S.playback.time || 0,
      duration: S.playback.duration || 0,
      playing: !!S.playback.playing,
      at: performance.now()
    }
    applyProgress(liveClock.time, liveClock.duration)
    setPlayingIcon(liveClock.playing)
    updateLyrics(liveClock.time)
    return
  }
  liveClock = null

  if (!S.isOwner) {
    // 只有主屏持有音频，其它屏仅同步进度与歌词
    applyProgress(S.playback.time || 0, S.playback.duration || 0)
    updateLyrics(S.playback.time || 0)
    return
  }

  if (S.track.url) {
    audio = new Audio()
    audio.src = S.track.url
    audio.preload = 'auto'
    audio.addEventListener('timeupdate', () => {
      if (dragging) return
      applyProgress(audio.currentTime, audio.duration || S.track.duration || 0)
      updateLyrics(audio.currentTime)
    })
    audio.addEventListener('ended', () => nextTrack())
    audio.addEventListener('error', () => toast('音频加载失败：' + S.track.title))
    audio.play().then(() => setPlayingIcon(true)).catch(() => setPlayingIcon(false))
  } else {
    simTime = S.playback.time || 0
    startSim()
  }

  tickTimer = setInterval(() => {
    const st = audio
      ? { time: audio.currentTime, duration: audio.duration || S.track.duration || 0, playing: !audio.paused, trackId: S.track.id }
      : { time: simTime, duration: S.track.duration || 0, playing: !!simTimer, trackId: S.track.id }
    window.aura.tick(st)
  }, 700)
}

function renderPlayerMeta () {
  const track = S.track
  const cover = $('pCover')
  const box = $('player')
  if (!track) {
    // 没歌时整块变成「打开 Listen1」的入口，别只留一行灰字
    box.classList.add('is-empty')
    $('pTitle').textContent = '未在播放'
    $('pArtist').textContent = S.musicSource === 'local' ? '本地音乐 · 在设置里添加目录' : '打开 Listen1'
    cover.style.backgroundImage = ''
    cover.innerHTML = svg('note')
    return
  }
  box.classList.remove('is-empty')
  $('pTitle').textContent = track.title
  $('pArtist').textContent = track.artist || track.album || (track.live ? 'Listen1' : '未知艺术家')
  if (track.coverUrl) {
    cover.style.backgroundImage = `url("${track.coverUrl}")`
    cover.innerHTML = ''
  } else {
    cover.style.backgroundImage = ''
    cover.innerHTML = svg('note')
  }
}

/** 左下角这块没歌时就是 Listen1 的快捷方式 */
async function openListen1 () {
  try {
    const r = await auraCall('openListen1')
    if (r && r.ok) toast('正在打开 Listen1…')
    else toast((r && r.message) || '没找到 Listen1，请先在设置 →「资源库」里添加')
  } catch {
    toast('打开 Listen1 失败')
  }
}

function startSim () {
  clearInterval(simTimer)
  simTimer = setInterval(() => {
    simTime += 0.25
    if (simTime > (S.track.duration || 189)) simTime = 0
    if (dragging) return
    applyProgress(simTime, S.track.duration || 189)
    updateLyrics(simTime)
  }, 250)
}

function setPlayingIcon (playing) {
  const button = $('pPlay')
  const state = playing ? 'pause' : 'play'
  if (button.dataset.playState === state) return
  button.dataset.playState = state
  button.innerHTML = svg(state)
}

function currentDuration () {
  if (liveClock && liveClock.duration) return liveClock.duration
  if (audio && isFinite(audio.duration) && audio.duration > 0) return audio.duration
  return (S.track && S.track.duration) || 0
}

function updateText (id, value) {
  const el = $(id)
  if (el.textContent !== value) el.textContent = value
}

function applyProgress (time, duration) {
  const d = duration || 0
  const pct = d > 0 ? Math.min(100, (time / d) * 100) : 0
  const position = pct + '%'
  if ($('barFill').style.width !== position) $('barFill').style.width = position
  if ($('barDot').style.left !== position) $('barDot').style.left = position
  updateText('tCur', fmt(time))
  updateText('tDur', fmt(d))
}

function currentPlayTime () {
  if (audio) return audio.currentTime
  if (liveClock) {
    const t = liveClock.time + (liveClock.playing ? (performance.now() - liveClock.at) / 1000 : 0)
    return liveClock.duration ? Math.min(t, liveClock.duration) : t
  }
  if (simTimer) return simTime
  return (S.playback && S.playback.time) || 0
}

function updateLyrics (time) {
  const box = $('lyrics')
  if (!box) return
  const lines = (S.track && S.track.lyricLines) || []
  // 直播歌曲（Listen1 / 网易云…）的歌词由主进程按名字联网找好再推下来，
  // 所以这里不再按 live 区分，只看有没有拿到带时间轴的行。
  if (!S.track || !lines.length || (S.cfg && S.cfg.ui && S.cfg.ui.showLyrics === false)) {
    if (!box.hidden || box.innerHTML) {
      box.hidden = true
      box.innerHTML = ''
    }
    lyricIdx = -2
    return
  }
  let idx = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].t <= time + 0.15) idx = i
    else break
  }
  box.hidden = false
  if (idx === lyricIdx) return
  lyricIdx = idx
  const cur = lines[idx]
  const nxt = lines[idx + 1]
  box.innerHTML =
    `<div class="l1">${esc(cur ? cur.text : '')}</div>` +
    (nxt ? `<div class="l2">${esc(nxt.text)}</div>` : '')
}

function togglePlay () {
  if (!S.track) { openListen1(); return }
  if (S.track.live) {
    window.aura.player('toggle')
    if (liveClock) {
      liveClock.playing = !liveClock.playing
      liveClock.at = performance.now()
      setPlayingIcon(liveClock.playing)
    }
    return
  }
  if (audio) {
    if (audio.paused) audio.play().then(() => setPlayingIcon(true)).catch(() => {})
    else { audio.pause(); setPlayingIcon(false) }
  } else if (S.track) {
    if (simTimer) { clearInterval(simTimer); simTimer = null; setPlayingIcon(false) } else { startSim(); setPlayingIcon(true) }
  }
}

/* ------------------------------ 进度条：点按 + 拖拽（含 SMTC 跳转） */

let dragging = false
let dragRatio = 0
let seekHoldAt = 0
let seekHoldTarget = 0
let pushMark = { time: -1, at: 0 }

function ratioAt (clientX) {
  const bar = $('progress').querySelector('.cc-bar').getBoundingClientRect()
  if (!bar.width) return 0
  return clamp01((clientX - bar.left) / bar.width)
}

function previewSeek (ratio) {
  const d = currentDuration()
  if (!d) return
  dragRatio = ratio
  applyProgress(ratio * d, d)
}

function seekTo (sec) {
  const d = currentDuration()
  const t = Math.max(0, Math.min(d || sec, sec))
  if (S.track && S.track.live) {
    // 交给主进程转发给 Listen1（SMTC TryChangePlaybackPosition）
    window.aura.player('seek', t)
    seekHoldAt = performance.now()
    seekHoldTarget = t
    if (liveClock) {
      liveClock.time = t
      liveClock.at = performance.now()
    } else {
      liveClock = { time: t, duration: d, playing: !!(S.playback && S.playback.playing), at: performance.now() }
    }
    applyProgress(t, d)
    updateLyrics(t)
    return
  }
  if (audio) {
    audio.currentTime = t
    applyProgress(t, d)
    updateLyrics(t)
    return
  }
  if (S.isOwner) {
    simTime = t
    applyProgress(t, d)
    updateLyrics(t)
    return
  }
  // 副屏：没有音频，让主屏去跳
  window.aura.player('seek', t)
  S.playback = { ...(S.playback || {}), time: t, duration: d }
  applyProgress(t, d)
  updateLyrics(t)
}

function bindProgress () {
  const box = $('progress')

  box.addEventListener('pointerdown', (e) => {
    if (!S.track) return
    dragging = true
    box.classList.add('dragging')
    previewSeek(ratioAt(e.clientX))
    try { box.setPointerCapture(e.pointerId) } catch {}
    e.preventDefault()
  })

  // 拖动时鼠标可能滑出进度条，所以监听整窗
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return
    previewSeek(ratioAt(e.clientX))
  })

  const end = (commit) => {
    if (!dragging) return
    dragging = false
    box.classList.remove('dragging')
    if (commit) {
      const d = currentDuration()
      seekTo(dragRatio * d)
    }
  }
  box.addEventListener('pointerup', () => end(true))
  box.addEventListener('pointercancel', () => end(false))
  window.addEventListener('pointerup', () => end(true))
}

/* -------------------------------------------------------------- 时钟 */

function startClock () {
  const tick = () => {
    const now = new Date()
    updateText('cTime', `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`)
    const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]
    updateText('cDate', `${now.getMonth() + 1}月${now.getDate()}日 ${wd}`)
  }
  tick()
  setInterval(tick, 1000)
  $('cWeather').hidden = true
  document.querySelector('.clock-dot').hidden = true
}

/* ------------------------------------------------------ Recently added files */

let recentState = { enabled: true, items: [], sources: [], scanning: true, error: '' }
let recentLoading = false

function addedTimeLabel (value) {
  const elapsed = Math.max(0, Date.now() - Number(value || 0))
  if (elapsed < 60000) return '刚刚'
  if (elapsed < 3600000) return Math.floor(elapsed / 60000) + ' 分钟前'
  if (elapsed < 86400000) return Math.floor(elapsed / 3600000) + ' 小时前'
  if (elapsed < 604800000) return Math.floor(elapsed / 86400000) + ' 天前'
  return new Date(Number(value)).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}

function recentSizeLabel (value) {
  const bytes = Math.max(0, Number(value) || 0)
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB'
  return Math.ceil(bytes / 1024) + ' KB'
}

function renderRecentFiles () {
  const panel = $('recentFiles')
  if (!panel) return
  panel.hidden = S?.cfg?.ui?.showRecentFiles === false
  if (panel.hidden) return
  const items = Array.isArray(recentState.items) ? recentState.items : []
  const sources = Array.isArray(recentState.sources) ? recentState.sources : []
  const list = $('recentList')
  list.innerHTML = items.map(item => {
    const source = sources.find(value => value.id === item.source)?.label || (item.source === 'desktop' ? '桌面' : '下载')
    const extension = String(item.extension || 'FILE').replace(/^\./, '').slice(0, 4).toUpperCase()
    return `<div class="recent-row" role="listitem"><button class="recent-open" type="button" data-recent-id="${esc(item.id)}" data-recent-action="open" aria-label="打开 ${esc(item.name)}"><span class="recent-type" aria-hidden="true">${esc(extension)}</span><span class="recent-copy"><span class="recent-name">${esc(item.name)}</span><span class="recent-meta">${esc(source)} · ${esc(addedTimeLabel(item.addedAt))} · ${esc(recentSizeLabel(item.size))}</span></span></button><button class="recent-reveal" type="button" data-recent-id="${esc(item.id)}" data-recent-action="reveal" aria-label="定位 ${esc(item.name)}" title="在文件夹中定位">${svg('folder')}</button></div>`
  }).join('')
  const status = $('recentStatus')
  status.hidden = items.length > 0 && !recentState.error
  status.textContent = recentState.error ? '部分文件夹暂时未就绪，点刷新重试。' : recentState.scanning || recentLoading ? '正在读取桌面与下载…' : '新添加到桌面或下载的文件会出现在这里。'
  $('recentRefresh').disabled = !!recentState.scanning || recentLoading
  $('recentRefresh').setAttribute('aria-busy', String(!!recentState.scanning || recentLoading))
}

async function loadRecentFiles (refresh = false) {
  if (recentLoading || S?.cfg?.ui?.showRecentFiles === false) return
  recentLoading = true
  renderRecentFiles()
  try {
    const value = await auraCall(refresh ? 'refreshRecentFiles' : 'recentFiles')
    if (value && Array.isArray(value.items)) recentState = value
    else recentState = { ...recentState, items: [], scanning: false, error: 'unavailable' }
  } catch {
    recentState = { ...recentState, scanning: false, error: 'unavailable' }
  } finally {
    recentLoading = false
    renderRecentFiles()
  }
}

function setupRecentFiles () {
  $('recentRefresh').innerHTML = svg('refresh')
  $('recentRefresh').addEventListener('click', () => loadRecentFiles(true))
  $('recentList').addEventListener('click', async event => {
    const button = event.target.closest('button[data-recent-id]')
    if (!button || button.disabled) return
    button.disabled = true
    try {
      const method = button.dataset.recentAction === 'reveal' ? 'revealRecentFile' : 'openRecentFile'
      const result = await auraCall(method, button.dataset.recentId)
      if (!result?.ok) {
        const moved = ['FILE_MISSING', 'FILE_CHANGED', 'INVALID_ID'].includes(result?.code)
        toast(moved ? '文件已移走或更名，正在更新列表。' : '文件操作未完成，请刷新后重试。')
        if (moved) loadRecentFiles(true)
      }
    } catch { toast('文件操作未完成，请刷新后重试。') }
    finally { button.disabled = false }
  })
  if (typeof window.aura.onRecentFiles === 'function') {
    window.aura.onRecentFiles(value => {
      if (value && Array.isArray(value.items)) { recentState = value; renderRecentFiles() }
    })
  }
  loadRecentFiles()
}

/* ------------------------------------------------------------ 渲染入口 */

function render () {
  const cardOpacity = S.cfg.ui.cardOpacity
  document.documentElement.style.setProperty('--card-opacity', Number.isFinite(cardOpacity) ? Math.max(0, Math.min(1, cardOpacity)) : 1)
  window.auraTheme?.setOpacity(S.cfg.ui.panelOpacity)
  applyScale()
  applyWallpaper()
  document.body.classList.toggle('lowfx', !!S.cfg.ui.lowFx)

  renderDock()

  const ui = S.cfg.ui
  padEnabled = ui.gamepad !== false
  if (!padEnabled && PAD.on) padExit()
  $('player').hidden = ui.showPlayer === false
  $('clockbox').hidden = ui.showClock === false
  if (ui.showLyrics === false) $('lyrics').hidden = true
  renderRecentFiles()

  if (libOpen) {
    games = gameList()
    renderLibrary()
  } else {
    renderRails()
  }
  // 桌面上的卡片（rail / 库网格）位置变了 → 告诉 Ryza，让它知道能坐在哪
  publishCards()
  // 歌词是异步回来的（本地无 .lrc / 直播歌曲要联网找），
  // 配置一到就按当前时间重排一次，不然要等下一次进度推送才出现
  updateLyrics(currentPlayTime())
}

/* ------------------------------------------------------- 输入热区上报 */

/* 空白处要透出桌面，但不能靠「光标轮询命中后切换穿透」——那套对触屏无效：
   手指点下去光标才瞬间跳过去，轮询根本来不及解除穿透，这一下就点到桌面
   后面去了。现在窗口整窗穿透 + forward 转发鼠标事件，渲染层自己维护热区
   矩形，光标进热区才关穿透（状态变化才发 IPC）。 */

/* ------------------------------------------------ launcher（替代任务栏） */

function setupLauncher () {
  // 预览 / 冒烟环境里 aura 只有一部分接口，这里逐个判存在，缺哪个都不炸
  const on = (name, cb) => {
    try { if (typeof window.aura[name] === 'function') window.aura[name](cb) } catch {}
  }
  const call = (name, ...args) => {
    try { return typeof window.aura[name] === 'function' ? window.aura[name](...args) : null } catch { return null }
  }

  // 运行状态推送：刷新悬停气泡（所有软件都要有，不只是有窗口句柄的那些）
  on('onApps', (m) => {
    apps = m || {}
    refreshTileStates()
    refreshHoverBubble()
  })
  // 切换结果反馈：切不动时直接告诉用户原因
  on('onToggleResult', (r) => {
    if (!r.ok) toast('切换失败：' + (r.err || '未知错误'))
    else if (!r.act) toast('窗口没能置前——如果目标程序是管理员权限运行的，需要以管理员身份运行 AuraDesk 才能切换')
  })
  on('onVolume', (s) => {
    vol = s || { v: null, m: false }
    renderCtlVol()
  })
  on('onDevs', (s) => {
    devs = s || { out: [], in: [], cur: '', curIn: '' }
    renderDevList()
  })
  // 前台窗口：手柄模式只在「桌面在前面」时才接管，打游戏时绝不抢手柄
  on('onFg', (f) => { lastFg = f || null })
  // 手柄归属屏（鼠标在哪块屏，手柄就归那块屏处理）
  on('onPadHost', (k) => { if (S && k) S.padHost = k })

  // 初始状态
  const st = call('appState')
  if (st && st.then) st.then((m) => { apps = m || {}; refreshTileStates() }).catch(() => {})
  const vs = call('volumeState')
  if (vs && vs.then) vs.then((s) => { vol = s || vol; renderCtlVol() }).catch(() => {})
  const fg = call('fgInfo')
  if (fg && fg.then) fg.then((f) => { lastFg = f || null }).catch(() => {})

  // 侧栏 / 库滚动时气泡会漂，直接收掉
  for (const el of document.querySelectorAll('.rail-grid, #libScroll')) {
    el.addEventListener('scroll', hideAppBubble, { passive: true })
  }

  bindDevPop()
}

/* ------------------ 音量 / 输出设备 / 输入设备：侧栏按钮 + 贴按钮的面板 ------------------ */

let devFlow = 'out'
let devPopTimer = null
let lastFg = null

function bindDevPop () {
  $('dockOut').addEventListener('click', () => toggleDevPop('out'))
  $('dockIn').addEventListener('click', () => toggleDevPop('in'))
  $('dockTasks').addEventListener('click', async () => {
    const button = $('dockTasks')
    if (button.disabled) return
    button.disabled = true
    closeDevPop()
    try {
      const result = await auraCall('openTaskManager')
      if (!result?.ok) toast(result?.message || '打开任务管理器失败，请重试')
    } catch { toast('打开任务管理器失败，请重试') }
    finally { button.disabled = false }
  })
  $('devPopClose').addEventListener('click', () => closeDevPop())

  const pop = $('devPop')
  pop.addEventListener('pointerenter', () => clearTimeout(devPopTimer))
  pop.addEventListener('pointerleave', scheduleDevClose)
  for (const id of ['dockOut', 'dockIn']) {
    $(id).addEventListener('pointerenter', () => clearTimeout(devPopTimer))
    $(id).addEventListener('pointerleave', scheduleDevClose)
  }
  // 点面板以外的地方收起
  document.addEventListener('pointerdown', (e) => {
    if (pop.hidden) return
    if (e.target.closest && e.target.closest('#devPop, #dockOut, #dockIn')) return
    closeDevPop()
  }, true)
}

function toggleDevPop (flow) {
  const pop = $('devPop')
  if (!pop.hidden && devFlow === flow) { closeDevPop(); return }
  openDevPop(flow)
}

function openDevPop (flow) {
  devFlow = flow
  const pop = $('devPop')
  pop.hidden = false
  $('devPopTitle').textContent = flow === 'out' ? '输出设备' : '输入设备'
  $('devPopVol').hidden = flow !== 'out'
  $('dockOut').classList.toggle('is-active', pop.hidden === false && flow === 'out')
  $('dockIn').classList.toggle('is-active', pop.hidden === false && flow === 'in')
  renderDevList()
  auraCall('audioDevs')
  positionDevPop()
  scheduleDevClose()
  scheduleShape()
}

function closeDevPop () {
  const pop = $('devPop')
  if (!pop || pop.hidden) return
  pop.hidden = true
  $('dockOut').classList.remove('is-active')
  $('dockIn').classList.remove('is-active')
  clearTimeout(devPopTimer)
  scheduleShape()
}

function scheduleDevClose () {
  clearTimeout(devPopTimer)
  devPopTimer = setTimeout(() => closeDevPop(), 6000)
}

/** 面板贴着按钮右侧弹出，垂直方向跟着按钮走，越界自动收回屏幕内 */
function positionDevPop () {
  const pop = $('devPop')
  if (!pop || pop.hidden) return
  const btn = devFlow === 'out' ? $('dockOut') : $('dockIn')
  if (!btn) return
  const b = btn.getBoundingClientRect()
  if (!b.width) return
  const w = pop.offsetWidth || 248
  const h = pop.offsetHeight || 200
  const left = Math.max(12, Math.min(window.innerWidth - w - 12, b.left + b.width / 2 - w / 2))
  const top = Math.max(12, Math.min(window.innerHeight - h - 12, b.top - h - 14))
  pop.style.left = Math.round(left) + 'px'
  pop.style.top = Math.round(top) + 'px'
}

function renderDevList () {
  const box = $('devPopList')
  if (!box) return
  const list = devFlow === 'out' ? devs.out : devs.in
  const cur = devFlow === 'out' ? devs.cur : devs.curIn
  const frag = document.createDocumentFragment()
  for (const d of (list || [])) {
    const b = document.createElement('button')
    b.className = 'ctl-dev' + (d.id === cur ? ' cur' : '')
    b.title = d.name
    b.textContent = d.name || d.id
    b.addEventListener('click', () => {
      auraCall('setDev', devFlow, d.id)
      toast('已切换到 ' + (d.name || d.id))
      // 系统改默认设备要一点时间，稍后再拉一次让勾选跟上
      setTimeout(() => { auraCall('audioDevs'); scheduleDevClose() }, 400)
    })
    frag.appendChild(b)
  }
  if (!(list || []).length) {
    const e = document.createElement('div')
    e.className = 'ctl-dev-empty'
    e.textContent = '没有设备'
    frag.appendChild(e)
  }
  box.replaceChildren(frag)
  positionDevPop()
}

function renderCtlVol () {
  const v = $('ctlVol')
  if (!v) return
  v.value = vol.v == null ? 0 : vol.v
  $('ctlVolNum').textContent = vol.v == null ? '--' : String(vol.v)
  $('ctlMute').classList.toggle('on', !!vol.m)
  renderDockAudio()
}

let ctlLastSent = 0
function bindCtlVol () {
  $('ctlVol').addEventListener('input', (e) => {
    const v = Number(e.target.value)
    $('ctlVolNum').textContent = String(v)
    vol.v = v
    vol.m = false
    renderCtlVol()
    const now = Date.now()
    if (now - ctlLastSent > 90) {
      ctlLastSent = now
      auraCall('volume', v)
    }
  })
  $('ctlVol').addEventListener('change', (e) => auraCall('volume', Number(e.target.value)))
  $('ctlMute').addEventListener('click', () => auraCall('mute'))
}

/* 热区：v0.3.38 弃用 setShape（SetWindowRgn 裁剪视觉 → 角色区域灰框、拖动被裁）。
   新架构：窗口整窗穿透 + forward 转发鼠标事件，这里维护热区矩形并在 mousemove
   里判断光标是否落在热区内，动态切换穿透（状态变化才 IPC）。 */

let shapeRaf = 0
let hotRects = []
let mouseHot = false
const lastMouse = { x: -1, y: -1 }

function hitHot (x, y) {
  for (const r of hotRects) {
    if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return true
  }
  return false
}

/* 原生 title tooltip 残留双保险：窗口切回穿透后原生 tooltip 控件收不到「鼠标离开」，
 * 白框会永久压在屏幕最上层。离开热区时把全部 title 暂存进 data-title 并清空属性
 * （tooltip 失去内容必然消失），回到热区再还回去；主进程另有 sendInputEvent 兜底 */
function sweepTitles (off) {
  try {
    for (const el of document.querySelectorAll('[title], [data-title]')) {
      if (off) {
        if (el.hasAttribute('title')) {
          el.dataset.title = el.getAttribute('title')
          el.removeAttribute('title')
        }
      } else if (el.dataset && el.dataset.title != null) {
        el.setAttribute('title', el.dataset.title)
        delete el.dataset.title
      }
    }
  } catch {}
}

function applyMouseHot (hot) {
  if (hot === mouseHot) return
  mouseHot = hot
  document.body.classList.toggle('mouse-hot', hot)
  sweepTitles(!hot) // 离开热区清 title 杀残留 tooltip，回来再还原
  try { window.aura.ignoreMouse(!hot) } catch {}
}

function computeShape () {
  // 库面板打开 / 拖拽中 / 右键菜单开着 = 整窗都要接输入
  let rects
  if (libOpen || DND.active || !$('ctx').hidden) {
    rects = [{ x: 0, y: 0, width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) }]
  } else {
    rects = []
    for (const el of document.querySelectorAll('[data-hot]')) {
      if (el.closest('[hidden]')) continue
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      rects.push({
        x: Math.max(0, Math.floor(r.left)),
        y: Math.max(0, Math.floor(r.top)),
        width: Math.ceil(Math.min(r.width, window.innerWidth)),
        height: Math.ceil(Math.min(r.height, window.innerHeight))
      })
    }
  }
  hotRects = rects
  // 冒烟测试的调试出口：等效于旧版的 __lastShape
  try { window.__hotRects = rects } catch {}
  // 布局变化后光标命中状态可能翻转（如面板弹出/收起），立即校正一次
  applyMouseHot(hitHot(lastMouse.x, lastMouse.y))
}

function scheduleShape () {
  if (shapeRaf) return
  shapeRaf = requestAnimationFrame(() => {
    shapeRaf = 0
    computeShape()
  })
}

function bindShape () {
  // 卡片增删 / 菜单开关 / 拖拽浮层都会改热区；rAF 合并
  new MutationObserver(scheduleShape).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden', 'class', 'style']
  })
  window.addEventListener('resize', scheduleShape)
  window.addEventListener('blur', () => applyMouseHot(false))
  document.addEventListener('visibilitychange', () => { if (document.hidden) applyMouseHot(false) })
  window.addEventListener('contextmenu', (e) => e.preventDefault())

  // 穿透状态下 forward 仍转发 mousemove；可点状态下窗口正常收。两种状态都能走到这
  document.addEventListener('mousemove', (e) => {
    lastMouse.x = e.clientX
    lastMouse.y = e.clientY
    applyMouseHot(hitHot(e.clientX, e.clientY))
  }, { passive: true })

  // 光标离开窗口全部热区（如移出右键菜单）时收掉还开着的菜单
  document.addEventListener('pointerleave', () => {
    if (!$('ctx').hidden) hideCtx()
  })

  // 点菜单以外的地方关闭菜单（热区内点空白 = 点在窗口上，事件能收到）
  document.addEventListener('pointerdown', (e) => {
    if ($('ctx').hidden) return
    if (e.target.closest && e.target.closest('#ctx')) return
    hideCtx()
  }, true)

  bindLongPress()
  computeShape()
}

/* ---- 触屏长按 = 右键 ----
   Windows 桌面版 Chromium 长按不产生 contextmenu，手动补一个：
   手指按住卡片 450ms 不动（±10px 内）就弹菜单；笔的侧键本来就走
   真 contextmenu 事件，不用管。 */

const LP = { id: -1, timer: 0, x: 0, y: 0, game: null, consumed: false }

function cancelLP () {
  if (LP.timer) { clearTimeout(LP.timer); LP.timer = 0 }
  if (LP.consumed) DND.suppressUntil = performance.now() + 500
  LP.id = -1
  LP.game = null
  LP.consumed = false
}

function bindLongPress () {
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || DND.active) return
    const t = e.target.closest ? e.target.closest('.tile') : null
    const g = t && t._game
    if (!g) return
    cancelLP()
    LP.id = e.pointerId
    LP.x = e.clientX
    LP.y = e.clientY
    LP.game = g
    LP.timer = setTimeout(() => {
      LP.timer = 0
      if (DND.active || !LP.game) return
      LP.consumed = true
      openCtx(LP.x, LP.y, LP.game)
      // Keep the gesture consumed until release, even after a long hold.
      DND.suppressUntil = performance.now() + 500
    }, 450)
  }, true)
  document.addEventListener('pointermove', (e) => {
    if (e.pointerId !== LP.id || !LP.timer) return
    const dx = e.clientX - LP.x
    const dy = e.clientY - LP.y
    if (dx * dx + dy * dy > 100) cancelLP()
  }, true)
  document.addEventListener('pointerup', cancelLP, true)
  document.addEventListener('pointercancel', cancelLP, true)
}

/* ============================================================
   手柄模式（Xbox 手柄，含精英二代）
   - 桌面层在前面时，一动手柄自动进入；一动鼠标立刻退出
   - PS5 式操作逻辑：方向键 / 左摇杆移动焦点，A 启动，B 返回
   ============================================================ */

const PAD_BTN = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15
}

let padEnabled = true

/** 原始输入探针：设备识别到了、但按键完全没反应时，靠这条日志区分
 *  「Chromium 读不到按键」（Steam Input 独占 / 手柄 profile）与「读到了但判定不让接管」 */
let padRawAt = 0
function padRawLog (p, dir) {
  const now = Date.now()
  if (now - padRawAt < 3000) return
  padRawAt = now
  const names = []
  for (const k of Object.keys(PAD_BTN)) if (padPressed(p, PAD_BTN[k])) names.push(k)
  padLog('收到输入: ' + (names.join('+') || '—') + (dir ? ' 摇杆=' + dir : '') +
    ' mapping=' + (p.mapping || '?') + ' 处理=' + padCanHost())
}

const PAD = {
  on: false,
  padId: '',
  prev: new Map(),
  dir: '',
  nextAt: 0,
  focusEl: null
}

/** 手柄相关诊断写进 main.log（[renderer] 前缀），实物调试只看日志就够 */
function padLog (msg) {
  try {
    if (window.aura && window.aura.reportError) window.aura.reportError('pad', '[pad] ' + msg, '')
  } catch {}
}

function padPressed (p, i) {
  const b = p && p.buttons && p.buttons[i]
  return !!(b && (b.pressed || b.value > .5))
}

/** 焦点候选：库铺开时是整页网格，否则是两栏封面 */
function padList () {
  const box = libOpen ? $('libGrid') : null
  if (box) return [...box.querySelectorAll('.tile')]
  return [...document.querySelectorAll('.rail-grid .tile')]
}

/** 桌面 shell / 我们自己的窗口：这些在前台就是「在桌面上」 */
const PAD_SHELL_PN = /^(explorer|program manager|progman|workerw|searchhost|shellexperiencehost|startmenuexperiencehost|applicationframehost|auradesk|ryza assistant)$/

/** 前台窗口是不是库里某个程序的窗口（本地游戏、播放器…） */
function padCardWindow (h) {
  if (h == null) return false
  const n = Math.trunc(Number(h))
  if (!Number.isFinite(n)) return false
  return Object.keys(apps).some((id) => {
    const a = apps[id]
    return a && a.h != null && Math.trunc(Number(a.h)) === n
  })
}

/** 该不该接管手柄。判据不是「前台必须是桌面」——那样任何窗口在前台（浏览器、微信）
 *  都会判成「不在桌面」，手柄插上完全没反应。改为「只有真的被占用才让路」：
 *  · 桌面 shell 在前台 → 接管
 *  · 前台是商店游戏（Steam/Epic 卡） → 让给游戏
 *  · 前台全屏且是库里某个程序（本地游戏 / 全屏播放器） → 让给它
 *  · 其余（浏览器、聊天、文件窗口…） → 接管（它们本来也不吃手柄） */
function padDesktopFront () {
  if (libOpen) return true
  const f = lastFg
  if (!f) return true
  if (PAD_SHELL_PN.test(String(f.pn || '').toLowerCase())) return true
  if (f.game) return false
  if (f.full && padCardWindow(f.h)) return false
  return true
}

function padShowFocus (el) {
  if (!el) return
  if (PAD.focusEl && PAD.focusEl !== el) PAD.focusEl.classList.remove('pad-focus')
  PAD.focusEl = el
  el.classList.add('pad-focus')
  hideAppBubble()
  try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }) } catch {}
  scheduleShape()
}

/** 空间导航：按屏幕位置找那个方向上最近的一张卡，和看起来的布局一致 */
function padMove (dir) {
  const list = padList()
  if (!list.length) return
  if (!PAD.focusEl || !list.includes(PAD.focusEl)) { padShowFocus(list[0]); return }
  const cur = PAD.focusEl.getBoundingClientRect()
  const cx = cur.left + cur.width / 2
  const cy = cur.top + cur.height / 2
  let best = null
  let bestScore = Infinity
  for (const el of list) {
    if (el === PAD.focusEl) continue
    const r = el.getBoundingClientRect()
    if (r.width < 2) continue
    const dx = r.left + r.width / 2 - cx
    const dy = r.top + r.height / 2 - cy
    let prim
    let sec
    if (dir === 'left') { if (dx > -cur.width * .3) continue; prim = -dx; sec = Math.abs(dy) }
    else if (dir === 'right') { if (dx < cur.width * .3) continue; prim = dx; sec = Math.abs(dy) }
    else if (dir === 'up') { if (dy > -cur.height * .3) continue; prim = -dy; sec = Math.abs(dx) }
    else { if (dy < cur.height * .3) continue; prim = dy; sec = Math.abs(dx) }
    if (sec > prim * 1.8 + 60) continue
    const score = prim + sec * 1.2
    if (score < bestScore) { bestScore = score; best = el }
  }
  if (best) padShowFocus(best)
}

function padEnter (p) {
  if (PAD.on) return
  PAD.on = true
  document.body.classList.add('pad-mode')
  const hint = $('padHint')
  if (hint) hint.hidden = false
  // 进门这一下按住的键先记成旧状态，别立刻当成一次新的确认
  PAD.prev.clear()
  for (const k of Object.keys(PAD_BTN)) PAD.prev.set(k, padPressed(p, PAD_BTN[k]))
  PAD.dir = ''
  hideAppBubble()
  hideCtx()
  PAD.focusEl = null
  const list = padList()
  if (list.length) padShowFocus(list[0])
  padLog('进入手柄模式（前台=' + (lastFg ? lastFg.pn + '/' + lastFg.t : '桌面') + '）')
  toast('手柄模式：A 启动 · B 返回 · 动鼠标退出')
  scheduleShape()
}

function padExit () {
  if (!PAD.on) return
  padLog('退出手柄模式')
  PAD.on = false
  PAD.dir = ''
  document.body.classList.remove('pad-mode')
  if (PAD.focusEl) {
    PAD.focusEl.classList.remove('pad-focus')
    PAD.focusEl = null
  }
  const hint = $('padHint')
  if (hint) hint.hidden = true
  scheduleShape()
}

function padConfirm () {
  const el = PAD.focusEl || padList()[0]
  if (!el) return
  padShowFocus(el)
  el.click() // 复用鼠标那套：运行中切换窗口、没运行就启动
}

function padBack () {
  if (!$('ctx').hidden) { hideCtx(); return }
  if (libOpen) {
    closeLib()
    PAD.focusEl = null
    const list = padList()
    if (list.length) padShowFocus(list[0])
    return
  }
  padExit()
}

function padToggleLib () {
  if (libOpen) closeLib()
  else openLib()
  PAD.focusEl = null
  const list = padList()
  if (list.length) padShowFocus(list[0])
}

/** LB / RB 在「全部 / Steam / Epic / 本地」之间切 */
function padCyclePlat (d) {
  const ids = platDefs().map((x) => x.id)
  if (!ids.length) return
  let i = ids.indexOf(railSrc)
  if (i < 0) i = 0
  railSrc = ids[(i + d + ids.length) % ids.length]
  renderRails()
  PAD.focusEl = null
  const list = padList()
  if (list.length) padShowFocus(list[0])
  const def = PLAT_DEFS.find((x) => x.id === railSrc)
  toast(def ? def.label : '全部游戏')
}

/** 手柄由哪块屏处理：鼠标所在的那块（主进程广播）。不能再用 isOwner ——
 *  卡片条放在副屏时 isOwner 恒 false，手柄轮询会被整段跳过（按了毫无反应）。 */
function padCanHost () {
  if (!S) return false
  const host = S.padHost
  if (host) return S.key === host
  return !!S.isOwner
}

/** 每帧读一次手柄状态；没有手柄 / 不是归属屏就什么都不做 */
function padTick () {
  // 桌面层被隐藏时（window.hide()）绝不接管手柄，否则按 A 会在看不见的界面里乱启动
  if (!padEnabled || !navigator.getGamepads || DND.active) return
  // 归属切到别的屏了（鼠标挪走）：本屏立刻退出，别让两块屏各留一份手柄模式
  if (!padCanHost()) { if (PAD.on) padExit(); return }
  if (document.hidden) { if (PAD.on) padExit(); return }
  const pads = navigator.getGamepads()
  let p = null
  for (const g of pads) {
    if (g && g.connected) { p = g; break }
  }
  if (!p) {
    if (PAD.on) padExit()
    if (PAD.padId) { padLog('手柄断开'); PAD.padId = '' }
    return
  }
  if (p.id !== PAD.padId) {
    PAD.padId = p.id
    padLog('检测到手柄：' + p.id + '（轴 ' + p.axes.length + ' / 键 ' + p.buttons.length + '）')
  }
  if (PAD.on && !padDesktopFront()) { padExit(); return }

  const ax = p.axes[0] || 0
  const ay = p.axes[1] || 0
  let dir = ''
  if (Math.abs(ax) > .55 || Math.abs(ay) > .55) {
    dir = Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? 'right' : 'left') : (ay > 0 ? 'down' : 'up')
  }

  let act = !!dir
  if (!act) {
    for (let i = 0; i < 16 && !act; i++) act = padPressed(p, i)
  }
  if (act) padRawLog(p, dir)

  if (!PAD.on) {
    if (!act) return
    if (!padDesktopFront()) return
    padEnter(p)
    return
  }

  const now = performance.now()
  if (!dir) {
    if (padPressed(p, PAD_BTN.LEFT)) dir = 'left'
    else if (padPressed(p, PAD_BTN.RIGHT)) dir = 'right'
    else if (padPressed(p, PAD_BTN.UP)) dir = 'up'
    else if (padPressed(p, PAD_BTN.DOWN)) dir = 'down'
  }
  if (dir) {
    // 按住不放：先停 400ms 再以 120ms 连发，跟 PS5 的列表滚动一个手感
    if (dir !== PAD.dir) {
      PAD.dir = dir
      PAD.nextAt = now + 400
      padMove(dir)
    } else if (now >= PAD.nextAt) {
      PAD.nextAt = now + 120
      padMove(dir)
    }
  } else {
    PAD.dir = ''
  }

  const edge = (name) => {
    const is = padPressed(p, PAD_BTN[name])
    const was = !!PAD.prev.get(name)
    PAD.prev.set(name, is)
    return is && !was
  }
  if (edge('A')) padConfirm()
  if (edge('B')) padBack()
  if (edge('X')) padToggleLib()
  if (edge('Y')) { toast('设置'); auraCall('openSettings') }
  if (edge('LB')) padCyclePlat(-1)
  if (edge('RB')) padCyclePlat(1)
  if (edge('LT')) { auraCall('player', 'prev'); toast('上一首') }
  if (edge('RT')) { auraCall('player', 'next'); toast('下一首') }
  if (edge('VIEW')) { auraCall('showDesktop'); toast('显示桌面') }
  if (edge('MENU')) toggleDevPop('out')
}

/* 轮询绝不能挂在 rAF 上：桌面层是置底透明窗口，被普通窗口覆盖时 Chromium 会暂停
   BeginFrame，rAF 跟着冻结（渲染循环早就改成 setInterval 了，手柄轮询当初漏掉）
   → 表现就是「插着手柄怎么按都没反应」。33ms ≈ 30Hz，操作手感足够。 */
let padTimer = null
let padDiagAt = 0
let padDiagSig = ''

/** 限频诊断：把「有没有识别到手柄 / 为什么没接管」写进 main.log 的 [renderer] pad 行 */
function padDiag (pads) {
  const now = Date.now()
  if (now - padDiagAt < 5000) return
  padDiagAt = now
  const ids = [...(pads || [])].filter(Boolean).map((g) => g.id).join(' | ')
  const f = lastFg
  const sig = [ids || '无', padEnabled, !!(S && S.isOwner), S && S.padHost, S && S.key, document.hidden, f ? f.pn : '', f ? !!f.game : '', f ? !!f.full : ''].join('|')
  if (sig === padDiagSig) return
  padDiagSig = sig
  padLog('设备=' + (ids || '无') +
    ' · 开关=' + padEnabled +
    ' · 本屏=' + (S ? S.key : '?') + (S && S.isOwner ? '(owner)' : '') +
    ' · 手柄屏=' + ((S && S.padHost) || '未定') +
    ' · 处理=' + padCanHost() +
    ' · hidden=' + document.hidden +
    ' · 前台=' + (f ? (f.pn || '?') + (f.game ? '[游戏]' : '') + (f.full ? '[全屏]' : '') : '空') +
    ' · 接管=' + padDesktopFront())
}

function startPadWatch () {
  if (padTimer) clearInterval(padTimer)
  const step = () => {
    let pads = []
    try { pads = navigator.getGamepads ? navigator.getGamepads() : [] } catch {}
    padDiag(pads)
    try { padTick() } catch (err) { reportErr('pad', err) }
  }
  padTimer = setInterval(step, 33)
  step()

  // 「移动鼠标就恢复原来」：真的动了才算，静止时系统也会偶尔补 mousemove(0,0)
  let padHereAt = 0
  document.addEventListener('mousemove', (e) => {
    // 鼠标出现在这块屏上 → 把「手柄归属屏」抢过来（多屏只让一块屏处理，
    // 否则按一次 A 会被两块屏各执行一遍）。限频，别把 IPC 打满。
    const now = Date.now()
    if (S && S.padHost !== S.key && now - padHereAt > 800) {
      padHereAt = now
      try { window.aura.padHere() } catch {}
    }
    if (!PAD.on) return
    if (!e.movementX && !e.movementY) return
    padExit()
  }, { passive: true })
  document.addEventListener('pointerdown', () => { if (PAD.on) padExit() }, true)
  document.addEventListener('keydown', () => { if (PAD.on) padExit() }, true)
  window.addEventListener('blur', () => { if (PAD.on) padExit() })
}

/* ---------------------------------------------------------------- 提示 */

let toastTimer = null
function toast (msg) {
  const el = $('toast')
  el.textContent = msg
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200)
}

/* ------------------------------------------------------------------ 启动 */

async function boot () {
  S = await window.aura.init()
  S.cfg = S.cfg || {}
  S.cfg.ui = S.cfg.ui || {}
  S.cfg.wallpaper = S.cfg.wallpaper || {}
  if (S.recentFiles && Array.isArray(S.recentFiles.items)) recentState = S.recentFiles
  games = gameList()

  await new Promise((r) => requestAnimationFrame(r))
  render()
  setupRecentFiles()
  startClock()
  setupPlayer()
  bindShape()
  bindProgress()
  bindCtlVol()
  setupLauncher()
  // 侧栏卡片拖拽排序（捕获阶段接，避免被卡片的点击逻辑吃掉）
  document.addEventListener('pointerdown', onRailDown, true)

  $('dockLib').addEventListener('click', openLib)
  $('dockSet').addEventListener('click', () => auraCall('openSettings'))
  $('railAll').addEventListener('click', openLib)
  $('libManage').addEventListener('click', () => auraCall('openSettings'))
  $('libSort').addEventListener('change', (event) => {
    libOrder = ['name', 'recent'].includes(event.target.value) ? event.target.value : 'default'
    renderLibrary()
    $('libScroll').scrollTop = 0
  })
  $('libSort').addEventListener('keydown', (event) => event.stopPropagation())

  $('libBack').innerHTML = svg('chevL')
  $('libBack').addEventListener('click', () => closeLib())
  $('libSearchIco').innerHTML = svg('search')
  const updateSearch = () => {
    libQuery = $('libSearch').value || ''
    renderLibrary()
    $('libScroll').scrollTop = 0
  }
  $('libSearch').addEventListener('input', (e) => { if (!e.isComposing) updateSearch() })
  $('libSearch').addEventListener('compositionend', updateSearch)
  $('libSearchClear').addEventListener('click', () => {
    $('libSearch').value = ''
    updateSearch()
    $('libSearch').focus()
  })
  $('libSearch').addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if ($('ctx').hidden === false) { hideCtx(); return }
      if ($('libSearch').value) {
        $('libSearch').value = ''
        updateSearch()
      } else closeLib()
    } else if (e.key === 'ArrowDown' && libView.length) {
      e.preventDefault()
      e.stopPropagation()
      moveFocus(1)
    } else if (e.key === 'Enter' && !e.repeat && libView.length) {
      e.preventDefault()
      onLaunch($('libGrid').firstElementChild, libView[0])
    }
  })
  $('libScroll').addEventListener('scroll', () => {
    if (!$('ctx').hidden) hideCtx()
  }, { passive: true })

  $('libEmptyBtn').addEventListener('click', () => {
    if (!games.length) { auraCall('openSettings'); return }
    libSrc = 'all'
    $('libSearch').value = ''
    updateSearch()
    $('libSearch').focus()
  })
  $('railEmptyBtn').addEventListener('click', () => auraCall('openSettings'))

  $('ctxLaunch').addEventListener('click', () => ctxAction('launch'))
  $('ctxReveal').addEventListener('click', () => ctxAction('reveal'))
  $('ctxRemove').addEventListener('click', () => ctxAction('remove'))
  $('ctx').addEventListener('contextmenu', (e) => e.preventDefault())

  // 点菜单以外任何地方都收起（侧栏右键也走这条路）
  document.addEventListener('pointerdown', (e) => {
    if ($('ctx').hidden) return
    if (e.target.closest && e.target.closest('.ctx')) return
    hideCtx()
  }, true)

  // Keep the library open when clicking between cards; Back and Esc return to desktop.
  $('library').addEventListener('click', (e) => {
    if (e.target.closest('.tile, .lib-sidebar, .lib-head, .lib-toolbar, .lib-empty, .lib-footer, .ctx')) return
    if ($('ctx').hidden === false) hideCtx()
  })
  $('library').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.tile')) return
    e.preventDefault()
    hideCtx()
  })

  // 键盘：方向键在网格里走、Esc 退出、/ 搜索、PageUp/Down 翻页
  document.addEventListener('keydown', (e) => {
    if (!libOpen) {
      const editing = e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable=true]')
      if (!editing && !e.isComposing && (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f'))) {
        e.preventDefault()
        openLib()
        return
      }
      if (e.key === 'Escape' && !$('ctx').hidden) { hideCtx(); e.preventDefault() }
      return
    }
    if (e.isComposing || e.keyCode === 229) return
    const inSearch = document.activeElement === $('libSearch')
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      $('libSearch').focus()
      $('libSearch').select()
      return
    }
    if (e.key === 'Escape') {
      if ($('ctx').hidden === false) { hideCtx(); return }
      if (inSearch) return
      closeLib()
      return
    }
    if (e.key === '/' && !inSearch) {
      e.preventDefault()
      $('libSearch').focus()
      return
    }
    if (inSearch) return
    if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(-1) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(gridColumns()) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(-gridColumns()) }
    else if (e.key === 'Home') { e.preventDefault(); moveFocus(-9999) }
    else if (e.key === 'End') { e.preventDefault(); moveFocus(9999) }
    else if (e.key === 'PageDown') { e.preventDefault(); scrollPage(1) }
    else if (e.key === 'PageUp') { e.preventDefault(); scrollPage(-1) }
  })

  window.addEventListener('blur', hideCtx)
  window.addEventListener('resize', hideCtx)

  $('pPlay').addEventListener('click', togglePlay)
  $('pPrev').addEventListener('click', () => {
    if (!S.track) { openListen1(); return }
    auraCall('player', 'prev')
  })
  $('pNext').addEventListener('click', () => {
    if (!S.track) { openListen1(); return }
    auraCall('player', 'next')
  })
  // 没在放歌时，左下角整块就是 Listen1 的快捷入口（点封面 / 歌名都行）
  $('player').addEventListener('click', (e) => {
    if (S.track) return
    if (e.target.closest && e.target.closest('.cc-keys, .cc-progress')) return
    openListen1()
  })

  startPadWatch()

  window.aura.onConfig((p) => {
    const recentWasHidden = S.cfg.ui.showRecentFiles === false
    const prevId = S.track ? S.track.id : null
    const prevUrl = S.track ? S.track.url : ''
    S = { ...S, ...p }
    if (p.recentFiles && Array.isArray(p.recentFiles.items)) recentState = p.recentFiles
    render()
    if (recentWasHidden && S.cfg.ui.showRecentFiles !== false) loadRecentFiles()
    const nextId = S.track ? S.track.id : null
    const nextUrl = S.track ? S.track.url : ''
    if (nextId !== prevId || nextUrl !== prevUrl) {
      if (audio) {
        try { audio.pause() } catch {}
        audio = null
      }
      clearInterval(simTimer)
      simTimer = null
      lyricIdx = -2
      setupPlayer()
    }
  })

  // 直播歌曲：主进程按 SMTC 推送，副屏也走这条通道
  window.aura.onSmtc((p) => {
    const prevTitle = S.track ? S.track.title : null
    S.track = p.track
    S.playback = p.playback
    if (!p.track) {
      liveClock = null
      lyricIdx = -2
      seekHoldAt = 0
      pushMark = { time: -1, at: 0 }
      renderPlayerMeta()
      applyProgress(0, 0)
      updateLyrics(0)
      setPlayingIcon(false)
      return
    }
    if (prevTitle !== p.track.title) {
      lyricIdx = -2
      seekHoldAt = 0
      pushMark = { time: -1, at: 0 }
      renderPlayerMeta()
    } else if (p.track.coverUrl && $('pCover').style.backgroundImage.indexOf(p.track.coverUrl) === -1) {
      renderPlayerMeta()
    }
    if (dragging) return // 拖动中不要被轮询打断

    const now = performance.now()
    const pushed = p.playback.time || 0
    const isPlaying = !!p.playback.playing

    // 刚拖过进度条：SMTC 往往还会把「旧位置」报回来一两次，
    // 直接采用就会看到 1:00 → 1:01 → 1:00 反复横跳。
    // 这里给它 4 秒宽限：报回来的位置和预期差太远就先不听，用本地插值往前走。
    if (seekHoldAt) {
      const elapsed = (now - seekHoldAt) / 1000
      const expect = seekHoldTarget + (isPlaying ? elapsed : 0)
      if (elapsed < 4 && Math.abs(pushed - expect) > 3) {
        if (liveClock) liveClock.playing = isPlaying
        setPlayingIcon(isPlaying)
        updateLyrics(pushed)
        return
      }
      seekHoldAt = 0
    }

    // 视频类播放器（浏览器 / 某些本地播放器）播放中根本不刷新 SMTC 位置，
    // 只在暂停、切集时才给一次准确值。照单全收的话进度条会一直钉在起点，
    // 看起来「只有暂停才拿到进度」。判据：隔了 1.2 秒以上又来一次推送，
    // 位置却几乎没动 → 认为对方不更新，保持本地插值继续走。
    if (isPlaying && pushMark.at && now - pushMark.at > 1200 && Math.abs(pushed - pushMark.time) < .5) {
      if (liveClock) liveClock.playing = true
      setPlayingIcon(true)
      updateLyrics(currentPlayTime())
      return
    }
    pushMark = { time: pushed, at: now }

    liveClock = {
      time: pushed,
      duration: p.playback.duration || 0,
      playing: isPlaying,
      at: now
    }
    setPlayingIcon(liveClock.playing)
    applyProgress(liveClock.time, liveClock.duration)
    updateLyrics(liveClock.time)
  })

  // 直播进度插值：SMTC 每 800ms 才给一次时间，中间靠本地补
  setInterval(() => {
    if (dragging) return
    if (!liveClock || !liveClock.playing) return
    const t = liveClock.time + (performance.now() - liveClock.at) / 1000
    if (liveClock.duration && t > liveClock.duration) return
    applyProgress(t, liveClock.duration)
    updateLyrics(t)
  }, 300)

  window.aura.onSync((st) => {
    if (S.isOwner || dragging) return
    S.playback = st
    applyProgress(st.time || 0, st.duration || 0)
    updateLyrics(st.time || 0)
    setPlayingIcon(!!st.playing)
  })

  window.aura.onCommand((cmd, arg) => {
    if (!S.isOwner) return
    if (cmd === 'toggle') togglePlay()
    else if (cmd === 'seek' && audio) audio.currentTime = Number(arg) || 0
  })

  window.aura.onLibraryChange(() => {
    window.aura.init().then((p) => {
      S = { ...S, ...p }
      games = gameList()
      render()
      setupPlayer()
    })
  })

  window.addEventListener('resize', () => {
    applyScale()
    fitRail(railRowCount())
  })
}

function nextTrack () {
  auraCall('player', 'next')
}

boot().then(() => {
  // 成功也要留痕：main.log 里没有 [boot] ok 就说明渲染层根本没跑起来
  console.info('[boot] ok key=' + (S.key || '?') + ' owner=' + !!S.isOwner + ' games=' + (games || []).length)
}).catch((err) => {
  // boot 断在哪一步必须留痕：界面渲染了但事件没绑上 = 用户看到「一切没反应」
  reportErr('boot', err)
  console.error('[boot] 初始化失败', err)
})

/* ---------------- 卡片矩形上报（给 Ryza 的桌宠当座位） ----------------
 * 卡片是这里的 DOM，别的进程看不到位置。每张卡换算成屏幕坐标（DIP）写到临时文件，
 * Ryza 读到就能走过去坐在上面。节流 300 ms：布局过程中会连着改很多次。 */
let cardPubTimer = null
let cardPubFirst = false
function publishCards () {
  clearTimeout(cardPubTimer)
  cardPubTimer = setTimeout(() => {
    try {
      if (!window.aura || !window.aura.publishCards) return
      const cards = []
      for (const el of document.querySelectorAll('.tile')) {
        const r = el.getBoundingClientRect()
        if (r.width < 40 || r.height < 40) continue
        const id = String(el.dataset.id || '')
        if (!id) continue
        cards.push({
          id,
          name: (el.querySelector('.tile-name')?.textContent || '').trim().slice(0, 80),
          x: Math.round(window.screenX + r.left),
          y: Math.round(window.screenY + r.top),
          w: Math.round(r.width),
          h: Math.round(r.height)
        })
      }
      window.aura.publishCards(cards)
      if (!cardPubFirst) { cardPubFirst = true; console.info('[petlink] 首次卡片上报: ' + cards.length + ' 张') }
    } catch (err) { console.warn('[petlink] 上报卡片失败', err && err.message) }
  }, 300)
}
/* 周期兜底上报：render() 只在配置变化时调用，启动后布局再怎么动都不会再发，
   Ryza 那边 8s 就把卡片当过期——「坐卡片联动」因此从未生效。
   每 5s 补发一次（querySelectorAll 几十个元素，开销可忽略）。 */
setInterval(publishCards, 5000)

/* 被坐的那张卡放大一点表示「承重」，纯样式 —— 不会触发启动 */
function applyPetRest (state) {
  const id = state && state.cardId ? String(state.cardId) : ''
  for (const el of document.querySelectorAll('.tile')) {
    el.classList.toggle('pet-rest', !!id && String(el.dataset.id || '') === id)
  }
}
try { if (window.aura.onPetState) window.aura.onPetState(applyPetRest) } catch {}
window.addEventListener('resize', () => publishCards())
