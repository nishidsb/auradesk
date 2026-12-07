'use strict'
/* ============================================================
   AuraDesk 设置面板
   ============================================================ */

const api = window.auraSet

const PRESETS = [
  { id: 'sakura', name: '樱雾' },
  { id: 'twilight', name: '暮紫' },
  { id: 'abyss', name: '深海' },
  { id: 'noir', name: '极夜' },
  { id: 'paper', name: '素纸' }
]

let data = null
let view = { type: 'display', key: null }
let musicBusy = false
const tasks = {
  library: { busy: false, kind: '', message: '' },
  music: { busy: false, kind: '', message: '' }
}
let smState = { open: false, items: [], sel: new Set(), q: '', busy: false }
let renameState = { open: false, id: null }
const expandedDetails = new Set()

const $ = (s, root = document) => root.querySelector(s)
const $$ = (s, root = document) => [...root.querySelectorAll(s)]

function updateAppearanceIndicator () {
  const appearance = window.auraTheme && window.auraTheme.current
  const brand = $('.brand')
  if (!appearance || !brand) return
  let indicator = $('#appearanceStatus')
  if (!indicator) {
    indicator = document.createElement('span')
    indicator.id = 'appearanceStatus'
    indicator.className = 'theme-status'
    indicator.setAttribute('role', 'status')
    indicator.setAttribute('aria-live', 'polite')
    const swatch = document.createElement('i')
    swatch.className = 'theme-swatch'
    swatch.setAttribute('aria-hidden', 'true')
    const text = document.createElement('span')
    text.id = 'appearanceText'
    indicator.append(swatch, text)
    brand.append(indicator)
  }
  const mode = appearance.dark ? '深色' : '浅色'
  const contrast = appearance.highContrast ? ' · 高对比' : ''
  const transparency = appearance.reducedTransparency ? ' · 实色' : ''
  $('#appearanceText').textContent = `Windows · ${mode}${contrast}${transparency}`
  indicator.title = `像素外观 · 跟随 Windows ${mode}${contrast}${transparency} · 状态点使用系统强调色`
}

function libraryTaskUi () {
  if (view.type !== 'library') return
  const status = $('#importStatus')
  if (status) status.textContent = tasks.library.message
  for (const id of ['scanStart', 'importSteam', 'importEpic', 'fillCovers']) {
    const button = $('#' + id)
    if (button) button.disabled = tasks.library.busy
  }
}

async function runLibraryTask (kind, label, operation, format) {
  if (tasks.library.busy) return
  tasks.library.busy = true
  tasks.library.kind = kind
  tasks.library.message = label
  libraryTaskUi()
  try {
    const result = await operation()
    tasks.library.message = format(result)
  } catch (err) {
    tasks.library.message = `失败：${err && err.message ? err.message : String(err)}`
  } finally {
    try {
      await refresh()
    } catch (err) {
      tasks.library.message = `刷新失败：${err && err.message ? err.message : String(err)}`
    }
    tasks.library.busy = false
    tasks.library.kind = ''
    if (view.type === 'library') renderMain()
  }
}

