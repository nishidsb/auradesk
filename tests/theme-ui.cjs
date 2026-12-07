'use strict'
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const appRoot = process.argv.find((a) => a.startsWith('--app-root='))?.slice(11) || root
const baselineRoot = process.argv.find((a) => a.startsWith('--baseline-root='))?.slice('--baseline-root='.length) || 'E:/ad/AuraDesk/resources/app.asar'
const src = path.join(appRoot, 'src')
const tag = process.argv.includes('--packaged') ? 'packaged' : 'source'
const out = path.join(root, 'verification', 'theme')
const windows = [], errors = [], routing = new Map()
app.setPath('userData', path.join(root, 'work', 'theme-ui-profile-' + tag))
app.commandLine.appendSwitch('disable-gpu')
app.on('window-all-closed', () => {})
const store = require(path.join(src, 'main/store.js'))
const appearance = require(path.join(src, 'main/appearance.js'))
const seed = store.defaults()
seed.global.library = Array.from({ length: 24 }, (_, i) => ({
  id: 'fixture-' + i, name: 'Application ' + (i + 1), kind: 'exe', target: 'fixture.exe',
  source: i % 2 ? 'steam' : 'startmenu', hue: 30 + i * 13, cover: '', playedAt: i * 1000
}))
seed.displays.p = store.DEFAULT_DISPLAY()
seed.displays.q = store.DEFAULT_DISPLAY()
seed.displays.q.ui.panelOpacity = .65
store.replace(seed)
function state (key) {
  const global = store.get().global
  const order = global.gameOrder || []
  const position = new Map(order.map((id, index) => [id, index]))
  const library = global.library.slice().sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity))
  return { key, cfg: store.displayCfg(key), library, gameOrder: order, track: null,
    playback: { playing: false, time: 0, duration: 0 }, isOwner: false }
}
function settingsState () {
  return { displays: ['p', 'q'].map((key, i) => ({ key, label: 'DISPLAY ' + (i + 1), primary: i === 0,
    width: 1600, height: 900, x: i * 1600, y: 0, scaleFactor: 1, cfg: store.displayCfg(key) })),
  global: store.get().global, primaryKey: 'p' }
}
const recentActions = []
const persistedOrders = []
const recentFixture = {
  enabled: true, scanning: false, error: '',
  sources: [{ id: 'desktop', label: '桌面' }, { id: 'downloads', label: '下载' }],
  items: [
    { id: 'rf_' + '1'.repeat(32), name: 'New <file>.txt', extension: 'txt', source: 'desktop', addedAt: Date.now(), size: 1024 },
    { id: 'rf_' + '2'.repeat(32), name: 'Another file.pdf', extension: 'pdf', source: 'downloads', addedAt: Date.now() - 60000, size: 2097152 }
  ]
}
ipcMain.handle('fixture:call', (event, kind, name, ...args) => {
  if (name === 'recentFiles' || name === 'refreshRecentFiles') return recentFixture
  if (name === 'openRecentFile' || name === 'revealRecentFile') { recentActions.push([name, args[0]]); return { ok: true } }
  if (name === 'setGameOrder') {
    const ids = Array.isArray(args[0]) ? args[0].slice() : []
    persistedOrders.push(ids)
    store.patchGlobal({ gameOrder: ids })
    for (const win of windows) {
      if (!win.isDestroyed() && win.kind === 'overlay') win.webContents.send('fixture:event', 'onConfig', state(win.key))
    }
    return { ok: true }
  }
  if (name === 'init') return kind === 'settings' ? settingsState() : state(routing.get(event.sender.id) || 'p')
  if (name === 'patchDisplay') {
    store.patchDisplay(...args)
    for (const win of windows) {
      if (!win.isDestroyed() && win.kind === 'overlay') win.webContents.send('fixture:event', 'onConfig', state(win.key))
    }
    appearance.broadcast()
    return state(args[0])
  }
  if (name === 'appState' || name === 'fgInfo') return {}
  if (name === 'volumeState') return { v: 62, m: false }
  if (name === 'audioDevs') return { out: [], in: [] }
  return { ok: true }
})
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until (predicate, name) {
  for (let i = 0; i < 120; i++) { if (await predicate()) return; await pause(30) }
  throw new Error('Timed out: ' + name)
}
const js = (win, code) => win.webContents.executeJavaScript(code)
async function open (kind, key, baseline = false) {
  const win = new BrowserWindow({ width: kind === 'settings' ? 1080 : 1600, height: kind === 'settings' ? 740 : 900,
    frame: false, show: false, useContentSize: true, backgroundColor: '#00000000', transparent: true,
    webPreferences: { preload: path.join(__dirname, 'fixture-preload.cjs'), contextIsolation: true, sandbox: true,
      backgroundThrottling: false, offscreen: true, additionalArguments: ['--fixture-kind=' + kind] } })
  win.kind = kind; win.key = key
  routing.set(win.webContents.id, key)
  windows.push(win)
  win.webContents.on('console-message', (_e, level, message) => { if (level === 3) errors.push({ kind, message }) })
  win.webContents.on('preload-error', (_e, _file, error) => errors.push({ kind, message: error.message }))
  const base = baseline ? path.join(baselineRoot, 'src') : src
  await win.loadFile(path.join(base, 'renderer', kind, 'index.html'))
  await until(() => js(win, kind === 'settings' ? '!!data' : '!!document.querySelector("#gridR .tile")'), kind + ' boot')
  return win
}
const geometry = `(() => {
  document.querySelectorAll('.tile').forEach(el => el.classList.add('no-in'))
  const cluster = (values) => values.slice().sort((a,b)=>a-b).reduce((out,value) => {
    const last = out[out.length - 1]
    if (!last || Math.abs(value - last[last.length - 1]) > 4) out.push([value])
    else last.push(value)
    return out
  }, [])
  const sides = ['gridL', 'gridR'].map(id => {
    const grid = document.getElementById(id), box = grid.getBoundingClientRect()
    const cards = [...grid.querySelectorAll('.tile[data-id]')].map(el => {
      const r = el.getBoundingClientRect()
      return { id:el.dataset.id, x:r.x, y:r.y, right:r.right, bottom:r.bottom, w:r.width, h:r.height }
    })
    const columns = cluster(cards.map(card => card.x)).map(column => column.reduce((sum, value) => sum + value, 0) / column.length)
    const rows = cluster(cards.map(card => card.y)).map(row => row.reduce((sum, value) => sum + value, 0) / row.length)
    const visible = cards.filter(card => Math.min(card.bottom,box.bottom)-Math.max(card.y,box.y)>2)
    const complete = cards.filter(card => card.y>=box.y-1 && card.bottom<=box.bottom+1)
    return { id, box:{x:box.x,y:box.y,w:box.width,h:box.height,right:box.right,bottom:box.bottom}, cards,
      total:cards.length, visible:visible.length, complete:complete.length, columns:columns.length, rows:rows.length,
      scrollWidth:grid.scrollWidth, clientWidth:grid.clientWidth }
  })
  const byPosition = sides.flatMap(side => side.cards.map(card => ({...card, side:side.id})))
  const rowYs = cluster(byPosition.map(card => card.y)).map(row => row.reduce((sum, value) => sum + value, 0) / row.length)
  const globalRows = []
  for (const y of rowYs) {
    const row = byPosition.filter(card => Math.abs(card.y-y)<=4).sort((a,b)=>a.x-b.x)
    globalRows.push(...row.map(card => card.id))
  }
  return { sides, globalRows, ids:byPosition.map(card => card.id),
    leftovers:document.querySelectorAll('.tile-ghost,.tile-hole,.tile.is-dragging').length }
})()`
const inspect = `(() => {
  const style = getComputedStyle(document.documentElement), panel = document.querySelector('#player')
  return { theme:document.documentElement.dataset.theme, accent:style.getPropertyValue('--accent-solid').trim(),
    opacity:style.getPropertyValue('--panel-opacity').trim(), background:panel&&getComputedStyle(panel).backgroundColor,
    bodyBackground:getComputedStyle(document.body).backgroundColor,
    textOpacity:panel&&getComputedStyle(panel.querySelector('.cc-meta')).opacity,
    tileOpacity:document.querySelector('.tile')&&getComputedStyle(document.querySelector('.tile')).opacity }
})()`
async function capture (win, name) {
  await pause(280)
  fs.writeFileSync(path.join(out, tag + '-' + name + '.png'), (await win.webContents.capturePage()).toPNG())
}
async function run () {
  fs.mkdirSync(out, { recursive: true })
  appearance.start((id) => store.displayCfg(routing.get(id) || 'p').ui.panelOpacity)
  const native = appearance.snapshot()
  const baseline = await open('overlay', 'p', true)
  await pause(360)
  const baselineGeometry = await js(baseline, geometry)
  baseline.destroy()
  const p = await open('overlay', 'p')
  const q = await open('overlay', 'q')
  const settings = await open('settings', 'p')
  // Re-entering a click-through hot area must retain labels without native tooltip windows.
  const labels = await js(p, `[...document.querySelectorAll('#iconsL button')].map(b=>b.dataset.tip)`)
  assert.ok(labels.every(Boolean), 'every toolbar control has a persistent label')
  for (let cycle = 0; cycle < 4; cycle++) {
    await js(p, 'applyMouseHot(true); applyMouseHot(false); applyMouseHot(true); true')
    assert.deepEqual(await js(p, `[...document.querySelectorAll('#iconsL button')].map(b=>b.dataset.tip)`), labels)
    assert.equal(await js(p, `document.querySelectorAll('#iconsL button[title]').length`), 0)
  }
  await js(p, `sweepTitles(false); window.__backLabel=$('libBack').title; sweepTitles(true); sweepTitles(false); true`)
  assert.equal(await js(p, `$('libBack').title===window.__backLabel && !!$('libBack').title`), true, 'non-toolbar native titles restore after leaving the hot area')
  p.webContents.debugger.attach('1.3')
  await p.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:true })
  await js(p, `document.dispatchEvent(new PointerEvent('pointerdown')); $('dockLib').focus(); true`)
  assert.equal(await js(p, `getComputedStyle($('dockLib')).outlineStyle`), 'none', 'programmatic pointer return does not leave a focus ring')
  await js(p, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab'})); $('dockLib').focus(); true`)
  assert.equal(await js(p, `getComputedStyle($('dockLib')).outlineStyle`), 'solid', 'keyboard navigation keeps its visible focus ring')
  await js(p, `document.dispatchEvent(new PointerEvent('pointerdown')); document.activeElement.blur(); applyMouseHot(false); true`)
  await p.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled:false })
  p.webContents.debugger.detach()
  const companionImage = () => js(p, `getComputedStyle(document.querySelector('.journey-companion .girl-sprite')).backgroundImage`)
  await js(p, `Object.defineProperty(document,'hidden',{configurable:true,get:()=>false}); document.dispatchEvent(new Event('visibilitychange')); true`)
  assert.match(await companionImage(), /companion-idle\.webp/, 'visible desktop plays the supplied video animation')
  const decodedCompanion = await js(p, `new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve([image.naturalWidth,image.naturalHeight]);image.onerror=()=>reject(new Error('Companion asset failed to decode'));image.src='../shared/art/companion-idle.webp'})`)
  assert.deepEqual(decodedCompanion, [396, 324], 'packaged transparent animation decodes natively')
  await js(p, `document.body.classList.add('lowfx'); true`)
  assert.match(await companionImage(), /companion-poster\.png/, 'low performance mode uses the same character poster')
  await js(p, `document.body.classList.remove('lowfx'); Object.defineProperty(document,'hidden',{configurable:true,get:()=>true}); document.dispatchEvent(new Event('visibilitychange')); true`)
  assert.match(await companionImage(), /companion-poster\.png/, 'hidden windows stop requesting the animated image')
  await js(p, `Object.defineProperty(document,'hidden',{configurable:true,get:()=>false}); document.dispatchEvent(new Event('visibilitychange')); true`)
  p.webContents.debugger.attach('1.3')
  await p.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value:'reduce'}]})
  assert.match(await companionImage(), /companion-poster\.png/, 'system reduced motion uses a genuinely static image')
  await p.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {features:[]})
  p.webContents.debugger.detach()
  assert.match(await companionImage(), /companion-idle\.webp/)
  await js(p, `document.body.classList.add('lib-open'); true`)
  assert.match(await companionImage(), /companion-poster\.png/, 'inactive desktop instance uses a poster')
  assert.match(await js(p, `getComputedStyle(document.querySelector('.lib-camp .girl-sprite')).backgroundImage`), /companion-idle\.webp/, 'collection room uses the same continuous animation')
  await js(p, `document.body.classList.remove('lib-open'); delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); true`)
  await until(() => js(p, 'window.auraTheme?.current.accent === ' + JSON.stringify(native.accent)), 'native theme bridge')
  await pause(360)
  assert.deepEqual(new Set(baselineGeometry.ids), new Set(seed.global.library.map(game => game.id)), 'baseline retains the same library items')
  const initialGeometry = await js(p, geometry)
  assert.deepEqual(initialGeometry.globalRows, seed.global.library.map(game => game.id), 'four-column grid rebuilds global row-major library order')
  assert.equal(initialGeometry.leftovers, 0, 'initial desktop has no drag leftovers')
  for (const side of initialGeometry.sides) {
    assert.equal(side.columns, 2, side.id + ' has two independent columns')
    assert.equal(side.total, 12, side.id + ' receives twelve cards')
  }
  assert.equal((await js(p, inspect)).accent, native.accent)
  const rightBefore = await js(q, inspect)
  const savedUi = { ...store.displayCfg('p').ui }
  await js(settings, `(() => { const slider=document.getElementById('sPanelOpacity'); if(!slider) throw new Error('Missing transparency slider'); slider.value=75; slider.dispatchEvent(new Event('input',{bubbles:true})); return 1 })()`)
  await until(() => store.displayCfg('p').ui.panelOpacity === .25, 'slider saves opacity')
  await until(async () => (await js(p, inspect)).opacity === '0.25', 'live overlay alpha')
  await until(async () => /0\.25\)/.test((await js(p, inspect)).background), 'panel alpha transition completes')
  assert.equal((await js(q, inspect)).opacity, rightBefore.opacity, 'other display retains opacity')
  await until(async () => (await js(p, inspect)).tileOpacity === '1', 'card entrance animation completes')
  const after = await js(p, inspect)
  assert.match(after.background, /0\.25\)/)
  assert.equal(after.textOpacity, '1')
  assert.equal(after.tileOpacity, '1')
  assert.equal(after.bodyBackground, 'rgba(0, 0, 0, 0)')
  assert.equal(store.displayCfg('p').ui.railRows, savedUi.railRows)
  assert.equal(store.displayCfg('p').ui.showClock, savedUi.showClock)
  assert.equal(store.displayCfg('p').ui.scale, savedUi.scale)
  for (const transparency of [100, 0, 55]) {
    const expected = 1 - transparency / 100
    await js(settings, `(() => {const slider=document.getElementById('sCardOpacity');slider.value=${transparency};slider.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
    await until(() => store.displayCfg('p').ui.cardOpacity === expected, 'card transparency saves '+transparency)
    await until(() => js(p, 'Math.abs(Number(getComputedStyle(document.querySelector(".tile-art")).opacity)-'+expected+')<.001'), 'card cover updates '+transparency)
    assert.equal(await js(p, 'getComputedStyle(document.querySelector(".tile-caption")).opacity'), '1')
    assert.equal(await js(q, 'getComputedStyle(document.querySelector(".tile-art")).opacity'), '1', 'other display card opacity is independent')
    assert.equal(store.displayCfg('p').ui.panelOpacity, .25)
    const feedback = await js(p, `(() => {
      const tile = document.querySelector('.rail-grid .tile[data-id]')
      tile.classList.add('is-launching')
      try {
        const status = getComputedStyle(tile, '::after')
        return { content: status.content, statusOpacity: status.opacity, tileOpacity: getComputedStyle(tile).opacity,
          coverOpacity: getComputedStyle(tile.querySelector('.tile-art')).opacity }
      } finally { tile.classList.remove('is-launching') }
    })()`)
    assert.match(feedback.content, /正在启动/)
    assert.equal(feedback.statusOpacity, '1')
    assert.equal(feedback.tileOpacity, '1')
    assert.ok(Math.abs(Number(feedback.coverOpacity) - expected) < .001)
    await js(p, 'openLib(); true')
    assert.equal(await js(p, 'getComputedStyle(document.querySelector(".tile-add .tile-art")).opacity'), '1')
    await js(p, 'closeLib(); true')
  }
  await js(settings, 'document.querySelector("#walls [data-preset=abyss]").click(); 1')
  await until(() => store.displayCfg('p').wallpaper.preset === 'abyss', 'wallpaper still saves after transparency')
  assert.equal(store.displayCfg('p').ui.panelOpacity, .25)
  await js(settings, 'document.getElementById("sDim").value=.2; document.getElementById("sDim").dispatchEvent(new Event("input",{bubbles:true})); 1')
  await until(() => store.displayCfg('p').wallpaper.dim === .2, 'sibling control still works')
  assert.equal(store.displayCfg('p').wallpaper.preset, 'abyss')
  const frames = []
  for (const mode of ['light', 'dark']) {
    nativeTheme.themeSource = mode
    appearance.broadcast()
    await until(async () => (await js(p, inspect)).theme === mode, 'live ' + mode)
    const expectedBackground = mode === 'dark' ? 'rgba(25, 26, 33, 0.25)' : 'rgba(32, 33, 40, 0.25)'
    await until(async () => (await js(p, inspect)).background === expectedBackground, mode + ' surface transition completes')
    frames.push(await js(p, inspect))
    await capture(p, 'desktop-' + mode)
    await capture(settings, 'settings-' + mode)
  }
  for (const win of [p, settings]) win.webContents.send('appearance:changed', { ...native, accent: '#d43a86', dark: true, panelOpacity: .25 })
  await until(async () => (await js(p, inspect)).accent === '#d43a86', 'accent update IPC')
  assert.equal(await js(settings, 'getComputedStyle(document.querySelector(".theme-swatch")).backgroundColor'), 'rgb(212, 58, 134)')
  await js(p, 'document.fonts.ready.then(() => true)')
  const pixel = await js(p, `(() => {
    const button = getComputedStyle(document.querySelector('#dockLib'))
    const image = getComputedStyle(document.querySelector('.tile-img') || document.querySelector('.tile-art'))
    return { style: document.documentElement.dataset.style, button:button.backgroundColor, text:button.color,
      fontLoaded:[...document.fonts].some(font=>font.family==='AuraPixel'&&font.status==='loaded'),
      titleFont:getComputedStyle(document.querySelector('.recent-title')).fontFamily,
      headerPresent:!!document.querySelector('.desktop-masthead, #deskSearch, #deskCount'),
      artFilter:image.filter, dots:getComputedStyle(document.getElementById('library')).backgroundImage }
  })()`)
  assert.equal(pixel.style, 'pixel')
  assert.deepEqual(await js(p, '[...document.querySelectorAll("#iconsL button")].map(button=>button.id)'), ['dockLib', 'dockSet', 'dockOut', 'dockIn', 'dockTasks'])
  assert.equal(await js(p, '!!document.querySelector("#platL,#dockDesk,#dockHide,.rail-hr")'), false)
  assert.equal(pixel.fontLoaded, true, 'bundled Chinese pixel font loads')
  assert.match(pixel.titleFont, /AuraPixel/)
  assert.equal(pixel.headerPresent, false, 'desktop top row is removed from the DOM')
  assert.equal(pixel.artFilter, 'none', 'cover artwork retains its colors')
  assert.equal(pixel.dots, 'none', 'no wallpaper-wide texture')
  await until(() => js(p, 'document.querySelectorAll("#recentList .recent-row").length===2'), 'recent file shelf renders')
  assert.equal(await js(p, 'document.querySelector(".recent-name").textContent'), 'New <file>.txt')
  assert.equal(await js(p, 'document.querySelectorAll("#recentList file").length'), 0, 'file names render as text')
  await js(p, 'document.querySelector(".recent-open").click(); 1')
  await until(() => recentActions.length === 1, 'open recent file uses preload')
  await js(p, 'document.querySelector(".recent-reveal").click(); 1')
  await until(() => recentActions.length === 2, 'reveal recent file uses preload')
  assert.deepEqual(recentActions, [['openRecentFile', recentFixture.items[0].id], ['revealRecentFile', recentFixture.items[0].id]])
  await js(p, 'document.getElementById("dockLib").click(); 1')
  await until(() => js(p, 'document.body.classList.contains("lib-open")'), 'library opens')
  await js(p, 'const search=document.getElementById("libSearch"); search.value="Application 2"; search.dispatchEvent(new Event("input",{bubbles:true})); 1')
  assert.deepEqual(await js(p, '[...document.querySelectorAll("#libGrid .tile[data-id]")].map(el=>el.dataset.id)'),
    ['fixture-1', 'fixture-11', 'fixture-19', 'fixture-20', 'fixture-21', 'fixture-22', 'fixture-23'])
  await capture(p, 'library')
  await js(p, `document.getElementById('libScroll').click(); 1`)
  assert.equal(await js(p, 'document.body.classList.contains("lib-open")'), true, 'clicking between cards keeps the library open')
  const railOrderBefore = await js(p, geometry)
  await js(p, `(() => { const input=document.getElementById('libSearch'); input.value=''; input.dispatchEvent(new Event('input',{bubbles:true})); return 1 })()`)
  const expectedNameOrder = [...seed.global.library].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })).map((game) => game.id)
  await js(p, `(() => { const select=document.getElementById('libSort'); select.value='name'; select.dispatchEvent(new Event('change',{bubbles:true})); return 1 })()`)
  assert.deepEqual(await js(p, '[...document.querySelectorAll("#libGrid .tile[data-id]")].map(el=>el.dataset.id)'), expectedNameOrder)
  await js(p, `(() => { const select=document.getElementById('libSort'); select.value='recent'; select.dispatchEvent(new Event('change',{bubbles:true})); return 1 })()`)
  assert.deepEqual(await js(p, '[...document.querySelectorAll("#libGrid .tile[data-id]")].map(el=>el.dataset.id)'), seed.global.library.map(game => game.id).reverse())
  assert.deepEqual(await js(p, geometry), railOrderBefore, 'library sorting leaves the desktop order intact')
  await js(p, `document.querySelectorAll('#libChips .chip')[1].click(); 1`)
  assert.equal(await js(p, 'document.querySelectorAll("#libGrid .tile[data-id]").length'), 12, 'source filter')
  await js(p, `(() => { document.querySelector('#libChips .chip').click(); const input=document.getElementById('libSearch'); input.value='Ａｐｐｌｉｃａｔｉｏｎ　２'; input.dispatchEvent(new Event('input',{bubbles:true})); return 1 })()`)
  assert.equal(await js(p, 'document.querySelectorAll("#libGrid .tile[data-id]").length'), 7, 'normalized multi-term search')
  await js(p, 'document.getElementById("libBack").click(); 1')
  const scaleMetrics = []
  p.setContentSize(2560, 1440)
  await until(() => js(p, 'innerWidth===2560 && innerHeight===1440'), 'scale test viewport')
  const metrics = `(() => {
    const width = selector => document.querySelector(selector).getBoundingClientRect().width
    const font = selector => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize)
    return {scale:S.cfg.ui.scale,card:width('#gridL .tile'),text:font('.recent-name'),tools:width('#dockLib'),
      player:width('#player'),files:width('#recentFiles'),clock:font('.clock-time'),companion:width('.journey-companion')}
  })()`
  for (const scale of [.75, 1, 1.4]) {
    await js(settings, `(() => {const slider=document.getElementById('sUi'); slider.value=${scale}; slider.dispatchEvent(new Event('input',{bubbles:true})); return true})()`)
    await until(() => store.displayCfg('p').ui.scale === scale, 'settings slider saves '+scale)
    await until(() => js(p, 'S.cfg.ui.scale==='+scale), 'desktop receives scale '+scale)
    scaleMetrics.push(await js(p, metrics))
    assert.equal(store.displayCfg('q').ui.scale, 1, 'scaling stays per display')
  }
  for (let i=1;i<scaleMetrics.length;i++) {
    for (const key of ['card','text','tools','player','files','clock','companion']) {
      assert.ok(scaleMetrics[i][key] > scaleMetrics[i-1][key] * 1.15, key+' visibly scales through the settings control')
    }
  }
  const layouts = []
  for (const [width, height, scale] of [[1600, 900, .75], [1600, 900, 1], [1366, 768, 1.4], [900, 620, .75], [900, 620, 1.4], [900, 1440, 1.4], [1920, 1080, 1.4], [2560, 1440, .75], [2560, 1440, 1], [2560, 1440, 1.01], [2560, 1440, 1.4]]) {
    p.setContentSize(width, height)
    await until(() => js(p, `innerWidth===${width} && innerHeight===${height}`), 'overlay resize')
    const layout = await js(p, `(() => {
      S.cfg.ui.scale=${scale}; applyScale(); fitRail(railRowCount());
      const issues=[], rails=[];
      const files=document.getElementById('recentFiles').getBoundingClientRect();
      for (const id of ['gridL','gridR']) {
        const grid=document.getElementById(id), box=grid.getBoundingClientRect();
        grid.scrollTop=0;
        let visible=0;
        const columns=new Set();
        for (const tile of grid.querySelectorAll('.tile')) {
          const r=tile.getBoundingClientRect();
          columns.add(Math.round(r.x));
          if (r.left<box.left-1 || r.right>box.right+1) issues.push(id+' clipped column');
          const overlap=Math.min(r.bottom,box.bottom)-Math.max(r.top,box.top);
          if (overlap<=2) continue;
          visible++;
          if (r.top<box.top-1 || r.bottom>box.bottom+1) issues.push(id+' clipped row');
          const caption=tile.querySelector('.tile-caption'), name=tile.querySelector('.tile-name'), meta=tile.querySelector('.tile-meta');
          if (name.getBoundingClientRect().bottom>caption.getBoundingClientRect().bottom+1) issues.push(id+' clipped name');
          if (getComputedStyle(meta).display!=='none' && meta.getBoundingClientRect().bottom>caption.getBoundingClientRect().bottom+1) issues.push(id+' clipped caption');
          if (getComputedStyle(meta).display!=='none' && name.getBoundingClientRect().bottom>meta.getBoundingClientRect().top+1) issues.push(id+' overlapping caption text');
        }
        if (grid.scrollWidth>grid.clientWidth+1) issues.push(id+' horizontal overflow');
        if (box.left<0 || box.right>innerWidth+1 || box.top<0 || box.bottom>innerHeight+1) issues.push(id+' outside viewport');
        if (Math.min(box.right,files.right)-Math.max(box.left,files.left)>1 && Math.min(box.bottom,files.bottom)-Math.max(box.top,files.top)>1) issues.push(id+' overlaps recent files');
        rails.push({id,visible,columns:columns.size,x:box.x,right:box.right,y:box.y,bottom:box.bottom});
      }
      if (Math.abs(rails[0].y-rails[1].y)>1) issues.push('rail headings misaligned');
      if (rails[0].right>=rails[1].x) issues.push('four columns overlap');
      const player=document.getElementById('player').getBoundingClientRect(), tools=document.getElementById('iconsL').getBoundingClientRect();
      if (player.right>tools.left-4 && player.bottom>tools.top && player.top<tools.bottom) issues.push('player overlaps tools');
      return {viewport:[innerWidth,innerHeight],scale:${scale},rails,issues};
    })()`)
    assert.deepEqual(layout.issues, [], `overlay layout ${width}x${height} @ ${scale}`)
    assert.equal(layout.rails.reduce((sum, rail) => sum + rail.columns, 0), 4, 'four desktop columns')
    for (const rail of layout.rails) {
      assert.equal(rail.columns, 2, `two columns on ${rail.id} at ${width}x${height} @ ${scale}`)
      assert.equal(rail.visible, 8, `eight complete cards on ${rail.id} at ${width}x${height} @ ${scale}`)
    }
    await js(p, 'openLib(); 1')
    const libraryLayout = await js(p, `(() => {
      const issues=[], elements={};
      for (const selector of ['.lib-inner','.lib-sidebar','.lib-head','.lib-search','#libScroll','.lib-footer']) {
        const element=document.querySelector(selector), r=element.getBoundingClientRect();
        elements[selector]={x:r.x,y:r.y,w:r.width,h:r.height};
        if (r.left<0 || r.top<0 || r.right>innerWidth+1 || r.bottom>innerHeight+1) issues.push(selector+' outside viewport');
        if (element.scrollWidth>element.clientWidth+2) issues.push(selector+' horizontal overflow');
      }
      const first=document.querySelector('#libGrid .tile'), art=first.querySelector('.tile-art').getBoundingClientRect();
      const name=first.querySelector('.tile-name').getBoundingClientRect(), meta=first.querySelector('.tile-meta').getBoundingClientRect(), caption=first.querySelector('.tile-caption').getBoundingClientRect();
      if (Math.abs(art.width/art.height-2/3)>.01) issues.push('cover aspect ratio');
      if (name.bottom>meta.top+1 || meta.bottom>caption.bottom+1) issues.push('library caption clipping');
      return {elements,issues};
    })()`)
    assert.deepEqual(libraryLayout.issues, [], `library layout ${width}x${height} @ ${scale}`)
    await js(p, 'closeLib(); 1')
    layouts.push({...layout,library:libraryLayout})
  }
  await js(p, 'S.cfg.ui.scale=1; applyScale(); fitRail(railRowCount()); true')
  const dragChecks = []
  for (const selector of ['#gridL .tile:nth-child(2)', '#gridR .tile']) {
    const beforeDrag = await js(p, geometry)
    const dragStart = await js(p, `(() => {
      const from=document.querySelector('#gridL .tile'), to=document.querySelector(${JSON.stringify(selector)});
      const a=from.getBoundingClientRect(), b=to.getBoundingClientRect();
      return {id:from.dataset.id,target:to.dataset.id,from:{x:Math.round(a.x+a.width/2),y:Math.round(a.y+a.height/2)},to:{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}};
    })()`)
    const expected = beforeDrag.globalRows.slice()
    const fromIndex = expected.indexOf(dragStart.id), targetIndex = expected.indexOf(dragStart.target)
    expected.splice(fromIndex, 1)
    expected.splice(targetIndex, 0, dragStart.id)
    const savesBefore = persistedOrders.length
    p.webContents.sendInputEvent({type:'mouseMove',...dragStart.from})
    p.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...dragStart.from})
    p.webContents.sendInputEvent({type:'mouseMove',...dragStart.to})
    await pause(100)
    p.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...dragStart.to})
    await until(() => persistedOrders.length > savesBefore, 'native pointer drag order saves')
    await pause(450)
    const afterDrag = await js(p, geometry)
    assert.deepEqual(persistedOrders.at(-1), expected, 'drag saves the intended global order')
    assert.deepEqual(afterDrag.globalRows, expected, 'saved order redraws across four columns')
    assert.equal(afterDrag.leftovers, 0, 'drag leaves no ghost, hole, or hidden tile')
    for (const side of afterDrag.sides) assert.equal(side.columns, 2, 'drag preserves two columns per side')
    dragChecks.push({target:selector,order:expected})
  }
  settings.setContentSize(900, 620)
  await until(() => js(settings, 'innerWidth===900'), 'minimum settings width')
  assert.equal(await js(settings, 'document.documentElement.scrollWidth>innerWidth'), false)
  const minimumLayout = await js(settings, `(() => {
    const main=document.getElementById('main'), slider=document.getElementById('sPanelOpacity')
    slider.scrollIntoView({block:'center'})
    const a=main.getBoundingClientRect(), b=slider.getBoundingClientRect()
    return { overflow:main.scrollWidth>main.clientWidth+3, sliderFits:b.left>=a.left&&b.right<=a.right }
  })()`)
  assert.equal(minimumLayout.overflow, false)
  assert.equal(minimumLayout.sliderFits, true)
  await capture(settings, 'settings-minimum')
  store.flush()
  const persisted = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8'))
  assert.equal(persisted.displays.p.ui.panelOpacity, .25)
  assert.equal(persisted.displays.q.ui.panelOpacity, .65)
  assert.equal(persisted.displays.p.ui.cardOpacity, 1 - 55 / 100)
  assert.equal(persisted.displays.q.ui.cardOpacity, 1)
  assert.deepEqual(persisted.global.gameOrder, dragChecks.at(-1).order, 'four-column drag order persists to disk')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(out, tag + '-result.json'), JSON.stringify({ ok: true, native, frames,
    desktopOrderPreserved: true, desktopColumns: 4, dragChecks, headerRemoved: true, scaleMetrics, recentFilesUi: true, recentFileActions: recentActions, displayIsolation: true, opacity: after, layouts, errors }, null, 2))
  console.log('PASS: four desktop columns, native within/cross-side drag and persistence, per-display scaling/transparency, appearance IPC, recent files, search, minimum window')
  for (const win of windows) if (!win.isDestroyed()) win.destroy()
  appearance.dispose()
  app.quit()
}
app.whenReady().then(run).catch((error) => { console.error(error); app.exit(1) })
setTimeout(() => { console.error('Theme UI timeout'); app.exit(1) }, 45000).unref()
