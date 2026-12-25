'use strict'

const assert = require('node:assert/strict')
const { createRecoveryController } = require('../src/main/renderRecovery.js')

function createClock () {
  let time = 0
  let nextId = 1
  const timers = new Map()
  return {
    now: () => time,
    setTimer (fn, ms) {
      const id = nextId++
      timers.set(id, { id, fn, at: time + Math.max(0, ms) })
      return id
    },
    clearTimer (id) { timers.delete(id) },
    advance (ms) {
      const target = time + ms
      while (true) {
        const due = [...timers.values()].filter((timer) => timer.at <= target)
          .sort((a, b) => a.at - b.at || a.id - b.id)
        if (!due.length) break
        const timer = due[0]
        timers.delete(timer.id)
        time = timer.at
        timer.fn()
      }
      time = target
    },
    jump (ms) { time += ms },
    pending: () => timers.size
  }
}

function fixture (overrides = {}) {
  const clock = createClock()
  const calls = []
  const logs = []
  const controller = createRecoveryController({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    log: (line) => logs.push(line),
    recover: (info) => calls.push({ at: clock.now(), info }),
    ...overrides
  })
  return { clock, calls, logs, controller }
}

{
  const { clock, calls, controller } = fixture()
  for (let i = 0; i < 100; i++) {
    clock.advance(1000)
    controller.tick()
  }
  assert.equal(calls.length, 0, 'healthy ticks must not rebuild')
  assert.deepEqual(controller.snapshot().pending, [])
  controller.dispose()
}

{
  const { clock, calls, controller } = fixture()
  clock.advance(1000)
  controller.tick()
  clock.jump(12000)
  controller.tick()
  assert.deepEqual(controller.snapshot().pending, ['event-loop-stall'])
  clock.advance(799)
  assert.equal(calls.length, 0, 'rebuild waits for the compositor to settle')
  clock.advance(1)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].info.reasons, ['event-loop-stall'])
  assert.equal(calls[0].info.details[0].gapMs, 12000)
  assert.equal(calls[0].at, 13800)
  controller.dispose()
}

{
  const { clock, calls, controller } = fixture()
  controller.trigger('system-resume', 1000)
  clock.advance(300)
  controller.trigger('gpu-process-gone:crashed', 700)
  controller.trigger('dwm-restart', 500)
  assert.equal(calls.length, 0)
  clock.advance(500)
  assert.equal(calls.length, 1, 'earlier DWM signal moves the shared timer forward')
  assert.deepEqual(calls[0].info.reasons, ['system-resume', 'gpu-process-gone:crashed', 'dwm-restart'])
  controller.dispose()
}

{
  const { clock, calls, controller } = fixture()
  controller.trigger('first', 800)
  clock.advance(800)
  assert.equal(calls.length, 1)
  controller.trigger('second', 800)
  clock.advance(1000)
  assert.equal(calls.length, 1, 'cooldown delays a second rebuild')
  controller.trigger('third', 500)
  clock.advance(3999)
  assert.equal(calls.length, 1)
  clock.advance(1)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].info.reasons, ['second', 'third'])
  assert.equal(calls[1].at, 5800)
  controller.dispose()
}

{
  const { clock, calls, logs, controller } = fixture({
    settleMs: 100,
    cooldownMs: 200,
    recover: (info) => {
      calls.push(info)
      throw new Error('fixture recovery failure')
    }
  })
  controller.trigger('boom')
  clock.advance(100)
  assert.equal(calls.length, 1)
  assert.match(logs.join('\n'), /fixture recovery failure/)
  controller.trigger('retry')
  clock.advance(200)
  assert.equal(calls.length, 2)
  controller.dispose()
}

{
  const { clock, calls, controller } = fixture()
  controller.trigger('pending')
  controller.dispose()
  clock.advance(10000)
  assert.equal(calls.length, 0, 'dispose cancels a pending recovery')
  assert.equal(clock.pending(), 0)
  controller.tick()
  controller.trigger('ignored')
  clock.advance(10000)
  assert.equal(calls.length, 0)
  assert.equal(clock.pending(), 0)
}

console.log('PASS: render recovery debounce, stall detection, coalescing, cooldown, failure isolation, disposal')
