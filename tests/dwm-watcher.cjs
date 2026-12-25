'use strict'

const assert = require('node:assert/strict')
const { createDwmWatcher, parseDwmPid } = require('../src/main/dwmWatcher.js')

assert.equal(parseDwmPid('"dwm.exe","18500","Console","1","152,000 K"\r\n'), '18500')
assert.equal(parseDwmPid('\uFEFF"dwm.exe","42","Console","1","1 K"\r\n'), '42')
assert.equal(parseDwmPid('INFO: No tasks are running which match the specified criteria.'), '')
assert.equal(parseDwmPid(''), '')

const calls = []
const changes = []
const logs = []
const exec = (file, args, options, callback) => calls.push({ file, args, options, callback })
const watcher = createDwmWatcher({
  exec,
  tasklistPath: 'fixture-tasklist.exe',
  timeoutMs: 1234,
  onChange: (change) => changes.push(change),
  log: (line) => logs.push(line)
})

watcher.start()
assert.equal(calls.length, 1)
assert.equal(calls[0].file, 'fixture-tasklist.exe')
assert.deepEqual(calls[0].args, ['/FI', 'IMAGENAME eq dwm.exe', '/FO', 'CSV', '/NH'])
assert.equal(calls[0].options.windowsHide, true)
assert.equal(calls[0].options.timeout, 1234)

watcher.poll()
assert.equal(calls.length, 1, 'no overlapping polls while tasklist is in flight')
calls[0].callback(null, '"dwm.exe","100","Console","1","1 K"')
assert.equal(watcher.snapshot().lastPid, '100')
assert.equal(watcher.snapshot().checks, 1)
assert.equal(changes.length, 0)

watcher.poll()
calls[1].callback(new Error('fixture timeout'), '')
assert.equal(watcher.snapshot().errors, 1)
assert.equal(watcher.snapshot().lastPid, '100', 'failed probe keeps the previous baseline')

watcher.poll()
calls[2].callback(null, 'INFO: No tasks are running which match the specified criteria.')
assert.equal(watcher.snapshot().lastPid, '100', 'an empty probe is ignored')

watcher.poll()
calls[3].callback(null, '"dwm.exe","205","Console","1","1 K"')
assert.deepEqual(changes, [{ previous: '100', current: '205' }])
assert.equal(watcher.snapshot().lastPid, '205')
assert.match(logs.join('\n'), /100 -> 205/)

watcher.poll()
calls[4].callback(null, '"dwm.exe","205","Console","1","1 K"')
assert.equal(changes.length, 1, 'same PID does not report a restart')

watcher.poll()
watcher.stop()
const checksBeforeLateCallback = watcher.snapshot().checks
calls[5].callback(null, '"dwm.exe","999","Console","1","1 K"')
assert.equal(watcher.snapshot().checks, checksBeforeLateCallback, 'late callback after stop is ignored')
assert.equal(changes.length, 1)
assert.equal(watcher.snapshot().disposed, true)

let throwingPoll = 0
const throwing = createDwmWatcher({
  exec: (file, args, options, callback) => callback(null, '"dwm.exe","' + (++throwingPoll === 1 ? '10' : '11') + '","Console","1","1 K"'),
  log: (line) => logs.push(line),
  onChange: () => { throw new Error('fixture handler failure') }
})
throwing.poll()
throwing.poll()
assert.match(logs.join('\n'), /fixture handler failure/)
throwing.stop()

console.log('PASS: DWM CSV parsing, low-frequency polling, restart detection, error isolation, disposal')
