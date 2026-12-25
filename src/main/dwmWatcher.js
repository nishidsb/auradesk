'use strict'

const path = require('node:path')
const { execFile } = require('node:child_process')

function parseDwmPid (output) {
  const match = /"dwm\.exe","(\d+)"/i.exec(String(output || ''))
  return match ? match[1] : ''
}

/**
 * A DWM restart replaces the compositor while keeping this app alive.
 * Electron exposes GPU-process exits but not DWM restarts, so sample the
 * Windows task list at a low frequency and report a PID change.
 */
function createDwmWatcher ({
  onChange,
  log = () => {},
  exec = execFile,
  intervalMs = 4000,
  timeoutMs = 4500,
  tasklistPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe')
} = {}) {
  let lastPid = ''
  let timer = null
  let busy = false
  let disposed = false
  let checks = 0
  let errors = 0

  function poll () {
    if (disposed || busy) return
    busy = true
    try {
      exec(tasklistPath, ['/FI', 'IMAGENAME eq dwm.exe', '/FO', 'CSV', '/NH'], {
        windowsHide: true,
        timeout: timeoutMs
      }, (error, stdout) => {
        busy = false
        if (disposed) return
        checks++
        if (error) {
          errors++
          return
        }
        const pid = parseDwmPid(stdout)
        if (!pid) return
        if (lastPid && pid !== lastPid) {
          const previous = lastPid
          lastPid = pid
          log('[recovery] dwm pid changed ' + previous + ' -> ' + pid)
          try {
            if (typeof onChange === 'function') onChange({ previous, current: pid })
          } catch (err) {
            log('[recovery] dwm handler failed: ' + String(err && (err.stack || err.message) || err))
          }
        } else {
          lastPid = pid
        }
      })
    } catch (error) {
      busy = false
      errors++
    }
  }

  function start () {
    if (timer || disposed) return
    poll()
    timer = setInterval(poll, intervalMs)
    if (timer.unref) timer.unref()
  }

  function stop () {
    disposed = true
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  function snapshot () {
    return { lastPid, busy, checks, errors, disposed }
  }

  return { start, stop, poll, snapshot }
}

module.exports = { createDwmWatcher, parseDwmPid }
