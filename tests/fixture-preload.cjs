'use strict'
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('auraAppearance', {
  get: () => ipcRenderer.invoke('appearance:get'),
  onChange: (callback) => ipcRenderer.on('appearance:changed', (_event, value) => callback(value))
})
const callbacks = new Map()
const api = {}
const kind = process.argv.find((arg) => arg.startsWith('--fixture-kind=')).split('=')[1]
const methods = ['init', 'launch', 'reveal', 'remove', 'setGameOrder', 'ignoreMouse', 'setShape', 'reportError', 'openSettings', 'openTaskManager', 'hide', 'setLibraryOpen', 'recentFiles', 'refreshRecentFiles', 'openRecentFile', 'revealRecentFile', 'quit', 'player', 'tick', 'appState', 'windowShot', 'toggleApp', 'volume', 'mute', 'volumeState', 'audioDevs', 'setDev', 'showDesktop', 'openListen1', 'fgInfo', 'padHere', 'publishCards', 'patchDisplay', 'patchGlobal', 'scanStartMenu', 'importStartMenu', 'importSteam', 'importEpic', 'fillCovers', 'addGames', 'scanFolder', 'setCover', 'removeGame', 'renameGame', 'addMusic', 'scanMusic', 'removeMusicFolder', 'smtcStatus', 'window', 'openUserData']
for (const name of methods) api[name] = (...args) => ipcRenderer.invoke('fixture:call', kind, name, ...args)
for (const name of ['onConfig', 'onCommand', 'onSync', 'onSmtc', 'onLibraryChange', 'onApps', 'onToggleResult', 'onVolume', 'onDevs', 'onFg', 'onPadHost', 'onPetState', 'onRefresh', 'onMusicProgress', 'onImportProgress', 'onRecentFiles']) {
  api[name] = (callback) => { callbacks.set(name, callback) }
}
ipcRenderer.on('fixture:event', (_event, name, data) => { if (callbacks.has(name)) callbacks.get(name)(data) })
contextBridge.exposeInMainWorld(kind === 'settings' ? 'auraSet' : 'aura', api)
