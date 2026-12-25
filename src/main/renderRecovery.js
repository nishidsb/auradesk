'use strict'

/**
 * Debounced recovery supervisor for the always-on desktop overlays.
 *
 * Windows can invalidate a transparent window's compositor surface after a
 * hard stall, GPU reset, or DWM restart. A renderer reload keeps the same
 * native window, so it can leave the opaque-black backdrop in place. This
 * controller coalesces lifecycle signals into one full overlay rebuild.
 */
function createRecoveryController ({
  recover,
  log = () => {},
  now = () => performance.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  stallMs = 8000,
  settleMs = 800,
  cooldownMs = 5000
}) {
  if (typeof recover !== 'function') throw new TypeError('recover must be a function')

  let lastTickAt = now()
  let lastRecoveryAt = -Infinity
  let pending = null
  let disposed = false
  let recoveries = 0

  function arm (reason, delay, detail) {
    if (disposed) return
    const dueAt = now() + Math.max(0, delay)
    const item = { reason, detail }
    if (pending) {
      pending.items.push(item)
      if (dueAt < pending.dueAt) {
        clearTimer(pending.timer)
        pending.dueAt = dueAt
        pending.timer = setTimer(fire, Math.max(0, dueAt - now()))
      }
      return
    }
    pending = { dueAt, items: [item], timer: null }
    pending.timer = setTimer(fire, Math.max(0, dueAt - now()))
  }

  function fire () {
    if (disposed) return
    const batch = pending
    pending = null
    if (!batch) return

    const wait = lastRecoveryAt + cooldownMs - now()
    if (wait > 0) {
      pending = { dueAt: now() + wait, items: batch.items, timer: null }
      pending.timer = setTimer(fire, wait)
      return
    }

    lastRecoveryAt = now()
    recoveries++
    const info = {
      attempt: recoveries,
      reasons: batch.items.map((item) => item.reason),
      details: batch.items.map((item) => item.detail).filter((detail) => detail != null)
    }
    log('[recovery] trigger: ' + info.reasons.join(' + '))
    try {
      recover(info)
    } catch (error) {
      log('[recovery] callback failed: ' + String(error && (error.stack || error.message) || error))
    }
  }

  function trigger (reason, delay = settleMs, detail = null) {
    arm(String(reason), delay, detail)
  }

  function tick () {
    if (disposed) return
    const at = now()
    const gap = at - lastTickAt
    lastTickAt = at
    // Use the monotonic clock here: a Windows wall-clock correction must not
    // look like a freeze, while a real stall leaves a measurable gap.
    if (gap >= stallMs) arm('event-loop-stall', settleMs, { gapMs: Math.round(gap) })
  }

  function dispose () {
    disposed = true
    if (pending) {
      clearTimer(pending.timer)
      pending = null
    }
  }

  function snapshot () {
    return {
      pending: pending ? pending.items.map((item) => item.reason) : [],
      recoveries,
      lastRecoveryAt,
      stallMs,
      settleMs,
      cooldownMs
    }
  }

  return { trigger, tick, dispose, snapshot }
}

module.exports = { createRecoveryController }