function esc (s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function cur () {
  return data.displays.find((d) => d.key === view.key) || data.displays[0]
}

function pageHeader (category, title, description, action = '') {
  return `<header class="page-head">
    <div class="page-heading"><div class="eyebrow">${esc(category)}</div><h1>${esc(title)}</h1><p class="sub">${esc(description)}</p></div>
    ${action}
  </header>`
}

function detailsOpen (key) {
  return expandedDetails.has(key) ? 'open' : ''
}

function bindDetails () {
  $$('details[data-remember]').forEach((details) => {
    details.ontoggle = () => {
      if (details.open) expandedDetails.add(details.dataset.remember)
      else expandedDetails.delete(details.dataset.remember)
    }
  })
}

/* ----------------------------------------------------------- 侧栏 */

function renderSide () {
  const list = $('#displayList')
  list.innerHTML = data.displays.map((d) => {
    const off = d.cfg.ui && d.cfg.ui.enabled === false
    return `
    <button type="button" class="disp-item ${view.type === 'display' && view.key === d.key ? 'active' : ''} ${off ? 'is-off' : ''}" data-key="${esc(d.key)}" aria-current="${view.type === 'display' && view.key === d.key ? 'page' : 'false'}">
      <span class="mono" aria-hidden="true" style="${d.cfg.wallpaper.type === 'image' ? 'background:url(' + esc(d.cfg.wallpaper.url || '') + ') center/cover;border-color:transparent' : ''}"></span>
      <span class="info">
        <span class="n">${esc(d.label)} ${d.primary && !d.label.includes('主屏') ? '<span class="badge-primary">主屏</span>' : ''}${off ? '<span class="badge-off">已隐藏</span>' : ''}</span>
        <span class="r">${d.width}×${d.height} · ${Math.round(d.scaleFactor * 100)}%</span>
      </span>
    </button>`
  }).join('')

  $$('.disp-item', list).forEach((item) => {
    item.addEventListener('click', () => {
      view = { type: 'display', key: item.dataset.key }
      renderSide(); renderMain(); $('#main').scrollTop = 0
    })
  })

  $$('#sideNav button').forEach((b) => {
    const active = view.type === b.dataset.view
    b.classList.toggle('active', active)
    b.setAttribute('aria-current', active ? 'page' : 'false')
    b.onclick = () => { view = { type: b.dataset.view }; renderSide(); renderMain(); $('#main').scrollTop = 0 }
  })
}

/* --------------------------------------------------------- 通用控件 */

function toggleRow (label, desc, checked, key) {
  return `<div class="row toggle-row">
    <div><div class="t">${label}</div>${desc ? `<div class="d">${desc}</div>` : ''}</div>
    <label class="sw"><input type="checkbox" aria-label="${esc(label)}" data-toggle="${key}" ${checked ? 'checked' : ''}><i aria-hidden="true"></i></label>
  </div>`
}

function bindToggles (onDisplay) {
  $$('[data-toggle]').forEach((input) => {
    input.onchange = () => {
      const key = input.dataset.toggle
      const val = input.checked
      if (key.startsWith('__')) return onDisplay(key, val)
      if (!key.includes('.')) return onDisplay(key, val)
      const [group, field] = key.split('.')
      onDisplay(key, val, { [group]: { [field]: val } })
    }
  })
}

/* --------------------------------------------------------- 显示器面板 */

function renderDisplay () {
  const d = cur()
  if (!d) { $('#main').innerHTML = '<div class="empty-tip">没有检测到显示器</div>'; return }
  const cfg = d.cfg
  const wp = cfg.wallpaper
  const ui = cfg.ui
  const g = data.global

  const walls = `
    <div class="wall-chip ${wp.type === 'desktop' || wp.type === 'none' ? 'active' : ''}" data-preset="__desktop">
      <div class="thumb p-desktop"></div><div class="cap">跟随桌面</div>
    </div>` + PRESETS.map((p) => `
    <div class="wall-chip ${wp.type === 'preset' && wp.preset === p.id ? 'active' : ''}" data-preset="${p.id}">
      <div class="thumb p-${p.id}"></div><div class="cap">${p.name}</div>
    </div>`).join('') + `
    <div class="wall-chip custom ${wp.type === 'image' ? 'active' : ''}" data-preset="__custom">
      <div class="thumb" style="${wp.type === 'image' && wp.url ? `background-image:url(${esc(wp.url)})` : ''}">${wp.type === 'image' && wp.url ? '' : '＋'}</div>
      <div class="cap">本地图片</div>
    </div>`

  const isDesktopWall = wp.type === 'desktop' || wp.type === 'none'
  const railN = [3, 4, 5].includes(Number(ui.railRows)) ? Number(ui.railRows) : 4
  const panelOpacity = Number.isFinite(ui.panelOpacity) ? Math.max(0, Math.min(1, ui.panelOpacity)) : .84
  const panelTransparency = Math.round((1 - panelOpacity) * 100)
  const cardOpacity = Number.isFinite(ui.cardOpacity) ? Math.max(0, Math.min(1, ui.cardOpacity)) : 1
  const cardTransparency = Math.round((1 - cardOpacity) * 100)

  const wallpaperKey = 'wallpaper-' + d.key
  const wallpaperName = isDesktopWall ? '跟随桌面' : wp.type === 'image' ? '本地图片' : (PRESETS.find((p) => p.id === wp.preset) || {}).name || '内置渐变'
  $('#main').innerHTML = `
    ${pageHeader('显示器', d.label, `${d.width} × ${d.height} · 系统缩放 ${Math.round(d.scaleFactor * 100)}% · 本屏独立设置`, `<div class="display-enable">${toggleRow('在本屏显示', '桌面层开关', ui.enabled !== false, 'ui.enabled')}</div>`)}

    <section class="settings-section appearance-section">
      <div class="section-head"><h2>外观与布局</h2><p>中性底色与清晰分区。调整会实时呈现在这块屏幕上。</p></div>
      <div class="appearance-sheet">
        <div class="appearance-controls">
          <div class="row">
            <div><label class="t" for="sPanelOpacity">面板透明度</label><div class="d">只调背景，封面与文字保持清晰</div></div>
            <div class="slider-control"><input type="range" id="sPanelOpacity" min="0" max="100" step="1" value="${panelTransparency}"><span class="val" id="vPanelOpacity">${panelTransparency}%</span></div>
          </div>
          <div class="row">
            <div><label class="t" for="sCardOpacity">卡片透明度</label><div class="d">只调游戏与应用卡片封面，名称与操作保持清楚</div></div>
            <div class="slider-control"><input type="range" id="sCardOpacity" min="0" max="100" step="1" value="${cardTransparency}"><span class="val" id="vCardOpacity">${cardTransparency}%</span></div>
          </div>
          <div class="row">
            <div><div class="t">每列封面数量</div><div class="d">桌面共 4 列，左右各 2 列；此处调整每列显示数量</div></div>
            <div class="seg" id="railRows" aria-label="每列封面数量">
              <button data-rows="3" class="${railN === 3 ? 'on' : ''}" aria-pressed="${railN === 3}">3 张</button>
              <button data-rows="4" class="${railN === 4 ? 'on' : ''}" aria-pressed="${railN === 4}">4 张 · 默认</button>
              <button data-rows="5" class="${railN === 5 ? 'on' : ''}" aria-pressed="${railN === 5}">5 张</button>
            </div>
          </div>
          <div class="row">
            <div><label class="t" for="sUi">整体缩放</label><div class="d">封面、文字、工具与面板同步缩放，桌面始终保持 4 列</div></div>
            <div class="slider-control"><input type="range" id="sUi" min="0.75" max="1.4" step="0.01" value="${ui.scale}"><span class="val" id="vUi">${Math.round(ui.scale * 100)}%</span></div>
          </div>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="section-head"><h2>桌面组件</h2><p>留下常用的，其余随时收起。</p></div>
      <div class="component-grid">
        ${toggleRow('快捷工具条', '底部工具与边缘收藏入口', ui.showDock !== false, 'ui.showDock')}
        ${toggleRow('播放器', '当前曲目与播放控制', ui.showPlayer !== false, 'ui.showPlayer')}
        ${toggleRow('时钟', '时间、日期与天气', ui.showClock !== false, 'ui.showClock')}
        ${toggleRow('最近新添加文件', '桌面与下载文件夹，按新增时间排列', ui.showRecentFiles !== false, 'ui.showRecentFiles')}
        ${toggleRow('歌词', '本地 .lrc 或联网匹配', ui.showLyrics !== false, 'ui.showLyrics')}
        ${toggleRow('边缘任务条', '屏幕边缘的运行窗口', ui.edgeBar !== false, 'ui.edgeBar')}
        ${toggleRow('手柄模式', '摇杆选封面，A 启动、B 返回', ui.gamepad !== false, 'ui.gamepad')}
        ${toggleRow('低配模式', '关闭模糊与动效', !!ui.lowFx, 'ui.lowFx')}
      </div>
    </section>

    <details class="settings-details" id="wallpaperDetails" data-remember="${esc(wallpaperKey)}" ${detailsOpen(wallpaperKey)}>
      <summary><span><strong>壁纸与背景</strong><span class="summary-desc">${esc(wallpaperName)} · 压暗与裁切</span></span><span class="details-chevron" aria-hidden="true"></span></summary>
      <div class="details-body">
        <p class="section-description">${isDesktopWall ? '系统壁纸和 Wallpaper Engine 原样透出，只调整边缘压暗。' : '使用内置渐变或本地图片，并按本屏比例调整。'}</p>
        <div class="walls" id="walls">${walls}</div>
        <div class="row">
          <div><label class="t" for="sDim">${isDesktopWall ? '边缘压暗' : '暗化程度'}</label><div class="d">${isDesktopWall ? '四周略暗，中央保留壁纸亮度' : '降低背景亮度，衬托封面与文字'}</div></div>
          <div class="slider-control"><input type="range" id="sDim" min="0" max="0.6" step="0.02" value="${wp.dim}"><span class="val" id="vDim">${Math.round(wp.dim * 100)}%</span></div>
        </div>
        <div class="row" style="display:${isDesktopWall ? 'none' : 'flex'}">
          <label class="t" for="sBlur">模糊</label><div class="slider-control"><input type="range" id="sBlur" min="0" max="24" step="1" value="${wp.blur || 0}"><span class="val" id="vBlur">${wp.blur || 0}px</span></div>
        </div>
        <div class="row" style="display:${isDesktopWall ? 'none' : 'flex'}">
          <label class="t" for="sScale">放大裁切</label><div class="slider-control"><input type="range" id="sScale" min="1" max="1.3" step="0.01" value="${wp.scale || 1.06}"><span class="val" id="vScale">${(wp.scale || 1.06).toFixed(2)}×</span></div>
        </div>
      </div>
    </details>
  `

  bindDisplay(d)
}

function bindDisplay (d) {
  const cfg = d.cfg
  const patch = (p, rerender) => api.patchDisplay(d.key, p).then(() => {
    const wallpaper = { ...cfg.wallpaper, ...(p.wallpaper || {}) }
    const ui = { ...cfg.ui, ...(p.ui || {}) }
    Object.assign(cfg, p, { wallpaper, ui })
    if (rerender) renderMain()
    // 侧栏的「已隐藏」标记要跟着本屏开关一起变
    if (p.ui && 'enabled' in p.ui) renderSide()
  })

  $$('#walls .wall-chip').forEach((chip) => {
    chip.onclick = async () => {
      const id = chip.dataset.preset
      if (id === '__desktop') {
        await patch({ wallpaper: { type: 'desktop', path: '' } }, true)
      } else if (id === '__custom') {
        const r = await api.pickWallpaper(d.key, 'image')
        if (r) { await refresh(); renderMain() }
      } else {
        await patch({ wallpaper: { type: 'preset', preset: id, path: '' } }, true)
      }
    }
  })

  $$('#railRows button').forEach((b) => {
    b.onclick = async () => {
      await patch({ ui: { railRows: Number(b.dataset.rows) } }, true)
    }
  })

  const slider = (id, vid, key, fmtFn, mapValue = (x) => x) => {
    const s = $('#' + id)
    const v = $('#' + vid)
    if (!s) return
    s.oninput = () => {
      v.textContent = fmtFn(Number(s.value))
      const [group, field] = key.split('.')
      const value = mapValue(Number(s.value))
      const payload = group === 'ui' ? { ui: { [field]: value } } : { wallpaper: { [field]: value } }
      clearTimeout(s._t)
      s._t = setTimeout(() => patch(payload), 60)
    }
  }
  slider('sPanelOpacity', 'vPanelOpacity', 'ui.panelOpacity', (x) => x + '%', (x) => 1 - x / 100)
  slider('sCardOpacity', 'vCardOpacity', 'ui.cardOpacity', (x) => x + '%', (x) => 1 - x / 100)
  slider('sDim', 'vDim', 'wallpaper.dim', (x) => Math.round(x * 100) + '%')
  slider('sBlur', 'vBlur', 'wallpaper.blur', (x) => x + 'px')
  slider('sScale', 'vScale', 'wallpaper.scale', (x) => x.toFixed(2) + '×')
  slider('sUi', 'vUi', 'ui.scale', (x) => Math.round(x * 100) + '%')

  bindToggles(async (key, val, payload) => {
    await patch(payload || { [key]: val })
  })
}

/* ----------------------------------------------------------- 资源库 */

function renderLibrary () {
  const lib = data.global.library
  const key = data.global.sgdbKey || ''
  const bySource = { steam: 0, epic: 0, startmenu: 0, other: 0 }
  for (const g of lib) {
    if (g.source === 'steam') bySource.steam++
    else if (g.source === 'epic') bySource.epic++
    else if (g.source === 'startmenu') bySource.startmenu++
    else bySource.other++
  }
  const missing = lib.filter((g) => !g.coverUrl).length

  $('#main').innerHTML = `
    ${pageHeader('内容管理', '资源库', '把已安装的游戏与程序收进桌面，保留熟悉的封面。')}
    <section class="settings-section import-section">
      <div class="section-head compact"><h2>添加到桌面</h2><p>从现有安装中导入，或手动选择程序。</p></div>
      <div class="toolbar import-toolbar">
        <button class="btn primary" id="scanStart" ${tasks.library.busy ? 'disabled' : ''}>从开始菜单导入</button>
        <button class="btn" id="importSteam" ${tasks.library.busy ? 'disabled' : ''}>Steam</button>
        <button class="btn" id="importEpic" ${tasks.library.busy ? 'disabled' : ''}>Epic</button>
        <button class="btn ghost" id="addExe">添加程序…</button>
        <button class="btn ghost" id="scanDir">扫描目录…</button>
      </div>
      <div class="cover-tools">
        <span class="section-description">${missing ? `${missing} 个条目还缺封面` : '所有条目均有封面'}</span>
        <button class="btn sm" id="fillCovers" ${tasks.library.busy ? 'disabled' : ''}>补全封面</button>
      </div>
      <div class="operation-status" id="importStatus" role="status" aria-live="polite">${esc(tasks.library.message)}</div>
      <details class="settings-details subtle-details" data-remember="cover-sources" ${detailsOpen('cover-sources')}>
        <summary><span><strong>封面来源设置</strong><span class="summary-desc">本地缓存与 Steam 优先，SteamGridDB 可选</span></span><span class="details-chevron" aria-hidden="true"></span></summary>
        <div class="details-body">
          <div class="row">
            <div><label class="t" for="sgdbKey">SteamGridDB API Key</label><div class="d">在 steamgriddb.com 的 Preferences → API 中生成，仅保存在本机</div></div>
            <div class="field-control"><input type="text" id="sgdbKey" placeholder="留空也可补全多数封面" value="${esc(key)}"><button class="btn sm" id="saveKey">保存</button></div>
          </div>
        </div>
      </details>
    </section>

    <section class="settings-section collection-section">
      <div class="collection-head"><h2>全部条目 <span>${lib.length}</span></h2><p>开始菜单 ${bySource.startmenu} · Steam ${bySource.steam} · Epic ${bySource.epic}</p></div>
      <div class="lib">
      ${lib.map((g) => {
        const cover = g.coverUrl
          ? `background-image:url(${esc(g.coverUrl)})`
          : ''
        const tag = g.source === 'steam' ? 'Steam' : g.source === 'epic' ? 'Epic' : g.source === 'startmenu' ? '开始菜单' : ''
        return `<div class="lib-row" data-id="${esc(g.id)}">
          <div class="lib-cover" style="${cover}">${g.coverUrl ? '' : esc((g.name || '?').slice(0, 1))}</div>
          <div class="lib-meta">
            <div class="lib-name">${esc(g.name)} ${tag ? `<span class="badge-primary">${tag}</span>` : ''}</div>
            <div class="lib-path">${esc(g.target)}</div>
          </div>
          <div class="lib-acts">
            <button class="btn sm" data-act="rename">改名</button>
            <button class="btn sm" data-act="cover">封面</button>
            <button class="btn sm danger" data-act="del">删除</button>
          </div>
        </div>`
      }).join('') || '<div class="empty-tip">还没有游戏，先从上方导入一批。</div>'}
      </div>
    </section>

    ${smState.open ? startMenuModal() : ''}
    ${renameState.open ? renameModal() : ''}
  `

  const status = (t) => { tasks.library.message = t; const el = $('#importStatus'); if (el) el.textContent = t }

  $('#scanStart').onclick = openStartMenu
  $('#addExe').onclick = async () => {
    try {
      const added = await api.addGames()
      if (added) { await refresh(); if (view.type === 'library') renderMain() }
    } catch (err) { status(`添加失败：${err && err.message ? err.message : String(err)}`) }
  }
  $('#scanDir').onclick = async () => {
    try {
      const added = await api.scanFolder()
      if (added) { await refresh(); if (view.type === 'library') renderMain() }
    } catch (err) { status(`扫描失败：${err && err.message ? err.message : String(err)}`) }
  }
  $('#importSteam').onclick = () => runLibraryTask('steam', '正在扫描 Steam 库…', () => api.importSteam(), (r) => r.ok ? `Steam：扫描 ${r.scanned} 个，新增 ${r.added} 张` : 'Steam 导入失败：' + r.message)
  $('#importEpic').onclick = () => runLibraryTask('epic', '正在扫描 Epic…', () => api.importEpic(), (r) => r.ok ? `Epic：扫描 ${r.scanned} 个，新增 ${r.added} 张（目录缓存 ${r.catalog} 条）` : 'Epic 导入失败：' + r.message)
  const keyInput = $('#sgdbKey')
  if (keyInput) $('#saveKey').onclick = async () => {
    try {
      await api.patchGlobal({ sgdbKey: keyInput.value.trim() })
      await refresh()
      status('Key 已保存')
    } catch (err) { status(`保存失败：${err && err.message ? err.message : String(err)}`) }
  }
  $('#fillCovers').onclick = () => runLibraryTask('covers', '开始补全封面…', () => api.fillCovers(), (r) => r.ok
    ? `封面：${r.filled}/${r.total}${r.noKey ? ` · 还有 ${r.total - r.filled} 张找不到，填 Key 可继续补` : ''}`
    : '失败：' + r.message)

  $$('#main .lib-row').forEach((row) => {
    const id = row.dataset.id
    $$('button', row).forEach((b) => {
      b.onclick = async () => {
        if (b.dataset.act === 'del') {
          await api.removeGame(id); await refresh(); renderMain()
        } else if (b.dataset.act === 'cover') {
          const r = await api.setCover(id)
          if (r) { await refresh(); renderMain() }
        } else {
          openRename(id)
        }
      }
    })
  })

  if (smState.open) bindStartMenu()
  if (renameState.open) bindRename()
}

/* ------------------------------------------------------- 重命名弹窗 */

/* Electron 不支持 window.prompt()（调用即抛异常），改名必须用自建弹窗 */
function openRename (id) {
  renameState = { open: true, id }
  renderMain()
}

function renameModal () {
  const g = data.global.library.find((x) => x.id === renameState.id)
  return `<div class="modal" id="rnModal">
    <div class="modal-card">
      <header><b>重命名</b><span style="flex:1"></span><button class="btn sm" id="rnCancel">取消</button></header>
      <input type="text" id="rnInput" value="${esc(g ? g.name : '')}" placeholder="新的名字…">
      <footer>
        <span class="hint">回车确认 · Esc 取消</span>
        <button class="btn primary" id="rnOk">确定</button>
      </footer>
    </div>
  </div>`
}

function bindRename () {
  const input = $('#rnInput')
  if (input) {
    input.focus()
    input.select()
    input.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); confirmRename() }
      if (e.key === 'Escape') { e.preventDefault(); closeRename() }
    }
  }
  const ok = $('#rnOk')
  if (ok) ok.onclick = confirmRename
  const cancel = $('#rnCancel')
  if (cancel) cancel.onclick = closeRename
}

