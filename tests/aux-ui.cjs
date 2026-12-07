'use strict'
const { app, BrowserWindow, ipcMain } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const appRoot = process.argv.find((arg) => arg.startsWith('--app-root='))?.slice('--app-root='.length) || root
const tag = process.argv.find((arg) => arg.startsWith('--tag='))?.slice('--tag='.length) || 'calm-aux'
const src = path.join(appRoot, 'src')
const out = path.join(root, 'verification', 'visual')
const errors = []
const captures = []
const shapes = []
const toggles = []
const petActions = []
const character = { id: 'fixture-aura', name: 'Aura', visual: { mode: 'still' } }
const settings = { ttsMode: 'off', ttsProvider: 'fish', petOn: false, petScale: 1 }

app.setPath('userData', path.join(root, 'work', 'aux-ui-profile'))
app.commandLine.appendSwitch('disable-gpu')
app.on('window-all-closed', () => {})
ipcMain.handle('companion:init', () => ({ characters: [character], settings }))
ipcMain.handle('companion:settings', () => settings)
ipcMain.handle('companion:patch-settings', (_event, patch) => Object.assign(settings, patch))
ipcMain.handle('companion:asset-url', () => '')
ipcMain.handle('companion:save-character', (_event, value) => value)
ipcMain.handle('companion:win', () => true)
ipcMain.handle('pet:win', (_event, action) => { petActions.push(action); return true })
ipcMain.handle('overlay:window-shot', () => ({ ok: false }))
ipcMain.on('edgebar:set-shape', (_event, rects) => shapes.push(rects))
ipcMain.on('edgebar:toggle-hwnd', (_event, handle) => toggles.push(handle))

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until (predicate, message) {
  for (let i = 0; i < 100; i++) { if (await predicate()) return; await pause(30) }
  throw new Error('Timed out: ' + message)
}
async function open (kind, width, height) {
  const win = new BrowserWindow({
    width, height, frame: false, show: false, transparent: true,
    useContentSize: true, backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(src, 'preload', kind === 'edgebar' ? 'edgebar.js' : 'companion.js'),
      contextIsolation: true, sandbox: true, offscreen: true, backgroundThrottling: false
    }
  })
  win.webContents.on('console-message', (_event, level, message) => { if (level === 3) errors.push({ kind, message }) })
  win.webContents.on('preload-error', (_event, _file, error) => errors.push({ kind, message: error.message }))
  await win.loadFile(path.join(src, 'renderer', kind, 'index.html'))
  return win
}
async function capture (win, name, selectors) {
  await pause(280)
  const audit = await win.webContents.executeJavaScript(`(() => {
    const issues = []
    const elements = {}
    for (const selector of ${JSON.stringify(selectors)}) {
      const el = document.querySelector(selector)
      if (!el || el.closest('[hidden]')) continue
      const r = el.getBoundingClientRect(), style = getComputedStyle(el)
      elements[selector] = { x:r.x, y:r.y, width:r.width, height:r.height, background:style.backgroundColor, color:style.color }
      if (r.x < -1 || r.right > innerWidth + 1 || r.y < -1 || r.bottom > innerHeight + 1) issues.push(selector + ' outside viewport')
      if (el.scrollWidth > el.clientWidth + 3) issues.push(selector + ' horizontal overflow')
    }
    return { viewport:[innerWidth,innerHeight], elements, issues }
  })()`)
  assert.deepEqual(audit.issues, [], name + ' layout')
  fs.writeFileSync(path.join(out, `${tag}-${name}.png`), (await win.webContents.capturePage()).toPNG())
  fs.writeFileSync(path.join(out, `${tag}-${name}.json`), JSON.stringify(audit, null, 2))
  captures.push({ name, ...audit })
}
async function run () {
  require(path.join(src, 'main', 'appearance.js')).start()
  fs.mkdirSync(out, { recursive: true })
  const companion = await open('companion', 460, 700)
  const cp = (code) => companion.webContents.executeJavaScript(code)
  await until(() => cp('char?.id === "fixture-aura"'), 'companion boot')
  await capture(companion, 'companion', ['#app', '#titlebar', '#stage'])
  await cp('document.getElementById("btnChar").click(); 1')
  assert.equal(await cp('document.getElementById("charDrawer").hidden'), false)
  await capture(companion, 'companion-persona', ['#app', '#charDrawer', '.cd-head', '#drawerTabs', '#tabPersona'])
  await cp('document.querySelector("#drawerTabs [data-t=visual]").click(); 1')
  await capture(companion, 'companion-visual', ['#app', '#charDrawer', '#tabVisual'])
  await cp('document.querySelector("#drawerTabs [data-t=settings]").click(); 1')
  await until(() => cp('document.getElementById("cpTtsMode").value === "off"'), 'companion settings')
  await capture(companion, 'companion-settings', ['#app', '#charDrawer', '#tabSettings'])
  companion.setContentSize(380, 520)
  await until(() => cp('innerWidth === 380'), 'companion minimum size')
  await capture(companion, 'companion-min', ['#app', '#charDrawer', '#tabSettings'])
  const bodyColor = await cp('getComputedStyle(document.body).color')
  if (!process.argv.includes('--baseline')) assert.ok(bodyColor !== 'rgb(241, 242, 237)', 'companion uses the light theme text')
  companion.destroy()

  const edgebar = await open('edgebar', 1600, 118)
  await until(() => shapes.length > 0, 'edgebar collapsed shape')
  assert.equal(shapes.at(-1)[0].height, 3)
  edgebar.webContents.send('edgebar:win-list', [
    { h: 101, pn: 'Editor', t: 'Editor', fg: true, min: false },
    { h: 102, pn: 'Library', t: 'Game Library', fg: false, min: true }
  ])
  edgebar.webContents.send('edgebar:open')
  await until(() => edgebar.webContents.executeJavaScript('document.querySelectorAll(".ecard").length === 2 && document.body.classList.contains("open")'), 'edgebar open')
  await capture(edgebar, 'edgebar', ['#bar', '#cards', '.ecard'])
  await edgebar.webContents.executeJavaScript('document.querySelector(".ecard").click(); 1')
  await until(() => toggles.length === 1, 'edgebar activation routing')
  assert.equal(toggles[0], 101)
  edgebar.webContents.send('edgebar:win-list', [])
  await until(() => edgebar.webContents.executeJavaScript('!!document.querySelector(".empty")'), 'edgebar empty state')
  await capture(edgebar, 'edgebar-empty', ['#bar', '#cards', '.empty'])
  await edgebar.webContents.executeJavaScript('document.getElementById("bar").dispatchEvent(new MouseEvent("mouseleave")); 1')
  await until(() => edgebar.webContents.executeJavaScript('!document.body.classList.contains("open")'), 'edgebar close')
  await until(() => shapes.at(-1)[0].height === 3, 'edgebar restores thin trigger')
  edgebar.destroy()

  const pet = await open('pet', 300, 520)
  await until(() => pet.webContents.executeJavaScript('document.getElementById("stageFallback").hidden === false'), 'pet fallback')
  assert.equal(await pet.webContents.executeJavaScript('getComputedStyle(document.body).backgroundColor'), 'rgba(0, 0, 0, 0)')
  await pet.webContents.executeJavaScript('document.getElementById("petBar").style.opacity="1"; 1')
  await capture(pet, 'pet', ['#stage', '#petBar', '#btnPetClose'])
  await pet.webContents.executeJavaScript('document.getElementById("btnPetClose").click(); 1')
  await until(() => petActions.length === 1, 'pet close routing')
  assert.equal(petActions[0], 'close')
  pet.destroy()
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(root, 'verification', 'aux-ui-result.json'), JSON.stringify({ ok: true, captures, errors }, null, 2))
  console.log('PASS: companion tabs and minimum size, edgebar activation and thin trigger restore, transparent pet close, ' + captures.length + ' layout captures')
  app.quit()
}
app.whenReady().then(run).catch((error) => { console.error(error); app.exit(1) })
setTimeout(() => { console.error('Auxiliary UI timeout'); app.exit(1) }, 40000).unref()
