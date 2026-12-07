'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const root = path.resolve(__dirname, '..')

function load (name, mocks, timers = {}) {
  const module = { exports: {} }
  vm.runInNewContext(fs.readFileSync(path.join(root, name), 'utf8'), {
    module, exports: module.exports, __dirname: path.dirname(path.join(root, name)),
    require: (id) => Object.hasOwn(mocks, id) ? mocks[id] : require(id),
    console, setTimeout: () => 1, clearTimeout: () => {},
    setInterval: () => 1, clearInterval: () => {}, ...timers
  }, { filename: name })
  return module.exports
}

function nativeFixture () {
  const handlers = new Map(), sent = [], windows = []
  let accent = 'CC33AA80'
  const nativeTheme = Object.assign(new EventEmitter(), {
    themeSource: 'dark', shouldUseDarkColors: false,
    shouldUseHighContrastColors: false, shouldUseReducedTransparency: false
  })
  const systemPreferences = Object.assign(new EventEmitter(), {
    getAccentColor: () => { if (accent instanceof Error) throw accent; return accent }
  })
  const electron = {
    nativeTheme, systemPreferences,
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: (key) => handlers.delete(key) },
    BrowserWindow: { getAllWindows: () => windows }
  }
  const window = (id, state = {}) => ({
    isDestroyed: () => !!state.destroyed,
    webContents: {
      id, isDestroyed: () => !!state.contentsDestroyed,
      send: (channel, payload) => {
        if (state.closing) throw new Error('Object has been destroyed')
        sent.push({ id, channel, payload })
      }
    }
  })
  return { electron, nativeTheme, systemPreferences, handlers, sent, windows, window, accent: (value) => { accent = value } }
}

function testNativeLifecycle () {
  const f = nativeFixture()
  const appearance = load('src/main/appearance.js', { electron: f.electron })
  f.windows.push(f.window(1), f.window(2), f.window(3, { destroyed: true }), f.window(4, { contentsDestroyed: true }))
  appearance.start((id) => id === 1 ? 0 : 1)
  appearance.start()
  assert.equal(f.nativeTheme.themeSource, 'system')
  for (const [emitter, event] of [[f.nativeTheme, 'updated'], [f.systemPreferences, 'accent-color-changed'], [f.systemPreferences, 'color-changed']]) {
    assert.equal(emitter.listenerCount(event), 1)
  }
  const get = (id) => f.handlers.get('appearance:get')({ sender: { id } })
  assert.equal(get(1).panelOpacity, 0)
  assert.equal(get(2).panelOpacity, 1)
  assert.equal(get(1).accent, '#cc33aa')
  assert.equal(get(1).reducedTransparency, false)
  f.nativeTheme.shouldUseDarkColors = true
  f.nativeTheme.shouldUseHighContrastColors = true
  f.nativeTheme.shouldUseReducedTransparency = true
  f.nativeTheme.emit('updated')
  assert.equal(f.sent.length, 2)
  for (const { channel, payload } of f.sent) {
    assert.equal(channel, 'appearance:changed')
    assert.equal(payload.dark, true)
    assert.equal(payload.highContrast, true)
    assert.equal(payload.reducedTransparency, true)
  }
  assert.equal(f.sent[0].payload.panelOpacity, 0)
  assert.equal(f.sent[1].payload.panelOpacity, 1)
  delete f.nativeTheme.shouldUseReducedTransparency
  assert.equal(get(1).reducedTransparency, false)
  for (const [input, expected] of [['00AA88FF', '#00aa88'], ['00000000', '#000000'], ['ffffffff', '#ffffff'], ['#112233', '#808080'], ['112233', '#808080'], [null, '#808080'], [new Error('native unavailable'), '#808080']]) {
    f.accent(input)
    assert.equal(get(1).accent, expected)
  }
  f.accent('123456ff')
  f.systemPreferences.emit('accent-color-changed')
  f.systemPreferences.emit('color-changed')
  assert.equal(f.sent.length, 6)
  assert.equal(f.sent.at(-1).payload.accent, '#123456')

  // One native window closing must not prevent the other displays updating.
  f.windows.unshift(f.window(5, { closing: true }))
  assert.doesNotThrow(() => f.nativeTheme.emit('updated'))
  assert.equal(f.sent.length, 8)
  appearance.dispose()
  appearance.dispose()
  assert.equal(f.handlers.size, 0)
  for (const [emitter, event] of [[f.nativeTheme, 'updated'], [f.systemPreferences, 'accent-color-changed'], [f.systemPreferences, 'color-changed']]) {
    assert.equal(emitter.listenerCount(event), 0)
    emitter.emit(event)
  }
  assert.equal(f.sent.length, 8)
  appearance.start()
  assert.equal(get(1).panelOpacity, .84)
  appearance.dispose()
  return appearance
}