function closeRename () {
  renameState = { open: false, id: null }
  renderMain()
}

async function confirmRename () {
  const input = $('#rnInput')
  const name = input ? input.value.trim() : ''
  if (!name || !renameState.id) { closeRename(); return }
  await api.renameGame(renameState.id, name)
  renameState = { open: false, id: null }
  await refresh()
  renderMain()
}

/* ------------------------------------------- 开始菜单导入（弹层） */

function smFiltered () {
  const q = smState.q.toLowerCase()
  return smState.items.filter((g) => !q || g.name.toLowerCase().includes(q) || String(g.exe).toLowerCase().includes(q))
}

function smRowsHtml (list) {
  return list.map((g) => `
    <label class="sm-row ${smState.sel.has(g.id) ? 'on' : ''}" data-id="${esc(g.id)}">
      <input type="checkbox" ${smState.sel.has(g.id) ? 'checked' : ''}>
      <span class="sm-nm">${esc(g.name)}</span>
      <span class="sm-exe">${esc(String(g.exe).replace(/^.*\\/, ''))}</span>
    </label>`).join('')
}

/** 只刷新列表 + 计数 + 按钮态，绝不重建搜索框 —— 输入法组合期间替换/重聚焦输入框会把组字内容提交两次（字母翻倍 bug） */
function renderSmResults () {
  const listEl = $('#smList')
  if (listEl) {
    const list = smFiltered()
    listEl.innerHTML = list.length ? smRowsHtml(list) : '<div class="empty-tip" style="margin:16px">没有匹配项</div>'
    listEl.scrollTop = 0
  }
  const hint = $('#smHint')
  if (hint) hint.textContent = `${smState.items.length} 个可启动项 · 已选 ${smState.sel.size}`
  const imp = $('#smImport')
  if (imp) {
    imp.disabled = !smState.sel.size
    imp.textContent = `导入 ${smState.sel.size} 个`
  }
  bindSmRows()
}

