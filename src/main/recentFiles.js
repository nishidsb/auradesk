'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const fsp = fs.promises

const MESSAGES = {
  DISABLED: 'Recent files are disabled.',
  DISPOSED: 'Recent files service has stopped.',
  INVALID_ID: 'File entry expired. Refresh the list.',
  FILE_MISSING: 'File was deleted or renamed. Refresh the list.',
  FILE_CHANGED: 'File was replaced. Refresh the list.',
  ROOT_UNAVAILABLE: 'File location is unavailable.',
  ROOT_CHANGED: 'File location changed. Restart the application.',
  SHELL_UNAVAILABLE: 'File action is unavailable.',
  OPEN_FAILED: 'File could not be opened.',
  REVEAL_FAILED: 'File could not be located.'
}

const bounded = (value, fallback, min, max) => Number.isFinite(Number(value))
  ? Math.min(max, Math.max(min, Math.trunc(Number(value)))) : fallback
const identity = (stat) => `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
const ignored = (name) => /^[.~$]/.test(name) || /~$/.test(name) ||
  /\.(?:crdownload|part|partial|tmp|temp|download|swp|swo)$/i.test(name) ||
  /^(?:desktop\.ini|thumbs\.db|ehthumbs\.db)$/i.test(name)
const failure = (code) => ({ ok: false, code, error: MESSAGES[code], message: MESSAGES[code] })
const rootError = (code) => Object.assign(new Error(MESSAGES[code]), { recentCode: code })

function createRecentFiles (options = {}) {
  if (!Array.isArray(options.roots)) throw new TypeError('Recent file roots must be an array.')
  const ids = new Set()
  const roots = options.roots.slice(0, 8).map((value) => {
    if (!value || !/^[a-z0-9_-]{1,40}$/i.test(value.id) || ids.has(value.id) ||
      typeof value.path !== 'string' || !path.isAbsolute(value.path)) {
      throw new TypeError('Invalid recent file location.')
    }
    ids.add(value.id)
    return {
      id: value.id, label: String(value.label || value.id).slice(0, 80),
      path: path.resolve(value.path), canonical: null, identity: null,
      initialized: false, records: new Map(), watcher: null
    }
  })
  const shell = options.shell || {}
  const limit = bounded(options.limit, 12, 1, 100)
  const debounceMs = bounded(options.debounceMs, 160, 10, 2000)
  const pollIntervalMs = bounded(options.pollIntervalMs, 30000, 20, 3600000)
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {}
  const statePath = typeof options.statePath === 'string' && path.isAbsolute(options.statePath)
    ? path.resolve(options.statePath) : null
  const stateRoots = new Map()
  const stateKey = (value) => crypto.createHash('sha256').update(value).digest('hex')
  const rootKey = (value) => stateKey(process.platform === 'win32' ? value.toLowerCase() : value)
  let stateLoaded = false, lastWrittenState = ''
  let enabled = false, disposed = false, epoch = 0, dirty = false
  let inFlight = null, debounce = null, poll = null, error = ''
  let items = [], recordsById = new Map()

  function snapshot () {
    return {
      enabled, items: enabled ? items.map((item) => ({ ...item })) : [],
      sources: roots.map(({ id, label }) => ({ id, label })),
      scanning: enabled && !!inFlight, error: enabled ? error : ''
    }
  }

  function publish () {
    if (disposed) return
    try {
      const result = onChange(snapshot())
      if (result && typeof result.catch === 'function') result.catch(() => {})
    } catch {}
  }

  const active = (version) => enabled && !disposed && version === epoch

  async function loadState () {
    if (stateLoaded) return
    stateLoaded = true
    if (!statePath) return
    try {
      const stat = await fsp.lstat(statePath)
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) return
      const data = JSON.parse(await fsp.readFile(statePath, 'utf8'))
      if (data.v !== 1 || !Array.isArray(data.roots) || data.roots.length > 8) return
      const validKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
      for (const root of data.roots) {
        if (!root || !validKey(root.key) || !validKey(root.canonical) ||
          typeof root.identity !== 'string' || root.identity.length > 200 ||
          !Array.isArray(root.files) || root.files.length > 10000) continue
        const files = new Map()
        for (const item of root.files) {
          if (!item || !validKey(item.key) || typeof item.identity !== 'string' || item.identity.length > 200 ||
            !Number.isFinite(item.addedAt) || item.addedAt <= 0 || item.addedAt > Date.now() + 1000) continue
          files.set(item.key, { key: item.key, identity: item.identity, addedAt: item.addedAt })
        }
        stateRoots.set(root.key, { key: root.key, canonical: root.canonical, identity: root.identity, files })
      }
    } catch {
      // A missing or damaged index never prevents a normal directory scan.
    }
  }

  function rememberRoot (root) {
    if (!statePath) return
    const key = rootKey(root.path)
    stateRoots.set(key, {
      key, canonical: rootKey(root.canonical), identity: root.identity,
      files: new Map([...root.records.values()].sort((a, b) => b.addedAt - a.addedAt).slice(0, 10000).map((item) => {
        const fileKey = stateKey(item.name)
        return [fileKey, { key: fileKey, identity: item.identity, addedAt: item.addedAt }]
      }))
    })
  }

  async function saveState () {
    if (!statePath) return
    let temporary = null
    try {
      const remembered = roots.map((root) => stateRoots.get(rootKey(root.path))).filter(Boolean)
      const data = JSON.stringify({ v: 1, roots: remembered.map((root) => ({
        key: root.key, canonical: root.canonical, identity: root.identity,
        files: [...root.files.values()].sort((a, b) => a.key.localeCompare(b.key))
      })).sort((a, b) => a.key.localeCompare(b.key)) })
      if (data === lastWrittenState || Buffer.byteLength(data) > 4 * 1024 * 1024) return
      await fsp.mkdir(path.dirname(statePath), { recursive: true })
      temporary = path.join(path.dirname(statePath), '.' + path.basename(statePath) + '.' + crypto.randomBytes(8).toString('hex') + '.tmp')
      await fsp.writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
      await fsp.rename(temporary, statePath)
      temporary = null
      lastWrittenState = data
    } catch {
      // Browsing and file actions remain available when the index is read-only.
    } finally {
      if (temporary) {
        try { await fsp.unlink(temporary) } catch {}
      }
    }
  }

  async function checkRoot (root) {
    const stat = await fsp.lstat(root.path)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw rootError('ROOT_UNAVAILABLE')
    const canonical = await fsp.realpath(root.path)
    if (root.canonical && (!samePath(root.canonical, canonical) || root.identity !== identity(stat))) {
      throw rootError('ROOT_CHANGED')
    }
    return { canonical, identity: identity(stat) }
  }

  async function scanRoot (root, version) {
    const location = await checkRoot(root)
    const entries = await fsp.readdir(location.canonical, { withFileTypes: true })
    const found = new Map()
    const rememberedRoot = stateRoots.get(rootKey(root.path))
    const savedRoot = rememberedRoot && rememberedRoot.canonical === rootKey(location.canonical) &&
      rememberedRoot.identity === location.identity ? rememberedRoot : null
    let cursor = 0
    // Bound concurrent stat calls; never walk subdirectories or follow links.
    const worker = async () => {
      while (active(version) && cursor < entries.length) {
        const entry = entries[cursor++]
        if (!entry.isFile() || entry.isSymbolicLink() || ignored(entry.name)) continue
        const full = path.join(location.canonical, entry.name)
        if (statePath && samePath(full, statePath)) continue
        try {
          const stat = await fsp.lstat(full)
          if (!stat.isFile() || stat.isSymbolicLink()) continue
          const canonical = await fsp.realpath(full)
          if (!samePath(path.dirname(canonical), location.canonical)) continue
          const signature = identity(stat)
          const previous = root.records.get(entry.name)
          const existing = previous && previous.identity === signature
          const saved = savedRoot?.files.get(stateKey(entry.name))
          const savedTime = saved && saved.identity === signature ? saved.addedAt : null
          const now = Date.now()
          // Only an unseen location seeds from birthtime; known locations use discovery time.
          const birthtime = Number.isFinite(stat.birthtimeMs) && stat.birthtimeMs > 0
            ? Math.min(stat.birthtimeMs, now) : now
          const addedAt = existing ? previous.addedAt : savedTime ??
            (root.initialized || savedRoot ? now : birthtime)
          found.set(entry.name, {
            id: existing ? previous.id : 'rf_' + crypto.randomBytes(16).toString('hex'),
            name: entry.name, extension: path.extname(entry.name).slice(1).toLowerCase(),
            source: root.id, addedAt,
            size: stat.size, full, canonical, identity: signature, root
          })
        } catch (cause) {
          if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(cause.code)) throw cause
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, entries.length) }, worker))
    if (!active(version)) return null
    const after = await checkRoot(root)
    if (!samePath(after.canonical, location.canonical) || after.identity !== location.identity) {
      throw rootError('ROOT_CHANGED')
    }
    return { ...location, records: found }
  }

  function closeWatcher (root) {
    const watcher = root.watcher
    root.watcher = null
    if (watcher) {
      try { watcher.close() } catch {}
    }
  }

  function schedule () {
    if (!enabled || disposed) return
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = null
      refresh()
    }, debounceMs)
    debounce.unref?.()
  }

  function watchRoot (root) {
    if (!enabled || disposed || root.watcher || !root.canonical) return
    try {
      const watcher = fs.watch(root.canonical, { persistent: false }, schedule)
      root.watcher = watcher
      watcher.on('error', () => {
        if (root.watcher === watcher) closeWatcher(root)
        schedule()
      })
    } catch {
      // Polling also retries unavailable folders and failed watchers.
    }
  }

  function rebuild () {
    const records = roots.flatMap((root) => [...root.records.values()])
    records.sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
    const visible = records.slice(0, limit)
    recordsById = new Map(visible.map((item) => [item.id, item]))
    items = visible.map(({ id, name, extension, source, addedAt, size }) =>
      ({ id, name, extension, source, addedAt, size }))
  }

  function refresh () {
    if (!enabled || disposed) return Promise.resolve(snapshot())
    dirty = true
    if (inFlight) return inFlight
    inFlight = Promise.resolve().then(async () => {
      await loadState()
      while (enabled && !disposed && dirty) {
        dirty = false
        const version = epoch
        let unavailable = false
        for (const root of roots) {
          if (!active(version)) break
          try {
            const result = await scanRoot(root, version)
            if (!active(version) || !result) continue
            root.canonical = result.canonical
            root.identity = result.identity
            root.records = result.records
            root.initialized = true
            rememberRoot(root)
            watchRoot(root)
          } catch (cause) {
            if (!active(version)) continue
            unavailable = true
            root.records.clear()
            if (['ENOENT', 'ENOTDIR'].includes(cause.code) || cause.recentCode) stateRoots.delete(rootKey(root.path))
            closeWatcher(root)
          }
        }
        if (active(version)) {
          error = unavailable ? 'Some file locations are unavailable.' : ''
          rebuild()
          await saveState()
        }
      }
    }).catch(() => {
      if (enabled && !disposed) error = 'Recent files could not be refreshed.'
    }).then(() => {
      inFlight = null
      publish()
      return snapshot()
    })
    publish()
    return inFlight
  }

  function stopResources () {
    if (debounce) clearTimeout(debounce)
    if (poll) clearInterval(poll)
    debounce = null
    poll = null
    roots.forEach(closeWatcher)
  }

  function setEnabled (value) {
    if (disposed) return snapshot()
    const next = !!value
    if (enabled === next) return snapshot()
    enabled = next
    epoch++
    stopResources()
    if (enabled) {
      error = ''
      poll = setInterval(() => { if (!inFlight) refresh() }, pollIntervalMs)
      poll.unref?.()
      refresh()
    } else {
      dirty = false
      publish()
    }
    return snapshot()
  }

  async function act (id, action) {
    if (disposed) return failure('DISPOSED')
    if (!enabled) return failure('DISABLED')
    if (typeof id !== 'string' || !/^rf_[a-f0-9]{32}$/.test(id)) return failure('INVALID_ID')
    const record = recordsById.get(id)
    if (!record) return failure('INVALID_ID')
    const version = epoch
    try {
      const location = await checkRoot(record.root)
      if (!samePath(location.canonical, path.dirname(record.canonical))) return failure('ROOT_CHANGED')
      const stat = await fsp.lstat(record.full)
      if (!stat.isFile() || stat.isSymbolicLink()) return failure('FILE_CHANGED')
      const canonical = await fsp.realpath(record.full)
      if (!samePath(path.dirname(canonical), location.canonical) ||
        !samePath(canonical, record.canonical) || identity(stat) !== record.identity) return failure('FILE_CHANGED')
      if (!active(version)) return failure(disposed ? 'DISPOSED' : 'DISABLED')
      if (action === 'open') {
        if (typeof shell.openPath !== 'function') return failure('SHELL_UNAVAILABLE')
        const result = await shell.openPath(record.full)
        return result ? failure('OPEN_FAILED') : { ok: true }
      }
      if (typeof shell.showItemInFolder !== 'function') return failure('SHELL_UNAVAILABLE')
      await shell.showItemInFolder(record.full)
      return { ok: true }
    } catch (cause) {
      schedule()
      if (cause.recentCode) return failure(cause.recentCode)
      if (['ENOENT', 'ENOTDIR'].includes(cause.code)) return failure('FILE_MISSING')
      if (['EACCES', 'EPERM', 'ELOOP'].includes(cause.code)) return failure('ROOT_UNAVAILABLE')
      return failure(action === 'open' ? 'OPEN_FAILED' : 'REVEAL_FAILED')
    }
  }

  function dispose () {
    if (disposed) return
    setEnabled(false)
    disposed = true
    epoch++
    dirty = false
    stopResources()
    roots.forEach((root) => root.records.clear())
    recordsById.clear()
    items = []
  }

  return { snapshot, refresh, setEnabled, open: (id) => act(id, 'open'), reveal: (id) => act(id, 'reveal'), dispose }
}

module.exports = { createRecentFiles }
