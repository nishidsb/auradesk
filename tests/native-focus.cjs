'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8')
const start = source.indexOf("ipcMain.handle('overlay:library-open'")
const end = source.indexOf('\n/*', start)
const registered = new Map()
const events = []
let destroyed = false
const win = { isDestroyed: () => destroyed, setFocusable: (value) => events.push(['focusable', value]), focus: () => events.push(['focus']) }
vm.runInNewContext(source.slice(start, end), { ipcMain: { handle: (name, callback) => registered.set(name, callback) }, overlayWins: new Map([['fixture', win]]), winKey: new Map([[42, 'fixture']]) })
const handler = registered.get('overlay:library-open')
assert.equal(handler({ sender: { id: 42 } }, true), true)
assert.deepEqual(events, [['focusable', true], ['focus']])
assert.equal(handler({ sender: { id: 42 } }, false), true)
assert.deepEqual(events.at(-1), ['focusable', false])
assert.equal(handler({ sender: { id: 99 } }, true), false)
destroyed = true
assert.equal(handler({ sender: { id: 42 } }, true), false)
assert.equal(events.length, 3)
console.log('PASS: native library focus enable/restore, correct sender routing, destroyed-window handling')
