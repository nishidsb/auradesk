'use strict'
/**
 * Steam 卡片没有 exe 字段（只有 steam://rungameid/xxx），必须从 appmanifest 反查
 * 安装目录里有哪些 exe，否则「游戏明明在运行，卡片却没有小窗口」。
 *
 * 这里只做纯文件系统解析（不需要 electron / 注册表），库目录由调用方传入，
 * 便于 tools/check-match.js 用临时目录单测。
 */
const fs = require('node:fs')
const path = require('node:path')

const EXE_SKIP = /(^|[\\/])(unins\d*|uninstall|vcredist|vc_redist|dxsetup|dxwebsetup|redist|crashreport|crashpad|report|setup|install|launcher_?setup)[^\\/]*\.exe$/i
/* 崩溃处理器：Unity 系游戏每个目录都带一份 unitycrashhandler64.exe，
   它常年驻留在后台 → 只要有一个在跑，所有 Unity 游戏卡都被判成「运行中」。
   这类进程不代表游戏本身在跑，一律不进候选。 */
const EXE_SKIP_ANY = /(unitycrashhandler|crashhandler|crashpad|crashreport|werfault|bugreport|breakpad)/i
const DIR_SKIP = /^(_?commonredist|redist|directx|dotnet|support|crash|logs?|steamworks|tools?)$/i
const MAX_EXES = 60
const MAX_DEPTH = 3

/** 递归收集目录下的 exe（小写全路径），跳过卸载/运行库/安装器 */
function collectExes (dir, out = [], depth = 0) {
  if (out.length >= MAX_EXES || depth > MAX_DEPTH) return out
  let ents = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (out.length >= MAX_EXES) break
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (DIR_SKIP.test(e.name)) continue
      collectExes(p, out, depth + 1)
    } else if (/\.exe$/i.test(e.name) && !EXE_SKIP.test(p) && !EXE_SKIP_ANY.test(e.name)) {
      out.push(p.toLowerCase())
    }
  }
  return out
}

/** 从 appmanifest 里取 installdir */
function installDirOf (libs, appId) {
  const id = String(appId || '')
  if (!id) return ''
  for (const lib of libs || []) {
    const acf = path.join(lib, 'steamapps', 'appmanifest_' + id + '.acf')
    if (!fs.existsSync(acf)) continue
    try {
      const text = fs.readFileSync(acf, 'utf8')
      const m = /"installdir"\s+"([^"]*)"/.exec(text)
      if (!m) continue
      return path.join(lib, 'steamapps', 'common', m[1].replace(/\\\\/g, '\\'))
    } catch {}
  }
  return ''
}

/** appid → 安装目录下所有 exe 候选（小写全路径）。没安装就是空表 */
function exesOfApp (libs, appId) {
  const dir = installDirOf(libs, appId)
  return dir ? collectExes(dir) : []
}

module.exports = { collectExes, installDirOf, exesOfApp, EXE_SKIP, EXE_SKIP_ANY }
