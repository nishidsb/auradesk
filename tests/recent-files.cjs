'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const os = require('node:os')
const { createRecentFiles } = require('../src/main/recentFiles')

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until (predicate, label) {
  const deadline = Date.now() + 2500
  while (Date.now() < deadline) {
    if (await predicate()) return
    await pause(15)
  }
  throw new Error('Timed out: ' + label)
}
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

async function run () {
  const fixture = await fsp.mkdtemp(path.join(os.tmpdir(), 'auradesk-recent-test-'))
  const services = []
  const original = { watch: fs.watch, lstat: fsp.lstat, readdir: fsp.readdir, writeFile: fsp.writeFile }
  let assertions = 0, symlinkChecks = 0
  function service (roots, extra = {}) {
    const instance = createRecentFiles({ roots, debounceMs: 20, pollIntervalMs: 10000, ...extra })
    services.push(instance)
    return instance
  }
  async function directory (name) {
    const full = path.join(fixture, name)
    await fsp.mkdir(full, { recursive: true })
    return full
  }
  const location = (full, id = 'desktop') => ({ id, label: id, path: full })
  const names = (snapshot) => snapshot.items.map((item) => item.name)
  function pass (message) { assertions++; console.log('PASS: ' + message) }

  try {
    const desktop = await directory('desktop')
    const downloads = await directory('downloads')
    await fsp.writeFile(path.join(desktop, 'older.PDF'), 'old')
    await fsp.writeFile(path.join(downloads, 'newer.txt'), 'new')
    await fsp.utimes(path.join(desktop, 'older.PDF'), new Date(), new Date('2090-01-01'))
    await fsp.utimes(path.join(downloads, 'newer.txt'), new Date(), new Date('2000-01-01'))
    for (const name of ['.hidden', '~$document.docx', '$temporary', 'partial.crdownload', 'chunk.part', 'work.tmp', 'desktop.ini', 'Thumbs.db']) {
      await fsp.writeFile(path.join(desktop, name), 'ignored')
    }
    const nested = await directory('desktop/nested')
    await fsp.writeFile(path.join(nested, 'nested.txt'), 'ignored')
    const births = new Map([
      [path.join(desktop, 'older.PDF'), 1000],
      [path.join(downloads, 'newer.txt'), 2000]
    ])
    fsp.lstat = async (file, ...args) => {
      const stat = await original.lstat.call(fsp, file, ...args)
      if (births.has(file)) {
        const wrapped = Object.create(stat)
        Object.defineProperty(wrapped, 'birthtimeMs', { value: births.get(file) })
        return wrapped
      }
      return stat
    }
    let opened = [], revealed = [], notices = []
    const shell = {
      openPath: async (file) => { opened.push(file); return '' },
      showItemInFolder: (file) => { revealed.push(file) }
    }
    const recent = service([location(desktop), location(downloads, 'downloads')], {
      shell, onChange: (value) => notices.push(value)
    })
    assert.deepEqual(recent.snapshot().items, [])
    assert.equal(recent.snapshot().enabled, false)
    assert.equal((await recent.refresh()).scanning, false)
    recent.setEnabled(true)
    const initial = await recent.refresh()
    assert.deepEqual(names(initial), ['newer.txt', 'older.PDF'])
    assert.deepEqual(initial.items.map((item) => item.addedAt), [2000, 1000])
    assert.equal(initial.items[1].extension, 'pdf')
    assert.equal(initial.items[0].source, 'downloads')
    assert.equal(initial.scanning, false)
    assert.equal(initial.error, '')
    assert.ok(notices.some((value) => value.scanning))
    assert.ok(initial.items.every((item) => /^rf_[a-f0-9]{32}$/.test(item.id)))
    assert.ok(!JSON.stringify(initial).includes(fixture))
    assert.deepEqual(Object.keys(initial.items[0]).sort(), ['addedAt', 'extension', 'id', 'name', 'size', 'source'])
    initial.items[0].name = 'mutated'
    initial.sources[0].label = 'mutated'
    assert.equal(recent.snapshot().items[0].name, 'newer.txt')
    assert.equal(recent.snapshot().sources[0].label, 'desktop')
    pass('birthtime seed wins over modification time; hidden/temp/nested files omitted; opaque cloned snapshots')

    const older = recent.snapshot().items.find((item) => item.name === 'older.PDF')
    await fsp.appendFile(path.join(desktop, 'older.PDF'), '-edited')
    await recent.refresh()
    assert.equal(recent.snapshot().items.find((item) => item.name === 'older.PDF').addedAt, 1000)
    assert.equal(recent.snapshot().items.find((item) => item.name === 'older.PDF').id, older.id)
    const outside = await directory('outside')
    const staged = path.join(outside, 'moved.txt')
    const movedPath = path.join(downloads, 'moved.txt')
    await fsp.writeFile(staged, 'old document')
    births.set(movedPath, 10)
    const discoveryStart = Date.now()
    await fsp.rename(staged, movedPath)
    await recent.refresh()
    const moved = recent.snapshot().items[0]
    assert.equal(moved.name, 'moved.txt')
    assert.ok(moved.addedAt >= discoveryStart)
    assert.ok(moved.addedAt > 2000)
    pass('edits retain added time and id; an old file moved into downloads uses discovery time')

    assert.deepEqual(await recent.open(moved.id), { ok: true })
    assert.deepEqual(await recent.reveal(moved.id), { ok: true })
    assert.deepEqual(opened, [movedPath])
    assert.deepEqual(revealed, [movedPath])
    assert.equal((await recent.open(movedPath)).code, 'INVALID_ID')
    assert.equal((await recent.open({ id: moved.id })).code, 'INVALID_ID')
    assert.equal(opened.length, 1)
    shell.openPath = async () => 'Raw OS error: ' + movedPath
    const shellFailure = await recent.open(moved.id)
    assert.equal(shellFailure.code, 'OPEN_FAILED')
    assert.ok(!JSON.stringify(shellFailure).includes(fixture))
    shell.showItemInFolder = () => { throw new Error('Private path: ' + movedPath) }
    assert.equal((await recent.reveal(moved.id)).code, 'REVEAL_FAILED')
    shell.openPath = async (file) => { opened.push(file); return '' }
    await fsp.rename(movedPath, path.join(downloads, 'renamed.txt'))
    assert.equal((await recent.open(moved.id)).code, 'FILE_MISSING')
    assert.equal((await recent.reveal(moved.id)).code, 'FILE_MISSING')
    await recent.refresh()
    const renamed = recent.snapshot().items.find((item) => item.name === 'renamed.txt')
    assert.notEqual(renamed.id, moved.id)
    assert.equal((await recent.open(moved.id)).code, 'INVALID_ID')
    await fsp.rename(path.join(downloads, 'renamed.txt'), path.join(outside, 'former.txt'))
    await fsp.writeFile(path.join(downloads, 'renamed.txt'), 'replacement')
    assert.equal((await recent.open(renamed.id)).code, 'FILE_CHANGED')
    await recent.refresh()
    const replacement = recent.snapshot().items.find((item) => item.name === 'renamed.txt')
    assert.notEqual(replacement.id, renamed.id)
    await fsp.unlink(path.join(downloads, 'renamed.txt'))
    assert.equal((await recent.reveal(replacement.id)).code, 'FILE_MISSING')
    pass('open/reveal validate opaque ids, replacement identity, deletion and rename; shell errors hide paths')

    const limited = service([location(desktop), location(downloads, 'downloads')], { limit: 1 })
    limited.setEnabled(true)
    assert.equal((await limited.refresh()).items.length, 1)
    limited.dispose()
    recent.setEnabled(false)
    assert.deepEqual(recent.snapshot().items, [])
    assert.equal((await recent.open(older.id)).code, 'DISABLED')
    recent.setEnabled(true)
    assert.ok((await recent.refresh()).items.length)
    recent.dispose()
    assert.equal((await recent.open(older.id)).code, 'DISPOSED')
    assert.equal(recent.setEnabled(true).enabled, false)
    assert.deepEqual((await recent.refresh()).items, [])
    fsp.lstat = original.lstat
    pass('result limit, disable, re-enable and disposal preserve service lifecycle')

    const persistentRoot = await directory('persistent-root')
    const indexDirectory = await directory('private-index')
    const statePath = path.join(indexDirectory, 'recent-files-index.json')
    const keepPath = path.join(persistentRoot, 'keep.txt')
    const persistMoved = path.join(persistentRoot, 'moved-old.txt')
    await fsp.writeFile(keepPath, 'keep')
    const persistedBirths = new Map([[keepPath, 500], [persistMoved, 10]])
    fsp.lstat = async (file, ...args) => {
      const stat = await original.lstat.call(fsp, file, ...args)
      if (!persistedBirths.has(file)) return stat
      const wrapped = Object.create(stat)
      Object.defineProperty(wrapped, 'birthtimeMs', { value: persistedBirths.get(file) })
      return wrapped
    }
    const persistent = service([location(persistentRoot)], { statePath })
    persistent.setEnabled(true)
    assert.equal((await persistent.refresh()).items[0].addedAt, 500)
    const stagedOld = path.join(outside, 'old-persistent.txt')
    await fsp.writeFile(stagedOld, 'moved old document')
    const persistDiscovery = Date.now()
    await fsp.rename(stagedOld, persistMoved)
    const savedSnapshot = await persistent.refresh()
    const savedMoved = savedSnapshot.items[0]
    assert.equal(savedMoved.name, 'moved-old.txt')
    assert.ok(savedMoved.addedAt >= persistDiscovery)
    const serialized = await fsp.readFile(statePath, 'utf8')
    assert.ok(!serialized.includes(persistentRoot))
    assert.ok(!serialized.includes('moved-old.txt'))
    persistent.setEnabled(false)
    await pause(40)
    assert.equal(await fsp.readFile(statePath, 'utf8'), serialized, 'turning shelf off preserves its saved index')
    persistent.dispose()
    const restored = service([location(persistentRoot)], { statePath })
    restored.setEnabled(true)
    const restoredSnapshot = await restored.refresh()
    assert.deepEqual(names(restoredSnapshot), ['moved-old.txt', 'keep.txt'])
    assert.equal(restoredSnapshot.items[0].addedAt, savedMoved.addedAt)
    assert.notEqual(restoredSnapshot.items[0].id, savedMoved.id, 'client ids stay session local')
    await fsp.appendFile(persistMoved, ' edited')
    assert.equal((await restored.refresh()).items[0].addedAt, savedMoved.addedAt)
    restored.dispose()
    pass('optional index preserves discovery order across instances and disabled shelves; content edits retain time')

    await pause(15)
    const parkedOriginal = path.join(outside, 'original-persistent.txt')
    await fsp.rename(persistMoved, parkedOriginal)
    await fsp.writeFile(persistMoved, 'replacement after restart')
    const replacedStart = Date.now()
    const afterReplace = service([location(persistentRoot)], { statePath })
    afterReplace.setEnabled(true)
    const replacedSnapshot = await afterReplace.refresh()
    assert.ok(replacedSnapshot.items[0].addedAt >= replacedStart)
    assert.ok(replacedSnapshot.items[0].addedAt > savedMoved.addedAt)
    afterReplace.dispose()
    await fsp.unlink(persistMoved)
    const afterDelete = service([location(persistentRoot)], { statePath })
    afterDelete.setEnabled(true)
    assert.deepEqual(names(await afterDelete.refresh()), ['keep.txt'])
    const pruned = JSON.parse(await fsp.readFile(statePath, 'utf8'))
    assert.equal(pruned.roots[0].files.length, 1, 'deleted records leave the persistent index')
    afterDelete.dispose()
    const readdedStart = Date.now()
    await fsp.rename(parkedOriginal, persistMoved)
    const readded = service([location(persistentRoot)], { statePath })
    readded.setEnabled(true)
    assert.ok((await readded.refresh()).items[0].addedAt >= readdedStart)
    assert.ok(readded.snapshot().items[0].addedAt > savedMoved.addedAt)
    readded.dispose()
    pass('offline replacement identity invalidates saved time; deletion prunes state and re-entry gets a new discovery time')

    await fsp.writeFile(statePath, '{ broken JSON')
    const corrupted = service([location(persistentRoot)], { statePath })
    corrupted.setEnabled(true)
    const corruptSnapshot = await corrupted.refresh()
    assert.equal(corruptSnapshot.error, '')
    assert.deepEqual(corruptSnapshot.items.map(item => item.addedAt), [500, 10])
    assert.equal(JSON.parse(await fsp.readFile(statePath, 'utf8')).v, 1)
    corrupted.dispose()
    const invalidVersionPath = path.join(indexDirectory, 'unknown-index.json')
    await fsp.writeFile(invalidVersionPath, JSON.stringify({ v: 999, roots: [] }))
    const unsupported = service([location(persistentRoot)], { statePath: invalidVersionPath })
    unsupported.setEnabled(true)
    assert.deepEqual((await unsupported.refresh()).items.map(item => item.addedAt), [500, 10])
    unsupported.dispose()
    pass('corrupt JSON and unsupported index schema fall back to normal birthtime scanning and repair the cache')

    const failedStatePath = path.join(indexDirectory, 'write-denied.json')
    fsp.writeFile = async (file, ...args) => {
      if (path.basename(String(file)).startsWith('.write-denied.json.')) {
        throw Object.assign(new Error('fixture index write failure'), { code: 'EACCES' })
      }
      return original.writeFile.call(fsp, file, ...args)
    }
    const writeFailed = service([location(persistentRoot)], { statePath: failedStatePath, shell })
    writeFailed.setEnabled(true)
    const unwritten = await writeFailed.refresh()
    assert.equal(unwritten.error, '')
    assert.equal(unwritten.items.length, 2)
    assert.deepEqual(await writeFailed.open(unwritten.items[0].id), { ok: true })
    assert.equal(fs.existsSync(failedStatePath), false)
    writeFailed.dispose()
    fsp.writeFile = original.writeFile
    assert.equal((await fsp.readdir(indexDirectory)).some(name => name.endsWith('.tmp')), false)
    fsp.lstat = original.lstat
    pass('index write failures preserve scans and file actions, clean temporary files, and leave the default service unchanged')

    const watched = await directory('watched')
    await fsp.writeFile(path.join(watched, 'first.txt'), 'one')
    const registrations = []
    fs.watch = (full, _options, callback) => {
      const registration = { full, callback, closed: false }
      registrations.push(registration)
      return { on: () => {}, close: () => { registration.closed = true } }
    }
    let reads = 0
    fsp.readdir = async (...args) => { reads++; return original.readdir.apply(fsp, args) }
    const watcherService = service([location(watched)])
    watcherService.setEnabled(true)
    await watcherService.refresh()
    const readsBefore = reads
    await fsp.writeFile(path.join(watched, 'second.txt'), 'two')
    for (let i = 0; i < 25; i++) registrations[0].callback('rename', 'second.txt')
    await until(() => names(watcherService.snapshot()).includes('second.txt'), 'debounced watch update')
    assert.equal(reads, readsBefore + 1)
    watcherService.setEnabled(false)
    assert.ok(registrations.every((value) => value.closed))
    const afterStop = reads
    registrations[0].callback('rename', 'late.txt')
    await pause(50)
    assert.equal(reads, afterStop)
    watcherService.setEnabled(true)
    await watcherService.refresh()
    watcherService.dispose()
    assert.ok(registrations.every((value) => value.closed))
    fs.watch = original.watch
    fsp.readdir = original.readdir
    pass('watch burst debounces to one scan; disable/dispose close every watcher and ignore late callbacks')

    const nativeRoot = await directory('native-watch')
    const nativeService = service([location(nativeRoot)])
    nativeService.setEnabled(true)
    await nativeService.refresh()
    await fsp.writeFile(path.join(nativeRoot, 'incoming.crdownload'), 'in progress')
    await pause(60)
    assert.deepEqual(nativeService.snapshot().items, [])
    await fsp.rename(path.join(nativeRoot, 'incoming.crdownload'), path.join(nativeRoot, 'complete.txt'))
    await until(() => names(nativeService.snapshot()).includes('complete.txt'), 'native fs.watch completed download')
    nativeService.dispose()
    pass('native fs.watch updates without manual refresh and reveals a completed download after rename')

    const missing = path.join(fixture, 'appears-later')
    fs.watch = () => { throw new Error('fixture watcher unavailable') }
    const polled = service([location(missing)], { pollIntervalMs: 35 })
    polled.setEnabled(true)
    assert.ok((await polled.refresh()).error)
    await fsp.mkdir(missing)
    await fsp.writeFile(path.join(missing, 'fallback.txt'), 'poll')
    await until(() => names(polled.snapshot()).includes('fallback.txt'), 'poll fallback recovers missing root')
    assert.equal(polled.snapshot().error, '')
    await fsp.writeFile(path.join(missing, 'fallback-2.txt'), 'poll')
    await until(() => names(polled.snapshot()).includes('fallback-2.txt'), 'poll fallback sees new file')
    polled.dispose()
    fs.watch = original.watch
    pass('periodic fallback recovers missing roots and updates files when fs.watch is unavailable')

    const heldRoot = await directory('held')
    await fsp.writeFile(path.join(heldRoot, 'held.txt'), 'held')
    const entered = deferred(), release = deferred()
    let held = true, concurrent = 0, maximumConcurrent = 0
    fsp.readdir = async (...args) => {
      concurrent++
      maximumConcurrent = Math.max(maximumConcurrent, concurrent)
      try {
        if (held) { held = false; entered.resolve(); await release.promise }
        return await original.readdir.apply(fsp, args)
      } finally { concurrent-- }
    }
    const heldService = service([location(heldRoot)])
    heldService.setEnabled(true)
    await entered.promise
    const firstRefresh = heldService.refresh(), secondRefresh = heldService.refresh()
    assert.equal(firstRefresh, secondRefresh)
    heldService.setEnabled(false)
    release.resolve()
    await firstRefresh
    assert.deepEqual(heldService.snapshot().items, [])
    heldService.setEnabled(true)
    await heldService.refresh()
    assert.deepEqual(names(heldService.snapshot()), ['held.txt'])
    assert.equal(maximumConcurrent, 1)
    heldService.dispose()
    fsp.readdir = original.readdir
    pass('concurrent refreshes coalesce; an in-flight disabled scan cannot republish stale entries')

    const rapidEntered = deferred(), rapidRelease = deferred()
    let rapidHeld = true
    fsp.readdir = async (...args) => {
      if (rapidHeld) { rapidHeld = false; rapidEntered.resolve(); await rapidRelease.promise }
      return original.readdir.apply(fsp, args)
    }
    const rapid = service([location(heldRoot)])
    rapid.setEnabled(true)
    await rapidEntered.promise
    const pendingRapid = rapid.refresh()
    rapid.setEnabled(false)
    await fsp.writeFile(path.join(heldRoot, 'after-toggle.txt'), 'fresh')
    rapid.setEnabled(true)
    rapidRelease.resolve()
    const rapidSnapshot = await pendingRapid
    assert.equal(rapidSnapshot.enabled, true)
    assert.ok(names(rapidSnapshot).includes('after-toggle.txt'))
    assert.equal(rapidSnapshot.scanning, false)
    rapid.dispose()
    fsp.readdir = original.readdir
    pass('rapid disable/re-enable during a pending scan drains into a fresh enabled snapshot')

    const target = await directory('link-target')
    await fsp.writeFile(path.join(target, 'outside.txt'), 'private')
    const linkHost = await directory('link-host')
    try {
      await fsp.symlink(target, path.join(linkHost, 'nested-link'), process.platform === 'win32' ? 'junction' : 'dir')
      const linkedRoot = service([location(path.join(linkHost, 'nested-link'))])
      linkedRoot.setEnabled(true)
      const linkedSnapshot = await linkedRoot.refresh()
      assert.deepEqual(linkedSnapshot.items, [])
      assert.ok(linkedSnapshot.error)
      linkedRoot.dispose()
      const hostService = service([location(linkHost)])
      hostService.setEnabled(true)
      assert.deepEqual((await hostService.refresh()).items, [])
      hostService.dispose()
      symlinkChecks++
      pass('directory symlink/junction roots and nested escape directories stay outside the index')
    } catch (cause) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(cause.code)) throw cause
      console.log('SKIP: OS disallows creating directory links in this test environment')
    }

    const replaceRoot = await directory('root-replaced')
    await fsp.writeFile(path.join(replaceRoot, 'inside.txt'), 'inside')
    let escapes = 0
    const guarded = service([location(replaceRoot)], { shell: { openPath: async () => { escapes++; return '' } } })
    guarded.setEnabled(true)
    const beforeReplace = await guarded.refresh()
    await fsp.rename(replaceRoot, path.join(fixture, 'original-root'))
    try {
      await fsp.symlink(target, replaceRoot, process.platform === 'win32' ? 'junction' : 'dir')
      assert.equal((await guarded.open(beforeReplace.items[0].id)).code, 'ROOT_UNAVAILABLE')
      assert.deepEqual((await guarded.refresh()).items, [])
      assert.equal(escapes, 0)
      symlinkChecks++
      pass('root changed into an external symlink is rejected before any shell call')
    } catch (cause) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(cause.code)) throw cause
      console.log('SKIP: OS disallows replacing a root with a directory link')
    }
    guarded.dispose()

    try {
      const fileHost = await directory('file-link-host')
      await fsp.symlink(path.join(target, 'outside.txt'), path.join(fileHost, 'file-link.txt'), 'file')
      const linkedFile = service([location(fileHost)])
      linkedFile.setEnabled(true)
      assert.deepEqual((await linkedFile.refresh()).items, [])
      linkedFile.dispose()
      symlinkChecks++
      pass('file symlinks to outside roots are omitted')
    } catch (cause) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(cause.code)) throw cause
      console.log('SKIP: OS disallows creating file symlinks in this test environment')
    }
    console.log(`PASS: ${assertions} recent-file service scenarios; ${symlinkChecks} filesystem link checks`)
  } finally {
    for (const instance of services) instance.dispose()
    fs.watch = original.watch
    fsp.lstat = original.lstat
    fsp.readdir = original.readdir
    fsp.writeFile = original.writeFile
    const resolved = await fsp.realpath(fixture)
    assert.equal(path.dirname(resolved).toLowerCase(), (await fsp.realpath(os.tmpdir())).toLowerCase())
    assert.ok(path.basename(resolved).startsWith('auradesk-recent-test-'))
    await fsp.rm(resolved, { recursive: true, force: true })
  }
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
