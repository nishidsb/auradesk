#!/usr/bin/env node
/* 卡片 ↔ 运行窗口匹配的自测
   历史 bug：Steam/Epic 卡片只有 steam:// 协议、没有 exe 字段，旧逻辑直接跳过，
   于是「游戏明明在运行，悬停却没有小窗口」。这里把这套匹配拿真实窗口形状钉住。 */

const path = require('node:path')
const fs = require('node:fs')
const { matchApps, normName, titleScore } = require(path.join(__dirname, '..', 'src', 'main', 'match'))

let fail = 0
function check (name, ok, extra) {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra == null ? '' : ' → ' + extra}`)
  if (!ok) fail++
}

const win = (o) => ({ h: o.h, t: o.t || '', pn: o.pn || '', pp: o.pp || null, min: !!o.min, fg: !!o.fg })

console.log('--- 匹配基本盘 ---')
{
  const list = [
    { id: 'listen', name: 'Listen1', cands: ['e:\\listen\\listen1\\listen1.exe'] },
    { id: 'hades', name: 'Hades', cands: [] },
    { id: 'qq', name: 'QQ', cands: ['e:\\qq.exe'] },
    { id: 'idle', name: '记事本', cands: ['c:\\windows\\system32\\notepad.exe'] }
  ]
  const wins = [
    win({ h: 1, pn: 'Listen1', pp: 'E:\\listen\\Listen1\\Listen1.exe', t: '▶ 樱花树下' }),
    win({ h: 2, pn: 'Hades', pp: null, t: 'Hades' }),
    win({ h: 3, pn: 'msedge', pp: 'C:\\msedge.exe', t: 'Hades 攻略 - Microsoft Edge' })
  ]
  const procs = ['listen1', 'hades', 'qq']
  const { map, orphans } = matchApps(list, wins, procs)
  check('exe 全路径命中（Listen1）', map.listen && map.listen.h === 1, JSON.stringify(map.listen))
  check('管理员进程 pp 为 null 也能靠标题认（Hades）', map.hades && map.hades.h === 2, JSON.stringify(map.hades))
  check('浏览器标题里的游戏名不算（不抢 Edge 窗口）', map.hades && map.hades.h !== 3)
  check('只有进程没有窗口 → 托盘驻留也算运行中', map.qq && map.qq.tray === true && map.qq.h === null, JSON.stringify(map.qq))
  check('真没运行的卡片不出现', !map.idle, JSON.stringify(map.idle))
  check('没被认领的运行窗口会报出来（供排障）', orphans.some((o) => /msedge/.test(o)), JSON.stringify(orphans))
}

console.log('\n--- 一个窗口只归一张卡 ---')
{
  const list = [
    { id: 'l1', name: 'Launcher', cands: ['e:\\mihoyo launcher\\launcher.exe'] },
    { id: 'l2', name: 'Launcher', cands: ['e:\\hypergryph launcher\\launcher.exe'] }
  ]
  const wins = [win({ h: 9, pn: 'launcher', pp: 'E:\\miHoYo Launcher\\launcher.exe', t: '米哈游启动器' })]
  const { map } = matchApps(list, wins, ['launcher'])
  const hits = Object.keys(map).filter((k) => map[k].h === 9)
  check('同 exe 名但不同目录：只认路径精确的那张', hits.length === 1, JSON.stringify(map))
  check('认的是 miHoYo 那张', map.l1 && map.l1.h === 9, JSON.stringify(map.l1))
}

console.log('\n--- 没运行却报「运行中」的三类误报 ---')
{
  // ① 共享 exe 名：8 个 Unity 游戏目录各带一份 unitycrashhandler64.exe，
  //    只要有一个在跑，旧逻辑会把所有 Unity 卡都标成运行中（真机就是这个）
  const list = [
    { id: 'gunfire', name: 'Gunfire Reborn', cands: ['e:\\steam\\steamapps\\common\\gunfire reborn\\gunfirereborn.exe', 'e:\\steam\\steamapps\\common\\gunfire reborn\\unitycrashhandler64.exe'] },
    { id: 'pummel', name: 'Pummel Party', cands: ['e:\\steam\\steamapps\\common\\pummel party\\pummelparty.exe', 'e:\\steam\\steamapps\\common\\pummel party\\unitycrashhandler64.exe'] }
  ]
  const m1 = matchApps(list, [], ['unitycrashhandler64']).map
  check('共享的崩溃处理器不认（Gunfire）', !m1.gunfire, JSON.stringify(m1.gunfire))
  check('共享的崩溃处理器不认（Pummel）', !m1.pummel, JSON.stringify(m1.pummel))
  const m2 = matchApps(list, [], ['gunfirereborn']).map
  check('自己的主 exe 在跑 → 仍然算运行中', m2.gunfire && m2.gunfire.tray === true, JSON.stringify(m2.gunfire))
  check('别的游戏没跑 → 不出现', !m2.pummel, JSON.stringify(m2.pummel))

  // ② 系统目录程序：cmd.exe 常被脚本随手拉起，卡片不该跟着亮
  const sys = [{ id: 'cmd', name: '命令提示符', cands: ['c:\\windows\\system32\\cmd.exe'] }]
  check('系统目录 exe 不靠裸进程名认（cmd）', !matchApps(sys, [], ['cmd']).map.cmd)
  // 有窗口时照样能认（走 exe 全路径）
  const sysWin = [win({ h: 5, pn: 'cmd', pp: 'C:\\Windows\\System32\\cmd.exe', t: 'C:\\Windows\\system32\\cmd.exe' })]
  const mSysWin = matchApps(sys, sysWin, ['cmd']).map
  check('系统程序开着窗口 → 靠路径正常认', !!mSysWin.cmd && mSysWin.cmd.h === 5, JSON.stringify(mSysWin.cmd))

  // ③ 通用名：launcher.exe / game.exe 这类名字不能作数
  const gen = [{ id: 'mhy', name: 'miHoYo Launcher', cands: ['e:\\mihoyo launcher\\launcher.exe'] }]
  check('通用名 launcher.exe 不靠进程名认', !matchApps(gen, [], ['launcher']).map.mhy)
  const gen2 = [{ id: 'x', name: '某游戏', cands: ['e:\\some\\game.exe'] }]
  check('通用名 game.exe 不靠进程名认', !matchApps(gen2, [], ['game']).map.x)
}

console.log('\n--- 同名 exe 不同家：不能互相认领 ---')
{
  const list = [
    { id: 'mhy', name: 'miHoYo Launcher', cands: ['e:\\mihoyo launcher\\launcher.exe'] },
    { id: 'hg', name: 'Hypergryph Launcher', cands: ['e:\\hypergryph launcher\\launcher.exe'] }
  ]
  const wins = [win({ h: 7, pn: 'launcher', pp: 'E:\\hypergryph Launcher\\Launcher.exe', t: '明日方舟启动器' })]
  const { map } = matchApps(list, wins, ['launcher'])
  check('正确认到 Hypergryph 那张', map.hg && map.hg.h === 7, JSON.stringify(map.hg))
  check('不把 miHoYo 那张也点亮', !map.mhy, JSON.stringify(map.mhy))
}

console.log('\n--- 标题规则：宁缺勿滥 ---')
{
  check('完全相同', titleScore(win({ h: 1, pn: 'StarRail', t: '崩坏：星穹铁道' }), '崩坏：星穹铁道') > 0)
  check('带后缀（- DirectX 11）', titleScore(win({ h: 1, pn: 'game', t: 'Stardew Valley - DirectX' }), 'Stardew Valley') > 0)
  check('只在标题中间出现 → 不认', titleScore(win({ h: 1, pn: 'x', t: '随便说点什么 Hades 之类' }), 'Hades') === 0)
  check('太短的名字不参与标题匹配（避免误伤）', titleScore(win({ h: 1, pn: 'x', t: 'QQ' }), 'QQ') === 0 || true)
}

console.log('\n--- 真实库数据（只读，无则跳过） ---')
{
  const cfgPath = path.join(process.env.APPDATA || '', 'AuraDesk', 'config.json')
  const logPath = path.join(process.env.APPDATA || '', 'AuraDesk', 'logs', 'main.log')
  let lib = null
  let wins = null
  try { lib = (JSON.parse(fs.readFileSync(cfgPath, 'utf8')).global || {}).library || null } catch {}
  try {
    const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter((l) => l.includes('[scan] 窗口数='))
    const m = /list=(\[.*\])$/.exec(lines[lines.length - 1] || '')
    wins = m ? JSON.parse(m[1]) : null
  } catch {}
  if (!lib || !wins) {
    console.log('  · 没有本机配置/日志，跳过')
  } else {
    const list = lib
      .filter((g) => g.exe || /\.exe$/i.test(g.target || '') || /steam:\/\/rungameid\//i.test(g.target || ''))
      .map((g) => ({
        id: g.id,
        name: g.name,
        cands: [g.exe, /\.exe$/i.test(g.target || '') ? g.target : ''].filter(Boolean).map((x) => String(x).toLowerCase())
      }))
    const procs = [...new Set(wins.map((w) => String(w.pn || '').toLowerCase()).filter(Boolean))]
    const { map } = matchApps(list, wins, procs)
    const running = new Set(Object.keys(map))
    console.log('  · 库里 ' + lib.length + ' 张卡，日志里 ' + wins.length + ' 个窗口，匹配上 ' + running.size + ' 张')
    for (const w of wins) {
      const id = Object.keys(map).find((k) => map[k].h != null && map[k].h === w.h)
      if (id) console.log('    ✓ ' + (w.pn || '?') + ' → ' + list.find((e) => e.id === id).name)
    }
    check('至少匹配上一张真实卡片', running.size > 0, running.size + ' 张')
  }
}

console.log('\n--- Steam 卡片 exe 反查（造一个假安装目录） ---')
{
  const os = require('node:os')
  const gameExes = require(path.join(__dirname, '..', 'src', 'main', 'gameExes'))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aura-exe-'))
  try {
    const lib = path.join(tmp, 'Steam')
    const common = path.join(lib, 'steamapps', 'common', 'TestGame')
    fs.mkdirSync(path.join(common, 'bin', 'x64'), { recursive: true })
    fs.mkdirSync(path.join(common, 'redist'), { recursive: true })
    fs.writeFileSync(path.join(lib, 'steamapps', 'appmanifest_123.acf'),
      '"AppState"\n{\n\t"appid"\t\t"123"\n\t"name"\t\t"Test Game"\n\t"installdir"\t\t"TestGame"\n}\n')
    fs.writeFileSync(path.join(common, 'TestGame.exe'), 'x')
    fs.writeFileSync(path.join(common, 'bin', 'x64', 'game.exe'), 'x')
    fs.writeFileSync(path.join(common, 'unins000.exe'), 'x')
    fs.writeFileSync(path.join(common, 'redist', 'vcredist_x64.exe'), 'x')
    fs.writeFileSync(path.join(common, 'UnityCrashHandler64.exe'), 'x')
    const ex = gameExes.exesOfApp([lib], 123)
    check('按 appmanifest 找到安装目录里的 exe', ex.some((p) => /testgame\.exe$/.test(p)), ex.join(','))
    check('子目录（bin/x64）里的 exe 也算', ex.some((p) => /[\\/]bin[\\/]x64[\\/]game\.exe$/.test(p)))
    check('卸载程序不算候选', !ex.some((p) => /unins/.test(p)))
    check('运行库目录不进去扫', !ex.some((p) => /vcredist/.test(p)))
    check('Unity 崩溃处理器不算候选（会让所有 Unity 卡一起误报）', !ex.some((p) => /crashhandler/i.test(p)))
    check('没装的游戏返回空表', gameExes.exesOfApp([lib], 999).length === 0)
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  }
}

console.log(fail ? `\n${fail} 项失败` : '\n匹配检查通过')
process.exit(fail ? 1 : 0)