function bindSmRows () {
  $$('#smList .sm-row').forEach((row) => {
    row.onclick = (e) => {
      e.preventDefault()
      const id = row.dataset.id
      if (smState.sel.has(id)) smState.sel.delete(id)
      else smState.sel.add(id)
      renderSmResults()
    }
  })
}

function startMenuModal () {
  const rows = smRowsHtml(smFiltered())

  return `<div class="modal" id="smModal">
    <div class="modal-card">
      <header>
        <b>从开始菜单导入</b>
        <span class="hint" id="smHint">${smState.items.length} 个可启动项 · 已选 ${smState.sel.size}</span>
        <span style="flex:1"></span>
        <button class="btn sm" id="smAll">全选</button>
        <button class="btn sm" id="smClose">取消</button>
      </header>
      <input type="text" id="smSearch" placeholder="搜索名字或 exe…" value="${esc(smState.q)}">
      <div class="sm-list" id="smList">${smState.busy ? '<div class="empty-tip" style="margin:16px">正在扫描开始菜单…</div>' : (rows || '<div class="empty-tip" style="margin:16px">没有匹配项</div>')}</div>
      <footer>
        <span class="hint">导入后会自动按名字去 Steam 商店和 Epic 缓存里找封面</span>
        <button class="btn primary" id="smImport" ${smState.sel.size ? '' : 'disabled'}>导入 ${smState.sel.size} 个</button>
      </footer>
    </div>
  </div>`
}