function storeFixture (appearance) {
  let disk = JSON.stringify({ version: 6, global: { library: [{ id: 'keep' }], gameOrder: ['keep'], custom: 'preserved' }, displays: {
    left: { followPrimary: true, ui: { scale: 1.2, railRows: 6, showClock: false } },
    right: { ui: { panelOpacity: .25 } }
  } })
  const mockFs = {
    readFileSync: () => disk, mkdirSync: () => {},
    writeFileSync: (file, text) => { assert.equal(path.basename(file), 'config.json'); disk = text }
  }
  const reload = () => load('src/main/store.js', { electron: { app: { getPath: () => 'fixture-only' } }, './appearance': appearance, 'node:fs': mockFs })
  return { reload, read: () => JSON.parse(disk) }
}

function testStore (appearance) {
  const fixture = storeFixture(appearance)
  let store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.panelOpacity, .84)
  assert.equal(store.ensureDisplay('new').ui.panelOpacity, .84)
  store.patchDisplay('left', { ui: { panelOpacity: 0 } })
  store.patchDisplay('right', { ui: { panelOpacity: 1 } })
  store.flush()
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.panelOpacity, 0)
  assert.equal(store.displayCfg('right').ui.panelOpacity, 1)
  store.patchDisplay('left', { wallpaper: { dim: .2 }, ui: { showLyrics: false } })
  assert.equal(store.displayCfg('left').ui.panelOpacity, 0)
  for (const [input, expected] of [[0, 0], [1, 1], [.333, .333], [-.01, 0], [1.01, 1], [null, .84], [undefined, .84], ['0.3', .84], [NaN, .84], [Infinity, .84], [-Infinity, .84], [false, .84], [{}, .84]]) {
    store.patchDisplay('left', { ui: { panelOpacity: input } })
    assert.equal(store.displayCfg('left').ui.panelOpacity, expected)
    assert.equal(store.displayCfg('right').ui.panelOpacity, 1)
    store.flush()
    store = fixture.reload()
    assert.equal(store.displayCfg('left').ui.panelOpacity, expected)
  }
  const imported = fixture.read()
  imported.displays.left.ui.panelOpacity = -2
  imported.displays.right.ui.panelOpacity = 2
  imported.displays.invalid = { ui: { panelOpacity: '0.2' } }
  store.replace(imported)
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.panelOpacity, 0)
  assert.equal(store.displayCfg('right').ui.panelOpacity, 1)
  assert.equal(store.displayCfg('invalid').ui.panelOpacity, .84)
  assert.equal(store.displayCfg('left').ui.scale, 1.2)
  assert.equal(store.displayCfg('left').ui.railRows, 6)
  assert.equal(store.displayCfg('left').ui.showClock, false)
  assert.equal(store.displayCfg('left').ui.showLyrics, false)
  assert.equal(store.displayCfg('left').followPrimary, true)
  assert.equal(store.displayCfg('left').ui.showRecentFiles, true)
  assert.equal(store.DEFAULT_DISPLAY().ui.railRows, 4)
  store.patchDisplay('left', { ui: { showRecentFiles: false, railRows: 4 } })
  store.flush()
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.showRecentFiles, false)
  assert.equal(store.displayCfg('right').ui.showRecentFiles, true)
  assert.equal(store.displayCfg('left').ui.railRows, 4)
  for (const rows of [3, 5, 4]) {
    store.patchDisplay('left', { ui: { railRows: rows } })
    store.flush()
    store = fixture.reload()
    assert.equal(store.displayCfg('left').ui.railRows, rows)
    assert.equal(store.displayCfg('left').ui.showRecentFiles, false)
  }
  store.patchDisplay('left', { ui: { showRecentFiles: true } })
  store.flush()
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.showRecentFiles, true)
  assert.equal(store.displayCfg('left').ui.cardOpacity, 1)
  assert.equal(store.ensureDisplay('new').ui.cardOpacity, 1)
  store.patchDisplay('left', { ui: { cardOpacity: .45 } })
  store.flush()
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.cardOpacity, .45)
  assert.equal(store.displayCfg('right').ui.cardOpacity, 1)
  store.patchDisplay('left', { ui: { panelOpacity: .5, scale: 1.2 } })
  assert.equal(store.displayCfg('left').ui.cardOpacity, .45)
  for (const [input, expected] of [[0, 0], [1, 1], [-2, 0], [2, 1], [null, 1], ['0.2', 1], [NaN, 1], [Infinity, 1]]) {
    store.patchDisplay('left', { ui: { cardOpacity: input } })
    store.flush()
    store = fixture.reload()
    assert.equal(store.displayCfg('left').ui.cardOpacity, expected)
    assert.equal(store.displayCfg('left').ui.panelOpacity, .5)
    assert.equal(store.displayCfg('right').ui.cardOpacity, 1)
  }
  const importedCards = fixture.read()
  importedCards.displays.left.ui.cardOpacity = -.4
  importedCards.displays.right.ui.cardOpacity = 1.4
  store.replace(importedCards)
  store = fixture.reload()
  assert.equal(store.displayCfg('left').ui.cardOpacity, 0)
  assert.equal(store.displayCfg('right').ui.cardOpacity, 1)
  assert.equal(store.get().global.library[0].id, 'keep')
  assert.equal(store.get().global.gameOrder[0], 'keep')
  assert.equal(store.get().global.custom, 'preserved')
  store.patchDisplay('left', { ui: { panelOpacity: 0 } })
  return store
}

