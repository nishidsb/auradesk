'use strict'
const { app, BrowserWindow, nativeTheme, systemPreferences, shell } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const appRoot = process.argv.find((a) => a.startsWith('--app-root='))?.slice(11) || root
const src = path.join(appRoot, 'src')
const tag = process.argv.includes('--packaged') ? 'packaged' : 'source'
const profile = path.join(root, 'work', 'smoke-profile-' + tag)
const errors = []
app.setPath('userData', profile)
app.commandLine.appendSwitch('disable-gpu')
BrowserWindow.prototype.show = function () {}
BrowserWindow.prototype.showInactive = function () {}
app.on('browser-window-created', (_event, win) => {
  win.webContents.on('preload-error', (_e, _file, error) => errors.push(error.message))
  win.webContents.on('console-message', (_e, level, message) => { if (level === 3) errors.push(message) })
})
const store = require(path.join(src, 'main/store.js'))
const seed = store.defaults()
seed.global.musicSource = 'local'
seed.global.library = [{ id: 'smoke', name: 'Smoke fixture', target: 'fixture.exe', kind: 'exe' }]
seed.global.edgeBarOn = false
seed.global.hotkeyToggle = ''
seed.global.hotkeySettings = ''
store.replace(seed)
const actualGetPath = app.getPath.bind(app)
const fileRoot = path.join(actualGetPath('userData'), 'recent-fixtures')
for (const name of ['desktop', 'downloads']) fs.mkdirSync(path.join(fileRoot, name), { recursive: true })
const fileName = 'new-file-' + Date.now() + '.txt'
const fixtureFile = path.join(fileRoot, 'downloads', fileName)
fs.writeFileSync(fixtureFile, 'recent file integration fixture')
app.getPath = name => ['desktop', 'downloads'].includes(name) ? path.join(fileRoot, name) : actualGetPath(name)
const fileActions = []
let taskManagerFailure = false
shell.openPath = async file => {
  fileActions.push(['open', file])
  return taskManagerFailure && path.basename(file).toLowerCase() === 'taskmgr.exe' ? 'fixture task manager error' : ''
}
shell.showItemInFolder = file => { fileActions.push(['reveal', file]) }
require(path.join(src, 'main/main.js'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until (fn, name) {
  for (let i = 0; i < 120; i++) { const result = await fn(); if (result) return result; await pause(40) }
  throw new Error('Timed out: ' + name)
}
async function run () {
  const overlay = await until(() => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('/overlay/')), 'main overlay creation')
  await until(() => overlay.webContents.executeJavaScript('!!window.auraTheme && !!document.querySelector(".tile")').catch(() => false), 'real overlay init')
  const toolbar = await overlay.webContents.executeJavaScript('[...document.querySelectorAll("#iconsL button")].map(button=>button.id)')
  assert.deepEqual(toolbar, ['dockLib', 'dockSet', 'dockOut', 'dockIn', 'dockTasks'])
  assert.equal(await overlay.webContents.executeJavaScript('!!document.querySelector("#platL,#dockDesk,#dockHide,.rail-hr")'), false)
  await overlay.webContents.executeJavaScript('document.getElementById("dockTasks").click();1')
  await until(() => fileActions.length === 1, 'task manager opens through the real preload and main IPC')
  assert.equal(fileActions[0][1].toLowerCase(), path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'Taskmgr.exe').toLowerCase())
  await until(() => overlay.webContents.executeJavaScript('!document.getElementById("dockTasks").disabled'), 'task manager button reenables')
  taskManagerFailure = true
  await overlay.webContents.executeJavaScript('document.getElementById("dockTasks").click();1')
  await until(() => overlay.webContents.executeJavaScript('document.getElementById("toast").textContent.includes("fixture task manager error")'), 'task manager error is visible')
  await until(() => overlay.webContents.executeJavaScript('!document.getElementById("dockTasks").disabled'), 'failed task manager button reenables')
  taskManagerFailure = false
  fileActions.length = 0
  const native = await overlay.webContents.executeJavaScript('window.auraAppearance.get()')
  assert.equal(native.dark, nativeTheme.shouldUseDarkColors)
  assert.equal(native.accent, '#' + systemPreferences.getAccentColor().slice(0, 6).toLowerCase())
  await overlay.webContents.executeJavaScript('window.aura.openSettings(); 1')
  const settings = await until(() => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes('/settings/')), 'real settings creation')
  await until(() => settings.webContents.executeJavaScript('!!document.getElementById("sPanelOpacity")').catch(() => false), 'real settings init')
  const displayKey = await overlay.webContents.executeJavaScript('S.key')
  await settings.webContents.executeJavaScript('[...document.querySelectorAll(".disp-item")].find(el=>el.dataset.key===' + JSON.stringify(displayKey) + ').click(); 1')
  await settings.webContents.executeJavaScript('const s=document.getElementById("sPanelOpacity");s.value=60;s.dispatchEvent(new Event("input",{bubbles:true}));1')
  await until(async () => (await overlay.webContents.executeJavaScript('window.auraTheme.current.panelOpacity')) === .4, 'real main IPC opacity update')
  await settings.webContents.executeJavaScript('document.getElementById("sCardOpacity").value=35;document.getElementById("sCardOpacity").dispatchEvent(new Event("input",{bubbles:true}));1')
  await until(async () => (await overlay.webContents.executeJavaScript('getComputedStyle(document.querySelector(".tile-art")).opacity')) === '0.65', 'real main IPC card opacity update')
  assert.equal(await overlay.webContents.executeJavaScript('window.auraTheme.current.panelOpacity'), .4)
  assert.equal(await overlay.webContents.executeJavaScript('getComputedStyle(document.querySelector(".tile-caption")).opacity'), '1')
  store.flush()
  assert.equal(JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8')).displays[displayKey].ui.cardOpacity, .65)
  const recent = await until(async () => {
    const value = await overlay.webContents.executeJavaScript('window.aura.recentFiles()')
    return value.items?.some(item => item.name === fileName) ? value : null
  }, 'real recent file scan through preload')
  const entry = recent.items.find(item => item.name === fileName)
  assert.equal('path' in entry || 'full' in entry, false)
  assert.equal((await overlay.webContents.executeJavaScript('window.aura.openRecentFile(' + JSON.stringify(entry.id) + ')')).ok, true)
  assert.equal((await overlay.webContents.executeJavaScript('window.aura.revealRecentFile(' + JSON.stringify(entry.id) + ')')).ok, true)
  assert.deepEqual(fileActions, [['open', fixtureFile], ['reveal', fixtureFile]])
  assert.equal((await overlay.webContents.executeJavaScript('window.aura.openRecentFile("forged-file-id")')).ok, false)
  await settings.webContents.executeJavaScript('document.querySelector(\'[data-toggle="ui.showRecentFiles"]\').click(); 1')
  await until(() => overlay.webContents.executeJavaScript('document.getElementById("recentFiles").hidden'), 'real recent shelf disable')
  await settings.webContents.executeJavaScript('document.querySelector(\'[data-toggle="ui.showRecentFiles"]\').click(); 1')
  await until(async () => !(await overlay.webContents.executeJavaScript('document.getElementById("recentFiles").hidden')), 'real recent shelf reenable')
  const scaling = []
  for (const value of [.75, 1, 1.4]) {
    await settings.webContents.executeJavaScript(`(() => { const slider=document.getElementById('sUi'); slider.value=${value}; slider.dispatchEvent(new Event('input',{bubbles:true})); return true })()`)
    await until(async () => (await overlay.webContents.executeJavaScript('S.cfg.ui.scale')) === value, 'real main IPC scaling '+value)
    scaling.push(await overlay.webContents.executeJavaScript(`({scale:S.cfg.ui.scale,root:parseFloat(getComputedStyle(document.documentElement).fontSize),font:parseFloat(getComputedStyle(document.querySelector('.recent-name')).fontSize),button:document.getElementById('dockLib').getBoundingClientRect().width,header:!!document.querySelector('.desktop-masthead')})`))
  }
  for (let i=1;i<scaling.length;i++) {
    assert.ok(scaling[i].font > scaling[i-1].font * 1.2, 'real settings scale changes actual text')
    assert.ok(scaling[i].button > scaling[i-1].button * 1.2, 'real settings scale changes actual controls')
    assert.equal(scaling[i].header, false)
  }
  assert.deepEqual(errors, [])
  fs.mkdirSync(path.join(root, 'verification'), { recursive: true })
  fs.writeFileSync(path.join(root, 'verification', 'smoke-' + tag + '.json'), JSON.stringify({ ok: true, appRoot, native, mainIpcOpacity: .4, headerRemoved: true, scaling, recentFilesIpc: true, recentFilesActions: true, recentFilesToggle: true, errors }, null, 2))
  console.log('PASS: full main-process startup, real overlay/settings preloads, native accent/dark snapshot, settings-to-main-to-overlay transparency')
  app.quit()
}
function failed (error) {
  console.error(error)
  require(path.join(src, 'main/launcher.js')).stop()
  require(path.join(src, 'main/edgebar.js')).stop()
  require(path.join(src, 'main/appearance.js')).dispose()
  app.exit(1)
}
app.whenReady().then(run).catch(failed)
setTimeout(() => failed(new Error('Main smoke timeout')), 18000).unref()