async function openStartMenu () {
  if (tasks.library.busy) return
  tasks.library.busy = true
  tasks.library.kind = 'startmenu-scan'
  tasks.library.message = '正在扫描开始菜单…'
  smState = { open: true, items: [], sel: new Set(), q: '', busy: true }
  if (view.type === 'library') renderMain()
  try {
    const r = await api.scanStartMenu()
    if (!r.ok) {
      smState.open = false
      tasks.library.message = '扫描失败：' + r.message
      return
    }
    smState.items = Array.isArray(r.items) ? r.items : []
    tasks.library.message = smState.open ? `扫描完成：${smState.items.length} 个可启动项，请选择后导入` : '已取消开始菜单导入'
  } catch (err) {
    smState.open = false
    tasks.library.message = `扫描失败：${err && err.message ? err.message : String(err)}`
  } finally {
    smState.busy = false
    tasks.library.busy = false
    tasks.library.kind = ''
    if (view.type === 'library') renderMain()
  }
}

function bindStartMenu () {
  const q = $('#smSearch')
  if (q) {
    q.oninput = () => {
      smState.q = q.value
      renderSmResults()
    }
  }
  bindSmRows()
  const all = $('#smAll')
  if (all) all.onclick = () => {
    const shown = smFiltered()
    const allOn = shown.length && shown.every((g) => smState.sel.has(g.id))
    for (const g of shown) {
      if (allOn) smState.sel.delete(g.id)
      else smState.sel.add(g.id)
    }
    renderSmResults()
  }
  const close = $('#smClose')
  if (close) close.onclick = () => {
    smState.open = false
    tasks.library.message = smState.busy ? '已关闭选择窗口，扫描仍在后台进行…' : '已取消开始菜单导入'
    if (view.type === 'library') renderMain()
  }
  const imp = $('#smImport')
  if (imp) imp.onclick = async () => {
    if (tasks.library.busy) return
    const ids = [...smState.sel]
    tasks.library.busy = true
    tasks.library.kind = 'startmenu-import'
    tasks.library.message = `正在导入 ${ids.length} 个程序…`
    smState.open = false
    if (view.type === 'library') renderMain()
    try {
      const r = await api.importStartMenu(ids)
      tasks.library.message = r.ok ? `已导入 ${r.added} 个，封面在后台慢慢补` : '导入失败：' + r.message
    } catch (err) {
      tasks.library.message = `导入失败：${err && err.message ? err.message : String(err)}`
    } finally {
      try { await refresh() } catch (err) {
        tasks.library.message = `刷新失败：${err && err.message ? err.message : String(err)}`
      }
      tasks.library.busy = false
      tasks.library.kind = ''
      if (view.type === 'library') renderMain()
    }
  }
}

