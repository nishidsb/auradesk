'use strict'
const { nativeTheme, systemPreferences, ipcMain, BrowserWindow } = require('electron')

const DEFAULT_OPACITY = 0.84
let resolveOpacity = () => DEFAULT_OPACITY
let started = false

function panelOpacity (value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : DEFAULT_OPACITY
}

function snapshot (senderId) {
  let accent = '#808080'
  try {
    const raw = systemPreferences.getAccentColor()
    if (/^[0-9a-f]{8}$/i.test(raw)) accent = '#' + raw.slice(0, 6).toLowerCase()
  } catch {}
  return {
    accent,
    dark: !!nativeTheme.shouldUseDarkColors,
    highContrast: !!nativeTheme.shouldUseHighContrastColors,
    reducedTransparency: !!nativeTheme.shouldUseReducedTransparency,
    panelOpacity: panelOpacity(resolveOpacity(senderId))
  }
}

function broadcast () {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('appearance:changed', snapshot(win.webContents.id))
      }
    } catch {
      // A native window can close between the liveness check and IPC delivery.
    }
  }
}

function start (getOpacity) {
  if (started) return
  nativeTheme.themeSource = 'system'
  started = true
  if (getOpacity) resolveOpacity = getOpacity
  ipcMain.handle('appearance:get', (event) => snapshot(event.sender.id))
  nativeTheme.on('updated', broadcast)
  systemPreferences.on('accent-color-changed', broadcast)
  systemPreferences.on('color-changed', broadcast)
}

function dispose () {
  if (!started) return
  ipcMain.removeHandler('appearance:get')
  nativeTheme.removeListener('updated', broadcast)
  systemPreferences.removeListener('accent-color-changed', broadcast)
  systemPreferences.removeListener('color-changed', broadcast)
  resolveOpacity = () => DEFAULT_OPACITY
  started = false
}

module.exports = { start, dispose, broadcast, snapshot, panelOpacity }
