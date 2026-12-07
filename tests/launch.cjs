'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const source = fs.readFileSync(path.join(__dirname, '../src/main/main.js'), 'utf8')
const start = source.indexOf('const pendingLaunches = new Map()')
const end = source.indexOf('/* ----------------------------------------------------------------', start)
const launchSource = source.slice(start, end)

async function run () {
  let saved = 0
  let opens = 0
  let open = async () => ''
  const game = { id: 'fixture', name: 'Fixture', kind: 'exe', target: 'fixture.exe' }
  const context = vm.createContext({
    store: { get: () => ({ global: { library: [game] } }), save: () => saved++ },
    fs: { existsSync: (target) => target === 'fixture.exe' },
    shell: { openPath: (...args) => { opens++; return open(...args) }, openExternal: (...args) => open(...args) },
    log: () => {}, Date
  })
  vm.runInContext(launchSource, context)
  const launch = vm.runInContext('launchGame', context)

  open = async () => 'Windows fixture failure'
  assert.equal((await launch(game.id)).ok, false)
  assert.equal(saved, 0)
  assert.equal(game.playedAt, undefined)

  let resolve
  open = () => new Promise((done) => { resolve = done })
  const before = opens
  const first = launch(game.id)
  const second = launch(game.id)
  assert.equal(first, second)
  assert.equal(opens, before + 1)
  resolve('')
  assert.equal((await first).ok, true)
  assert.equal(saved, 1)
  assert.equal(typeof game.playedAt, 'number')

  open = async () => { throw new Error('fixture rejection') }
  assert.equal((await launch(game.id)).message, 'fixture rejection')
  assert.equal(saved, 1)
  open = async () => ''
  assert.equal((await launch(game.id)).ok, true)
  assert.equal(saved, 2)

  game.kind = 'url'
  assert.equal((await launch(game.id)).ok, true)
  game.kind = 'lnk'
  game.target = 'missing.lnk'
  game.exe = 'fixture.exe'
  assert.equal((await launch(game.id)).ok, true)
  game.exe = 'missing.exe'
  assert.equal((await launch(game.id)).ok, false)
  assert.equal((await launch('missing')).ok, false)
  console.log('PASS: Windows error results, rejected launches, retry, duplicate coalescing, shortcut fallback, missing entries')
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
