#!/usr/bin/env node
/* 全局名冲突检查：preload 通过 contextBridge 注入的命名空间是不可配置属性，
   renderer 顶层再声明同名 function/const 会直接 SyntaxError「Identifier 'x' has
   already been declared」——整个页面一行都不执行（v0.3.1 首包白屏就是这个原因），
   而 node --check 和 jsdom 冒烟都发现不了。这里静态扫一遍堵住这类回归。 */

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
let fail = 0

function check (ok, msg, extra) {
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${ok || extra == null ? '' : ' → ' + extra}`)
  if (!ok) fail++
}

/** 从 preload 里取出 exposeInMainWorld 的命名空间与键名 */
function bridge (file) {
  const src = fs.readFileSync(file, 'utf8')
  const m = src.match(/exposeInMainWorld\(\s*'([^']+)'\s*,\s*\{([\s\S]*?)\n\}\s*\)/)
  if (!m) return { ns: null, keys: [] }
  const keys = [...m[2].matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*[:(]/gm)].map((x) => x[1])
  return { ns: m[1], keys }
}

/** renderer 顶层（不缩进）的声明名 */
function topDecls (file) {
  const src = fs.readFileSync(file, 'utf8')
  return [...src.matchAll(/^(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)].map((x) => x[1])
}

const PAGES = [
  ['overlay', 'src/preload/overlay.js', 'src/renderer/overlay/app.js'],
  ['settings', 'src/preload/settings.js', 'src/renderer/settings/app.js'],
  ['companion', 'src/preload/companion.js', 'src/renderer/companion/app.js']
]

console.log('--- 渲染层全局名 vs contextBridge ---')
for (const [name, pl, js] of PAGES) {
  if (!fs.existsSync(path.join(ROOT, js))) { console.log(`  - ${name}: 跳过（无 ${js}）`); continue }
  const b = bridge(path.join(ROOT, pl))
  const decls = topDecls(path.join(ROOT, js))
  const dup = decls.filter((d) => d === b.ns)
  check(dup.length === 0, `${name}: 顶层没有把桥接命名空间「${b.ns}」再声明一次`, dup.join(','))
  const keyClash = decls.filter((d) => b.keys.includes(d))
  // 键名撞车本身不致命（它们是属性名），只有命名空间同名才炸；
  // 但同名顶层声明容易被误以为是别名，这里只提示不判失败
  if (keyClash.length) console.log(`    · 提示：${name} 顶层与桥接键同名（属性名，不致命）：${keyClash.join(', ')}`)
}

console.log('\n--- 本地图片地址协议 ---')
{
  // CSP 里 img-src 只放行 'self' aura: data: blob: https:，没有 file:
  // 截图曾经返回 file://，于是「运行中却没有小窗口画面」——这里钉死
  const launcher = fs.readFileSync(path.join(ROOT, 'src', 'main', 'launcher.js'), 'utf8')
  check(launcher.includes('aura://local/') && !launcher.includes('pathToFileURL(msg.path)'),
    '窗口截图走 aura:// 协议（file:// 会被 CSP 拦掉）')
  const html = fs.readFileSync(path.join(ROOT, 'src/renderer/overlay/index.html'), 'utf8')
  check(/img-src[^;]*aura:/.test(html) && !/img-src[^;]*file:/.test(html),
    'overlay 的 CSP 确实没有放行 file:')
}

console.log(fail ? `\n${fail} 项失败` : '\n全局名检查通过')
process.exit(fail ? 1 : 0)