function testWindowRouting (store) {
  const f = nativeFixture()
  let nextId = 100
  class EdgeWindow extends EventEmitter {
    constructor () {
      super()
      this.id = nextId++
      this.destroyed = false
      this.webContents = f.window(this.id).webContents
      f.windows.push(this)
    }
    isDestroyed () { return this.destroyed }
    destroy () { this.destroyed = true; this.emit('closed') }
    loadFile () {}
  }
  const edgebar = load('src/main/edgebar.js', {
    electron: { BrowserWindow: EdgeWindow }, './logger': { log: () => {} }, './store': store
  })
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
  const specs = [{ id: 'left', display: { bounds } }, { id: 'right', display: { bounds: { ...bounds, x: 1920 } } }]
  edgebar.sync(specs)
  assert.equal(edgebar.keyForContents(100), 'left')
  assert.equal(edgebar.keyForContents(101), 'right')
  assert.equal(edgebar.keyForContents(999), null)
  const appearance = load('src/main/appearance.js', { electron: f.electron })
  f.windows.push(f.window(1), f.window(2), f.window(3))
  const source = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8')
  const start = source.indexOf('appearance.start((senderId) => {')
  const end = source.indexOf('\n  })', start)
  assert.ok(start >= 0 && end > start)
  vm.runInNewContext(source.slice(start, end + 5), { appearance, store, edgebar, winKey: new Map([[1, 'left'], [2, 'right']]) })
  const get = (id) => f.handlers.get('appearance:get')({ sender: { id } })
  assert.equal(get(1).panelOpacity, 0)
  assert.equal(get(100).panelOpacity, 0)
  assert.equal(get(2).panelOpacity, 1)
  assert.equal(get(101).panelOpacity, 1)
  assert.equal(get(3).panelOpacity, .84)
  const patchStart = source.indexOf("ipcMain.handle('settings:patch-display'")
  const patchEnd = source.indexOf("ipcMain.handle('settings:patch-global'", patchStart)
  assert.ok(patchStart >= 0 && patchEnd > patchStart)
  let refreshes = 0
  vm.runInNewContext(source.slice(patchStart, patchEnd), {
    ipcMain: f.electron.ipcMain, store, appearance, syncRecentFiles: () => {},
    queueRebuild: () => {}, refreshAllOverlays: () => { refreshes++ }, payloadForKey: (key) => store.displayCfg(key)
  })
  f.handlers.get('settings:patch-display')({}, 'left', { ui: { panelOpacity: .4 } })
  assert.equal(refreshes, 1)
  assert.equal(get(1).panelOpacity, .4)
  assert.equal(get(100).panelOpacity, .4)
  assert.equal(get(2).panelOpacity, 1)
  assert.equal(get(101).panelOpacity, 1)
  assert.equal(f.sent.length, 5)
  assert.equal(f.sent.find((value) => value.id === 100).payload.panelOpacity, .4)
  assert.equal(f.sent.find((value) => value.id === 101).payload.panelOpacity, 1)
  edgebar.rebuild()
  assert.equal(edgebar.keyForContents(100), null)
  assert.equal(edgebar.keyForContents(102), 'left')
  assert.equal(get(102).panelOpacity, .4)
  edgebar.sync([specs[1]])
  assert.equal(edgebar.keyForContents(102), null)
  assert.equal(edgebar.keyForContents(103), 'right')
  edgebar.stop()
  assert.equal(edgebar.keyForContents(103), null)
  appearance.dispose()
  store.flush()
}

function runNative () {
  const { app, nativeTheme, systemPreferences } = require('electron')
  const temporary = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'auradesk-theme-native-'))
  app.setPath('userData', temporary)
  app.whenReady().then(() => {
    const appearance = require('../src/main/appearance')
    appearance.start()
    assert.equal(nativeTheme.themeSource, 'system')
    const state = appearance.snapshot()
    assert.equal(state.dark, !!nativeTheme.shouldUseDarkColors)
    assert.equal(state.highContrast, !!nativeTheme.shouldUseHighContrastColors)
    assert.equal(state.reducedTransparency, !!nativeTheme.shouldUseReducedTransparency)
    const raw = systemPreferences.getAccentColor()
    assert.equal(state.accent, '#' + raw.slice(0, 6).toLowerCase())
    console.log('PASS: live Windows theme snapshot ' + JSON.stringify(state))
    appearance.dispose()
    app.quit()
  }).catch((error) => { console.error(error); app.exit(1) })
}

if (process.versions.electron && process.argv.includes('--native')) runNative()
else {
  const appearance = testNativeLifecycle()
  const store = testStore(appearance)
  testWindowRouting(store)
  console.log('PASS: system theme source, accent parsing/fallback, reduced transparency, native event cleanup/restart, closing-window isolation, opacity endpoints/import/reload, overlay/edgebar per-display routing and patch broadcast')
}