/* ------------------------------------------------------------- 音乐 */

function renderMusic () {
  const g = data.global
  const src = g.musicSource || 'smtc'
  $('#main').innerHTML = `
    ${pageHeader('桌面组件', '音乐', '让当前播放的音乐留在桌面，也可以使用本地曲库。')}

    <section class="settings-section">
      <div class="section-head"><h2>播放来源</h2><p>选择一路音源，多块屏幕同步显示。</p></div>
      <div class="srcpick">
        <button class="src-opt ${src === 'smtc' ? 'on' : ''}" data-src="smtc" aria-pressed="${src === 'smtc'}">
          <span class="source-label">系统媒体会话</span><b>Listen1</b><span>读取当前曲目与进度，播放控制交给 Listen1</span>
        </button>
        <button class="src-opt ${src === 'local' ? 'on' : ''}" data-src="local" aria-pressed="${src === 'local'}">
          <span class="source-label">本机曲库</span><b>本地文件</b><span>扫描音乐目录播放，同名 .lrc 自动显示歌词</span>
        </button>
      </div>
      <div class="session-status row" style="display:${src === 'smtc' ? 'flex' : 'none'}" id="smtcRow">
        <div><div class="t">当前会话</div><div class="d" id="smtcNow">正在连接…</div></div><span class="val" id="smtcState" style="width:auto"></span>
      </div>
    </section>

    ${src === 'local' ? `
    <section class="settings-section">
      <div class="section-head compact"><h2>音乐目录</h2><p>添加文件夹后，曲目会出现在下方。</p></div>
      <div class="toolbar"><button class="btn primary" id="addMusic">添加目录…</button><button class="btn" id="rescan" ${musicBusy ? 'disabled' : ''}>${musicBusy ? '扫描中…' : '重新扫描'}</button><span class="operation-status inline-status" id="musicProgress" role="status">${esc(tasks.music.message || `${g.tracks.length} 首`)}</span></div>
      <div class="folder-list">
        ${g.musicFolders.map((f) => `<div class="row"><div><div class="t folder-path">${esc(f)}</div></div><button class="btn sm danger" data-folder="${esc(f)}">移除</button></div>`).join('') || '<div class="empty-tip">还没有音乐目录</div>'}
      </div>
    </section>
    <section class="settings-section">
      <div class="collection-head"><h2>曲目 <span>${g.tracks.length}</span></h2><p>显示前 40 首</p></div>
      <div class="lib music-tracks">
        ${g.tracks.slice(0, 40).map((t) => `
          <div class="lib-row">
            <div class="lib-cover" style="${t.coverUrl ? `background-image:url(${esc(t.coverUrl)})` : ''}"></div>
            <div class="lib-meta"><div class="lib-name">${esc(t.title)}</div><div class="lib-path">${esc(t.artist || '未知艺术家')} · ${esc(t.album || '')}</div></div>
            <div class="val" style="width:52px">${t.duration ? Math.floor(t.duration / 60) + ':' + String(t.duration % 60).padStart(2, '0') : '--:--'}</div>
          </div>`).join('') || '<div class="empty-tip">还没有扫描到曲目</div>'}
      </div>
    </section>` : `
    <details class="settings-details" data-remember="music-help" ${detailsOpen('music-help')}>
      <summary><span><strong>播放与同步</strong><span class="summary-desc">了解 Listen1 控制和多屏行为</span></span><span class="details-chevron" aria-hidden="true"></span></summary>
      <div class="details-body reading-copy"><p>打开 Listen1 并播放，桌面会自动显示歌曲、封面和进度。上一首、播放、下一首与进度控制都直接交给 Listen1 处理。</p><p>同时打开其他媒体时，优先使用 Listen1 的 Windows 媒体会话；副屏共用同一路数据。</p></div>
    </details>`}
  `

  const setSource = async (next) => {
    if (next === src) return
    await api.patchGlobal({ musicSource: next })
    await refresh()
    renderMain()
  }
  $$('.src-opt').forEach((b) => {
    b.onclick = () => setSource(b.dataset.src)
  })

  const addBtn = $('#addMusic')
  if (addBtn) {
    addBtn.onclick = async () => {
      try {
        const r = await api.addMusic()
        if (!r) {
          tasks.music.message = '已取消添加目录'
          if (view.type === 'music') renderMain()
          return
        }
        tasks.music.message = '目录已添加，开始扫描…'
        await refresh()
        if (view.type === 'music') {
          renderMain()
          const rescan = $('#rescan')
          if (rescan) rescan.click()
        }
      } catch (err) {
        tasks.music.message = `添加目录失败：${err && err.message ? err.message : String(err)}`
        if (view.type === 'music') renderMain()
      }
    }
    const rs = $('#rescan')
    rs.onclick = async () => {
      if (tasks.music.busy) return
      tasks.music.busy = true
      musicBusy = true
      tasks.music.message = '正在扫描音乐…'
      renderMain()
      try {
        const result = await api.scanMusic()
        tasks.music.message = `扫描完成：${result && result.tracks ? result.tracks.length : 0} 首`
      } catch (err) {
        tasks.music.message = `扫描失败：${err && err.message ? err.message : String(err)}`
      } finally {
        try { await refresh() } catch (err) {
          tasks.music.message = `刷新失败：${err && err.message ? err.message : String(err)}`
        }
        tasks.music.busy = false
        musicBusy = false
        if (view.type === 'music') renderMain()
      }
    }
    $$('[data-folder]').forEach((b) => {
      b.onclick = async () => { await api.removeMusicFolder(b.dataset.folder); await refresh(); renderMain() }
    })
  }

  if (src === 'smtc') refreshSmtcStatus()
}

