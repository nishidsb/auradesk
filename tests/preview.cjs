'use strict'
/* 视觉预览：用真实配置与真实封面渲染 overlay / settings 并截图。
   只读真实配置，不写入；截图输出到 verification/visual/。 */
const { app, BrowserWindow, ipcMain, protocol } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const appRoot = process.argv.find((arg) => arg.startsWith('--app-root='))?.slice('--app-root='.length) || root
const srcRoot = path.join(appRoot, 'src')
const liveFiles = process.argv.includes('--live-files')
const outDir = path.join(root, 'verification/visual')
const realConfig = path.join(process.env.APPDATA, 'auradesk/config.json')
const tag = process.argv.find((a) => a.startsWith('--tag='))?.split('=')[1] || 'current'
const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] || ''
const sizeArg = process.argv.find((a) => a.startsWith('--size='))?.split('=')[1] || ''
const [WIN_W, WIN_H] = sizeArg ? sizeArg.split('x').map(Number) : [0, 0]
const zoomArg = Number(process.argv.find((a) => a.startsWith('--zoom='))?.split('=')[1]) || 1

app.setPath('userData', path.join(root, 'work', 'preview-' + tag.replace(/[^a-z0-9-]/gi, '-')))
app.commandLine.appendSwitch('disable-gpu')
app.on('window-all-closed', () => {})
protocol.registerSchemesAsPrivileged([{ scheme: 'aura', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.json': 'application/json', '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' }

const cfg = JSON.parse(fs.readFileSync(realConfig, 'utf8'))
function redactCredentials (value) {
  if (!value || typeof value !== 'object') return
  for (const key of Object.keys(value)) {
    if (/api.?key$|^sgdbKey$|token$|secret$|password$/i.test(key)) value[key] = ''
    else redactCredentials(value[key])
  }
}
redactCredentials(cfg)
const toUrl = (p) => (p && fs.existsSync(p) ? 'aura://local/' + encodeURI(p.replace(/\\/g, '/')) : '')
const library = (cfg.global.library || []).map((g) => ({ ...g, coverUrl: toUrl(g.cover), iconUrl: toUrl(g.icon) }))
const W = 1600, H = 900
const displayCfg = { wallpaper: { type: 'desktop', dim: .06, scale: 1.06 }, ui: { scale: zoomArg, railRows: 4, gamepad: false } }
const display = { key: 'p', label: 'DISPLAY 1', primary: true, width: W, height: H, x: 0, y: 0, scaleFactor: 1, cfg: displayCfg }

const order = cfg.global.gameOrder || []
const ordered = order.length
  ? [...library].sort((a, b) => {
      const ia = order.indexOf(String(a.id))
      const ib = order.indexOf(String(b.id))
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib)
    })
  : library
const overlayState = { key: 'p', isOwner: true, cfg: displayCfg, library: ordered, gameOrder: order, track: null, playback: { playing: false, time: 0, duration: 0 } }
const recentState = {
  items: [
    { id: 'p1', name: 'AuraDesk 设计稿.pdf', extension: 'pdf', source: 'downloads', addedAt: Date.now() - 420000, size: 3200000 },
    { id: 'p2', name: 'screenshot-2026-12-03.png', extension: 'png', source: 'desktop', addedAt: Date.now() - 5400000, size: 820000 },
    { id: 'p3', name: '素材包.zip', extension: 'zip', source: 'downloads', addedAt: Date.now() - 86400000, size: 64000000 },
    { id: 'p4', name: '会议记录.txt', extension: 'txt', source: 'desktop', addedAt: Date.now() - 172800000, size: 12000 },
    { id: 'p5', name: '安装包.dmg', extension: 'dmg', source: 'downloads', addedAt: Date.now() - 259200000, size: 210000000 }
  ],
  sources: [{ id: 'downloads', label: '下载' }, { id: 'desktop', label: '桌面' }],
  scanning: false,
  error: ''
}
const settingsState = { displays: [display], global: { ...cfg.global, library, tracks: [] }, primaryKey: 'p' }

ipcMain.handle('fixture:call', (_e, kind, name) => {
  if (name === 'init') return kind === 'settings' ? settingsState : overlayState
  if (name === 'appState') return {}
  if (name === 'volumeState') return { v: 62, m: false }
  if (name === 'fgInfo') return {}
  if (name === 'smtcStatus') return { active: false, ready: true }
  if (name === 'recentFiles' || name === 'refreshRecentFiles') return recentState
  if (name === 'openRecentFile' || name === 'revealRecentFile') return { ok: true }
  if (name === 'reportError') return
  return { ok: true }
})

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function until (fn, label) {
  for (let i = 0; i < 150; i++) { if (await fn()) return; await pause(40) }
  throw new Error('timeout: ' + label)
}
async function open (kind) {
  const win = new BrowserWindow({
    width: WIN_W || (kind === 'settings' ? 1120 : W),
    height: WIN_H || (kind === 'settings' ? 760 : H),
    show: false, frame: false, useContentSize: true, backgroundColor: '#10171c',
    webPreferences: { preload: path.join(__dirname, 'fixture-preload.cjs'), contextIsolation: true, sandbox: true, offscreen: true, backgroundThrottling: false, additionalArguments: [`--fixture-kind=${kind}`] }
  })
  win.webContents.on('render-process-gone', (_event, detail) => { console.error('renderer gone', kind, detail); app.exit(2) })
  win.webContents.on('unresponsive', () => console.error('renderer unresponsive', kind))
  win.on('closed', () => console.log('window closed', kind))
  win.webContents.on('console-message', (_e, level, msg) => { if (level === 3) console.log('[' + kind + ']', msg) })
  await win.loadFile(path.join(srcRoot, 'renderer', kind, 'index.html'))
  await until(() => win.webContents.executeJavaScript(kind === 'settings' ? '!!data' : '!!S && !!document.querySelector("#gridL .tile")'), kind + ' boot')
  win.previewKind = kind
  return win
}
async function shoot (win, name, prep) {
  console.log('prepare', win.previewKind, name)
  if (prep) await win.webContents.executeJavaScript(prep)
  console.log('prepared', win.previewKind, name)
  await pause(800)
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
  await win.webContents.executeJavaScript(`Promise.race([
    Promise.all([...document.images].map(image => image.decode().catch(() => {}))),
    new Promise(resolve => setTimeout(resolve, 2500))
  ]).then(() => true)`)
  await win.webContents.capturePage()
  await win.webContents.executeJavaScript(`document.getAnimations().forEach(animation => {
    if (animation.effect?.getTiming().iterations !== Infinity) animation.finish()
  }); true`)
  await pause(100)
  const base = `${tag}-${win.previewKind}-${name}`
  console.log('capture', base)
  const img = await win.webContents.capturePage()
  fs.writeFileSync(path.join(outDir, `${base}.png`), img.toPNG())
  const audit = await win.webContents.executeJavaScript(`(() => {
    const rect = (selector) => {
      const element = document.querySelector(selector)
      if (!element || element.closest('[hidden]')) return null
      const r = element.getBoundingClientRect()
      const s = getComputedStyle(element)
      return { x:r.x, y:r.y, w:r.width, h:r.height, right:r.right, bottom:r.bottom, font:s.fontSize, scrollW:element.scrollWidth, clientW:element.clientWidth, text:(element.textContent||'').trim().slice(0,120) }
    }
    const selectors = ['.lib-inner','.lib-sidebar','.lib-workspace','.journey-companion','#iconsL','.desktop-masthead','.rails','#focus','#focusLaunch','#gridL','#gridR','#player','#clockbox','#recentFiles','#recentList','.recent-row','.lib-nav','.lib-head','.lib-search','#libFeature','#featureLaunch','#libScroll','#libGrid .tile','#libEmpty','.lib-footer','.side','#main','.page-head','.card','.row','.lib-row','.lib-acts']
    const elements = Object.fromEntries(selectors.map(s=>[s,rect(s)]))
    const issues = []
    for (const selector of ['.desktop-masthead','.rails','#focus','#focusLaunch','#gridL','#gridR','#recentFiles','#recentList','.lib-nav','.lib-head','.lib-search','#libFeature','#featureLaunch','#libEmpty','.lib-footer','.side','#main','.page-head','.card','.lib-row']) {
      const r = elements[selector]
      if (!r || !r.w || !r.h) continue
      if (r.x < -1 || r.right > innerWidth+1) issues.push(selector+' outside viewport horizontally')
      if (r.y < -1 || r.bottom > innerHeight+1) issues.push(selector+' outside viewport vertically')
      const gutter = selector === '.rails' ? 8 : 3
      if (r.scrollW > r.clientW+gutter && !['#libEmpty','.lib-row','#recentList'].includes(selector)) issues.push(selector+' horizontal overflow '+(r.scrollW-r.clientW))
    }
    if (!document.body.classList.contains('lib-open') && document.querySelector('#rails') && !document.querySelector('#rails').hidden) {
      const railPanel=elements['.rails'], files=elements['#recentFiles'], cc=elements['#player'], clock=elements['#clockbox']
      const overlaps=(a,b)=>a&&b&&Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1
      for (const id of ['#gridL','#gridR']) if (overlaps(elements[id],files)) issues.push(id+' overlaps recent files')
      if (overlaps(railPanel,cc)) issues.push('collection panel overlaps player')
      if (overlaps(files,clock)) issues.push('recent files overlap clock')
      if (overlaps(files,cc)) issues.push('recent files overlap player')
    }
    return { viewport:[innerWidth,innerHeight], mode:document.body.className, pixelFontLoaded:[...document.fonts].some(f=>f.family==='AuraPixel'&&f.status==='loaded'), elements, issues }
  })()`)
  fs.writeFileSync(path.join(outDir, `${base}.json`), JSON.stringify(audit, null, 2))
  console.log('shot', `${base}.png`, 'layout issues:', JSON.stringify(audit.issues))
}
const backdrop = `(() => {
  if (document.getElementById('__bd')) return 1
  const d = document.createElement('div'); d.id = '__bd'
  d.style.cssText = 'position:fixed;inset:0;z-index:0;background:radial-gradient(120% 90% at 16% 10%,#2a3550 0%,#182033 44%,#0a0d14 100%)'
  document.body.insertBefore(d, document.body.firstChild)
  return 1
})()`

async function run () {
  const appearancePath = path.join(srcRoot, 'main', 'appearance.js')
  if (fs.existsSync(appearancePath)) require(appearancePath).start()
  if (liveFiles) {
    const { createRecentFiles } = require(path.join(srcRoot, 'main', 'recentFiles.js'))
    const service = createRecentFiles({
      roots: [
        { id: 'downloads', label: '下载', path: app.getPath('downloads') },
        { id: 'desktop', label: '桌面', path: app.getPath('desktop') }
      ],
      shell: { openPath: async () => '', showItemInFolder: () => {} }
    })
    service.setEnabled(true)
    try { Object.assign(recentState, await service.refresh()) } finally { service.dispose() }
    console.log('live recent files:', recentState.items.length, 'sources:', recentState.sources.length)
  }
  protocol.handle('aura', (request) => {
    const u = new URL(request.url)
    const abs = decodeURIComponent(u.pathname.replace(/^\//, ''))
    try {
      const body = fs.readFileSync(abs)
      return new Response(body, { status: 200, headers: { 'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream', 'access-control-allow-origin': '*' } })
    } catch (err) {
      console.log('[aura] miss', abs, err.code)
      return new Response('', { status: 404 })
    }
  })
  fs.mkdirSync(outDir, { recursive: true })

  if (!only || only === 'overlay') {
    const w = await open('overlay')
    await w.webContents.executeJavaScript(backdrop)
    const art = await w.webContents.executeJavaScript('JSON.stringify({cover: (S.library||[]).filter(g=>g.coverUrl).length, icon: (S.library||[]).filter(g=>g.iconUrl).length, img: [...document.querySelectorAll("#gridL img")].map(i=>i.complete&&i.naturalWidth>0).filter(Boolean).length})')
    console.log('art state', art)
    await shoot(w, 'desktop')
    await shoot(w, 'hover', '(() => { const t = document.querySelector("#gridL .tile"); if (!t) return 1; t.dispatchEvent(new PointerEvent("pointerenter", {bubbles:false})); t.classList.add("force-hover"); return 1 })()')
    await shoot(w, 'library', 'document.getElementById("dockLib").click(), 1')
    await shoot(w, 'search', '(() => { const s=document.getElementById("libSearch"); s.value="a"; s.dispatchEvent(new Event("input",{bubbles:true})); return 1 })()')
    await shoot(w, 'libempty', '(() => { const s=document.getElementById("libSearch"); s.value="zzzzzz"; s.dispatchEvent(new Event("input",{bubbles:true})); return 1 })()')
    w.destroy()
  }
  if (!only || only === 'settings') {
    const s = await open('settings')
    await shoot(s, 'display')
    await shoot(s, 'library', 'document.querySelector("[data-view=library]").click(), 1')
    await shoot(s, 'global', 'document.querySelector("[data-view=global]").click(), 1')
    s.destroy()
  }
  app.quit()
}
app.whenReady().then(run).catch((e) => { console.error('FAILED', e); app.exit(1) })
setTimeout(() => { console.error('preview timeout'); app.exit(1) }, 90000).unref()
