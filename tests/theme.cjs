'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const root = path.resolve(__dirname, '..')

function load (name, mocks) {
  const module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(path.join(root, name), 'utf8'), {
    module, exports: module.exports, require: (id) => mocks[id] || require(id),
    console, setTimeout, clearTimeout
  }, { filename: name })
  return module.exports
}

async function run () {
  const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false, shouldUseHighContrastColors: false })
  let raw = 'cc33aaff'
  const systemPreferences = Object.assign(new EventEmitter(), { getAccentColor: () => raw })
  const handlers = new Map(), sent = []
  const electron = {
    nativeTheme, systemPreferences,
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: (key) => handlers.delete(key) },
    BrowserWindow: { getAllWindows: () => [
      { isDestroyed: () => false, webContents: { id: 1, isDestroyed: () => false, send: (...args) => sent.push([1, ...args]) } },
      { isDestroyed: () => false, webContents: { id: 2, isDestroyed: () => false, send: (...args) => sent.push([2, ...args]) } },
      { isDestroyed: () => true }
    ] }
  }
  const appearance = load('src/main/appearance.js', { electron })
  appearance.start((id) => id === 1 ? .2 : .9)
  appearance.start()
  assert.equal(nativeTheme.listenerCount('updated'), 1)
  assert.equal(handlers.get('appearance:get')({ sender: { id: 1 } }).panelOpacity, .2)
  assert.equal(appearance.snapshot(2).accent, '#cc33aa')
  nativeTheme.shouldUseDarkColors = true
  nativeTheme.emit('updated')
  assert.equal(sent.length, 2)
  assert.equal(sent[0][2].dark, true)
  assert.equal(sent[1][2].panelOpacity, .9)
  raw = '00aa88ff'
  systemPreferences.emit('accent-color-changed')
  assert.equal(sent.at(-1)[2].accent, '#00aa88')
  raw = 'invalid'
  assert.equal(appearance.snapshot().accent, '#808080')
  appearance.dispose()
  assert.equal(handlers.size, 0)
  assert.equal(nativeTheme.listenerCount('updated'), 0)
  assert.equal(systemPreferences.listenerCount('accent-color-changed'), 0)

  let disk = { version: 6, global: { library: [{ id: 'keep' }], gameOrder: ['keep'] }, displays: {
    left: { ui: { scale: 1.2, railRows: 6, showClock: false } }, right: { ui: { panelOpacity: .25 } }
  } }
  const store = load('src/main/store.js', {
    electron: { app: { getPath: () => 'fixture' } }, './appearance': appearance,
    'node:fs': { readFileSync: () => JSON.stringify(disk), mkdirSync: () => {}, writeFileSync: (_file, text) => { disk = JSON.parse(text) } }
  })
  assert.equal(store.displayCfg('left').ui.panelOpacity, .84)
  store.patchDisplay('left', { ui: { panelOpacity: .15 } })
  assert.equal(store.displayCfg('left').ui.scale, 1.2)
  assert.equal(store.displayCfg('left').ui.railRows, 6)
  assert.equal(store.displayCfg('left').ui.showClock, false)
  assert.equal(store.displayCfg('right').ui.panelOpacity, .25)
  store.flush()
  assert.equal(disk.displays.left.ui.panelOpacity, .15)
  assert.equal(store.replace(disk).displays.left.ui.panelOpacity, .15)
  for (const [input, expected] of [[0, 0], [1, 1], [-2, 0], [2, 1], [null, .84], ['.3', .84], [NaN, .84]]) {
    store.patchDisplay('left', { ui: { panelOpacity: input } })
    assert.equal(store.displayCfg('left').ui.panelOpacity, expected)
  }
  store.flush()
  assert.equal(store.get().global.library[0].id, 'keep')

  const properties = new Map(), events = []
  const element = { dataset: {}, style: { setProperty: (key, value) => properties.set(key, String(value)), removeProperty: (key) => properties.delete(key) } }
  let push, finishInitial
  const window = {
    matchMedia: () => ({ matches: false }),
    auraAppearance: { onChange: (callback) => { push = callback }, get: () => new Promise((resolve) => { finishInitial = resolve }) }
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'src/renderer/shared/theme.js'), 'utf8'), {
    window, document: { documentElement: element, dispatchEvent: (event) => events.push(event) },
    CustomEvent: function (name, options) { this.type = name; this.detail = options.detail }
  })
  push({ accent: '#ee1188', dark: true, panelOpacity: 0 })
  finishInitial({ accent: '#111111', dark: false, panelOpacity: .84 })
  await Promise.resolve()
  assert.equal(window.auraTheme.current.accent, '#ee1188')
  assert.equal(element.dataset.theme, 'dark')
  assert.equal(properties.get('--panel-opacity'), '0')
  for (const dark of [false, true]) {
    for (const accent of ['#ffffff', '#000000', '#ffff00', '#0078d4', '#6622aa']) {
      window.auraTheme.apply({ dark, accent })
      const rgb = properties.get('--accent-rgb').split(',').map(Number)
      const lum = (v) => { const c = v.map((n) => n / 255).map((n) => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4); return c[0] * .2126 + c[1] * .7152 + c[2] * .0722 }
      const a = lum(rgb), b = lum(dark ? [34, 35, 43] : [255, 255, 255])
      assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5)
      assert.equal(properties.get('--accent-solid'), accent)
    }
  }
  window.auraTheme.apply({ highContrast: true, panelOpacity: .2 })
  assert.equal(element.dataset.contrast, 'high')
  assert.equal(properties.get('--panel-opacity'), '1')
  assert.equal(properties.has('--accent'), false)
  window.auraTheme.apply({ highContrast: false })
  assert.equal(properties.get('--panel-opacity'), '0.2')
  window.auraTheme.apply({ reducedTransparency: true })
  assert.equal(element.dataset.transparency, 'reduced')
  assert.equal(properties.get('--panel-opacity'), '1')
  assert.equal(window.auraTheme.current.panelOpacity, .2)
  window.auraTheme.apply({ reducedTransparency: false })
  assert.equal(element.dataset.transparency, 'normal')
  assert.equal(properties.get('--panel-opacity'), '0.2')
  assert.equal(events.at(-1).type, 'aura:appearance')
  console.log('PASS: native appearance events, per-window opacity, listener cleanup, config compatibility/persistence/clamping, accent contrast, stale-init guard, high-contrast and reduced-transparency recovery')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
