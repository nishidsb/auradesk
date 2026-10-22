'use strict'
/**
 * 卡片 ↔ 运行中窗口的匹配（纯函数，不碰磁盘、不依赖 electron）
 *
 * 拆出来的原因：这块逻辑曾经只在真机上才能观察，Steam 卡片（只有 steam:// 协议、
 * 没有 exe）永远匹配不到正在跑的游戏 →「明明在运行，悬停却没有小窗口」。
 * 现在可以用 tools/check-match.js 拿真实库数据直接跑断言。
 *
 * 三级匹配，逐级兜底，且一个窗口只归一张卡：
 *   1) exe 精确路径 / 同名 exe / 进程名
 *   2) 窗口标题（Steam/Epic 卡片没有 exe，只能靠它；浏览器标题不参与，避免误判）
 *   3) 只有进程没有窗口（托盘驻留 / 后台）→ 仍算运行中，标记 tray
 */

/** 名字归一化：去空格/标点/大小写差异，中文保留 */
function normName (s) {
  return String(s || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fff]+/g, '')
}

/** 浏览器不参与标题匹配：在浏览器里搜过游戏名，标题就带游戏名，会误判成游戏在跑 */
const BROWSER_PN = /^(msedge|chrome|firefox|brave|opera|vivaldi|360se|360chrome|qqbrowser|sogouexplorer|iexplore|thorium)$/

/** 这些系统窗口不属于任何卡片，日志里不报「没匹配」 */
const SYS_PN = /^(explorer|program manager|textinputhost|searchhost|searchapp|shellexperiencehost|startmenuexperiencehost|applicationframehost|systemsettings|lockapp|dwm|csrss|winlogon|runtimebroker|auradesk)$/

const pathBase = (p) => String(p || '').replace(/^.*[\\/]/, '').toLowerCase()

/** exe 命中打分：精确路径 > 同名文件 > 进程名，前台 > 后台 > 最小化
 *  管理员权限运行的程序 Get-Process 拿不到 Path（pp 为 null），必须用 pn 兜底 */
function matchScore (w, cands) {
  const ppl = w.pp ? String(w.pp).toLowerCase() : ''
  const pn = String(w.pn || '').toLowerCase()
  let best = 0
  for (const c of cands) {
    const cc = String(c || '').toLowerCase()
    let s = 0
    if (ppl && cc === ppl) s = 4
    else if (ppl && pathBase(cc) === pathBase(ppl)) s = 2
    else if (pn && pathBase(cc).replace(/\.exe$/i, '') === pn) s = 2
    if (s > best) best = s
  }
  if (!best) return 0
  if (w.fg) best += 2
  if (!w.min) best += 1
  return best
}

/** 标题匹配：游戏窗口标题基本就是名字（「崩坏：星穹铁道」「Hades」）。
 *  宁缺勿滥，只认「等于 / 以卡名开头 / 以卡名结尾」，避免把别的窗口抢过来 */
function titleScore (w, name) {
  if (!w || BROWSER_PN.test(String(w.pn || '').toLowerCase())) return 0
  const n = normName(name)
  if (n.length < 3) return 0
  const t = normName(w.t)
  if (!t) return 0
  if (t === n) return 9
  if (t.startsWith(n) && t.length - n.length <= 30) return 7
  if (t.endsWith(n) && t.length - n.length <= 30) return 6
  const pn = normName(w.pn)
  if (pn.length >= 4 && n.startsWith(pn)) return 4
  return 0
}

/**
 * @param {Array<{id:string,name:string,cands:string[]}>} list 卡片（cands = exe 候选，小写全路径）
 * @param {Array<{h:number,t?:string,pn?:string,pp?:string,min?:boolean,fg?:boolean}>} windows
 * @param {string[]} procs 运行中的进程名（小写、无 .exe）
 * @returns {{map:Object, orphans:Array}} map: cardId -> {h,min,fg} | {h:null,tray:true}
 */
function matchApps (list, windows, procs) {
  const map = {}
  const claimed = new Set()
  const wins = Array.isArray(windows) ? windows : []
  const procList = Array.isArray(procs) ? procs : []
  const procSet = new Set(procList.map(normName))

  // 1) exe 匹配（分数高的先认领窗口，避免两张同名卡抢同一个窗口）
  const picks = []
  for (const e of list) {
    if (!e.cands || !e.cands.length) continue
    let bw = null
    let bs = 0
    for (const w of wins) {
      const n = Math.trunc(Number(w.h))
      if (claimed.has(n)) continue
      const s = matchScore(w, e.cands)
      if (s > bs) { bs = s; bw = w }
    }
    if (bw) picks.push({ e, w: bw, s: bs })
  }
  picks.sort((a, b) => b.s - a.s)
  for (const p of picks) {
    const n = Math.trunc(Number(p.w.h))
    if (claimed.has(n)) continue
    claimed.add(n)
    map[p.e.id] = { h: p.w.h, min: !!p.w.min, fg: !!p.w.fg }
  }

  // 2) 标题兜底：Steam/Epic 卡片没有 exe（或游戏换了启动器），靠窗口标题认
  for (const e of list) {
    if (map[e.id]) continue
    let bw = null
    let bs = 0
    for (const w of wins) {
      if (claimed.has(Math.trunc(Number(w.h)))) continue
      const s = titleScore(w, e.name)
      if (s > bs) { bs = s; bw = w }
    }
    if (bw) {
      claimed.add(Math.trunc(Number(bw.h)))
      map[e.id] = { h: bw.h, min: !!bw.min, fg: !!bw.fg }
    }
  }

  // 3) 没有窗口但进程在跑：托盘驻留 / 无窗口程序也算运行中
  for (const e of list) {
    if (map[e.id]) continue
    const names = (e.cands || []).map((c) => pathBase(c).replace(/\.exe$/i, ''))
    if (names.some((n) => n && procList.includes(n))) { map[e.id] = { h: null, tray: true }; continue }
    const nName = normName(e.name)
    if (nName.length >= 4 && procSet.has(nName)) map[e.id] = { h: null, tray: true }
  }

  // 有窗口却没人认领 = 匹配盲区，日志里点名，省得下次靠猜
  const orphans = wins
    .filter((w) => !claimed.has(Math.trunc(Number(w.h))) && w.pn && !SYS_PN.test(String(w.pn).toLowerCase()))
    .slice(0, 8)
    .map((w) => (w.pn || '?') + ' | ' + String(w.t || '').slice(0, 40))

  return { map, orphans }
}

module.exports = { normName, matchScore, titleScore, matchApps, BROWSER_PN, SYS_PN }