async function refreshSmtcStatus () {
  const st = await api.smtcStatus()
  const now = $('#smtcNow')
  const badge = $('#smtcState')
  if (!now) return
  if (st.error === 'winrt-unavailable') {
    now.textContent = '当前系统不支持 SMTC（需要 Windows 10 1809 以上）'
    if (badge) badge.textContent = ''
    return
  }
  if (!st.active) {
    now.textContent = st.ready ? '没有正在播放的会话，先在 Listen1 里放一首歌' : '正在连接媒体会话…'
    if (badge) badge.textContent = ''
    return
  }
  const app = String(st.appId || '').split('!')[0] || '未知应用'
  now.textContent = `${st.title}${st.artist ? ' · ' + st.artist : ''}`
  if (badge) badge.textContent = `${app} · ${st.playing ? '播放中' : '已暂停'}`
}

/* --------------------------------------------------------- 全局设置 */

function renderGlobal () {
  const g = data.global
  $('#main').innerHTML = `
    ${pageHeader('通用', '全局与快捷键', '这些设置对所有屏幕生效。每屏外观与透明度，在左侧显示器中单独调整。')}
    <section class="settings-section">
      <div class="section-head"><h2>启动与窗口</h2><p>决定 AuraDesk 如何融入日常桌面。</p></div>
      <div class="component-grid">
        ${toggleRow('开机自动启动', '登录后静默启动', g.autoLaunch, 'autoLaunch')}
        ${toggleRow('覆盖层强制置顶', '直播或调试时保持在前', g.alwaysOnTop, 'alwaysOnTop')}
        ${toggleRow('边缘任务条', '全部屏幕的任务条总开关', g.edgeBarOn !== false, 'edgeBarOn')}
        ${toggleRow('任务条放在底部', '关闭时位于屏幕顶部', !!g.edgeBarBottom, 'edgeBarBottom')}
      </div>
    </section>
    <section class="settings-section">
      <div class="section-head"><h2>键盘快捷键</h2><p>无需回到设置页，也能随时唤出桌面。</p></div>
      <div class="shortcut-list paper-region">
        <div class="row"><div><label class="t" for="hkToggle">显示 / 隐藏桌面层</label><div class="d">默认 <span class="kbd">Control+Alt+A</span></div></div><div class="field-control"><input type="text" id="hkToggle" value="${esc(g.hotkeyToggle)}"><button class="btn sm" data-hk="hotkeyToggle" aria-label="保存显示隐藏快捷键">保存</button></div></div>
        <div class="row"><div><label class="t" for="hkSettings">打开设置</label><div class="d">默认 <span class="kbd">Control+Alt+S</span></div></div><div class="field-control"><input type="text" id="hkSettings" value="${esc(g.hotkeySettings)}"><button class="btn sm" data-hk="hotkeySettings" aria-label="保存打开设置快捷键">保存</button></div></div>
      </div>
    </section>
    <details class="settings-details" data-remember="global-help" ${detailsOpen('global-help')}>
      <summary><span><strong>桌面行为说明</strong><span class="summary-desc">鼠标穿透、多屏与退出方式</span></span><span class="details-chevron" aria-hidden="true"></span></summary>
      <div class="details-body reading-copy"><p>桌面层位于桌面图标之上、普通窗口之下。空白处的鼠标操作直接交给桌面，封面、工具条、播放器等组件接收点击。</p><p>换分辨率、插拔显示器或切换缩放比例时，会自动重建窗口。每块屏幕是否显示，在左侧显示器页独立设置。</p><p>退出时可使用左下角「退出 AuraDesk」，也可从托盘菜单退出。</p></div>
    </details>
  `

  bindToggles(async (key, val) => {
    await api.patchGlobal({ [key]: val })
    await refresh()
    renderMain()
  })
  $$('[data-hk]').forEach((b) => {
    b.onclick = async () => {
      const field = b.dataset.hk
      const val = $('#hk' + field.replace('hotkey', '')).value.trim()
      if (!val) return
      await api.patchGlobal({ [field]: val })
      await refresh()
      renderMain()
    }
  })
}

