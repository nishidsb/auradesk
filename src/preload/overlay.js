'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('auraAppearance', {
  get: () => ipcRenderer.invoke('appearance:get'),
  onChange: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('appearance:changed', listener)
    return () => ipcRenderer.removeListener('appearance:changed', listener)
  }
})
// 桌宠依赖持续自主上屏：渲染层层面再兜底关闭后台节流（rAF/timer/合成）
try {
  const { webFrame } = require('electron')
  if (webFrame && webFrame.setBackgroundThrottling) webFrame.setBackgroundThrottling(false)
} catch (e) { console.warn('[overlay preload] webFrame 节流关闭失败', e && e.message) }

contextBridge.exposeInMainWorld('aura', {
  init: () => ipcRenderer.invoke('overlay:init'),
  recentFiles: () => ipcRenderer.invoke('recent-files:get'),
  refreshRecentFiles: () => ipcRenderer.invoke('recent-files:refresh'),
  openRecentFile: (id) => ipcRenderer.invoke('recent-files:open', id),
  revealRecentFile: (id) => ipcRenderer.invoke('recent-files:reveal', id),
  onRecentFiles: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('recent-files:changed', listener)
    return () => ipcRenderer.removeListener('recent-files:changed', listener)
  },
  // v0.3.38：弃用 setShape（裁剪视觉）。动态穿透：渲染层判断光标在热元素上时关穿透
  ignoreMouse: (on) => ipcRenderer.send('overlay:ignore-mouse', on),
  setShape: (rects) => ipcRenderer.send('overlay:set-shape', rects),
  reportError: (kind, msg, stack) => ipcRenderer.send('overlay:renderer-error', kind, msg, stack),
  openSettings: () => ipcRenderer.send('overlay:open-settings'),
  openTaskManager: () => ipcRenderer.invoke('overlay:task-manager'),
  hide: () => ipcRenderer.send('overlay:hide'),
  setLibraryOpen: (open) => ipcRenderer.invoke('overlay:library-open', open),
  quit: () => ipcRenderer.send('overlay:quit'),
  launch: (id) => ipcRenderer.invoke('overlay:launch', id),
  reveal: (id) => ipcRenderer.invoke('overlay:reveal', id),
  remove: (id) => ipcRenderer.invoke('overlay:remove', id),
  setGameOrder: (ids) => ipcRenderer.invoke('games:set-order', ids),
  player: (cmd, arg) => ipcRenderer.send('player:command', cmd, arg),
  tick: (state) => ipcRenderer.send('player:tick', state),
  onConfig: (cb) => ipcRenderer.on('overlay:config', (_e, p) => cb(p)),
  onCommand: (cb) => ipcRenderer.on('player:cmd', (_e, cmd, arg) => cb(cmd, arg)),
  onSync: (cb) => ipcRenderer.on('player:sync', (_e, s) => cb(s)),
  onSmtc: (cb) => ipcRenderer.on('smtc:state', (_e, s) => cb(s)),
  onLibraryChange: (cb) => ipcRenderer.on('player:library', () => cb()),
  // ---- launcher：程序运行状态 / 音量 / 音频设备 / 显示桌面 ----
  appState: () => ipcRenderer.invoke('overlay:app-state'),
  windowShot: (h) => ipcRenderer.invoke('overlay:window-shot', h),
  toggleApp: (id) => ipcRenderer.send('overlay:toggle-app', id),
  onApps: (cb) => ipcRenderer.on('overlay:app-state', (_e, m) => cb(m)),
  onToggleResult: (cb) => ipcRenderer.on('overlay:toggle-result', (_e, r) => cb(r)),
  volume: (v) => ipcRenderer.send('overlay:volume', v),
  mute: () => ipcRenderer.send('overlay:mute'),
  volumeState: () => ipcRenderer.invoke('overlay:volume-state'),
  onVolume: (cb) => ipcRenderer.on('overlay:volume-state', (_e, s) => cb(s)),
  audioDevs: () => ipcRenderer.invoke('overlay:audio-devs'),
  setDev: (flow, id) => ipcRenderer.send('overlay:set-dev', flow, id),
  onDevs: (cb) => ipcRenderer.on('overlay:audio-devs', (_e, s) => cb(s)),
  showDesktop: () => ipcRenderer.send('overlay:show-desktop'),
  // 播放器空状态 → 直接打开 Listen1
  openListen1: () => ipcRenderer.invoke('overlay:open-listen1'),
  // 前台窗口（手柄模式只在桌面层前面时才接管）
  fgInfo: () => ipcRenderer.invoke('overlay:fg'),
  onFg: (cb) => ipcRenderer.on('overlay:fg', (_e, f) => cb(f)),
  // 手柄归属屏：鼠标在哪块屏，就由那块屏的窗口处理手柄（多屏只让一块处理，避免一次按键执行两遍）
  onPadHost: (cb) => ipcRenderer.on('overlay:pad-host', (_e, key) => cb(key)),
  padHere: () => ipcRenderer.send('overlay:pad-here'),
  // ---- 与 Ryza Assistant 的卡片联动 ----
  publishCards: (list) => ipcRenderer.send('petlink:cards', list),
  onPetState: (cb) => ipcRenderer.on('petlink:state', (_e, s) => cb(s))
})