/* ------------------------------------------------------------- 渲染 */

function renderMain () {
  if (!data) return
  $('#main').dataset.page = view.type
  if (view.type === 'display') renderDisplay()
  else if (view.type === 'library') renderLibrary()
  else if (view.type === 'music') renderMusic()
  else renderGlobal()
  bindDetails()
}

async function refresh () {
  const k = view.key
  data = await api.init()
  if (!data.displays.find((d) => d.key === k)) {
    view.key = (data.displays.find((d) => d.primary) || data.displays[0] || {}).key || null
  }
  renderSide()
}

/* ------------------------------------------------------------- 启动 */

async function boot () {
  updateAppearanceIndicator()
  document.addEventListener('aura:appearance', updateAppearanceIndicator)
  await refresh()
  if (!view.key) view.key = (data.displays.find((d) => d.primary) || data.displays[0] || {}).key
  renderSide()
  renderMain()

  $('#minBtn').onclick = () => api.window('min')
  $('#closeBtn').onclick = () => api.window('close')
  $('#openData').onclick = () => api.openUserData()
  $('#quitBtn').onclick = () => api.quit()

  api.onRefresh(() => { refresh().then(renderMain) })
  api.onMusicProgress((p) => {
    if (!tasks.music.busy) return
    tasks.music.message = `扫描 ${p.done}/${p.total}`
    const el = view.type === 'music' ? $('#musicProgress') : null
    if (el) el.textContent = tasks.music.message
  })
  api.onImportProgress((p) => {
    if (!tasks.library.busy) return
    const expected = tasks.library.kind === p.kind || (tasks.library.kind === 'startmenu-import' && p.kind === 'covers')
    if (!expected) return
    if (p.kind === 'steam') tasks.library.message = `Steam 封面 ${p.done}/${p.total} · ${p.name}`
    else if (p.kind === 'epic') tasks.library.message = `Epic 扫描 ${p.done}/${p.total} · ${p.name}`
    else if (p.kind === 'covers') tasks.library.message = `封面 ${p.done}/${p.total} · ${p.name}`
    libraryTaskUi()
  })
  api.onSmtc(() => {
    if (view.type === 'music') refreshSmtcStatus()
  })
}

boot()
