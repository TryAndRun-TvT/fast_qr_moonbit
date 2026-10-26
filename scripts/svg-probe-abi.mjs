#!/usr/bin/env node
// svg-probe 双后端 ABI 判据：把「wasm-gc / wasm(WASI) 各要宿主做什么」打成可执行断言。
// 退出码 0 = 全部通过（ISSUE #102 §15.9）。
//
// 【判据分四段】
//   A 接口面：两后端都只导出 `qr_svg`；wasm-gc 另有 `_`/`wasm:js-string` 导入，WASI 额外导出 `memory`；
//   B 同值：同内容 → 两后端产出**逐字节相同**的 SVG（同源码 ⇒ 同语义，不许后端改变产物）；
//   C 契约：容量溢出两后端同为**空串**（下游 `if (!svg) throw` 零改动的前提）；
//   D 负向：`_` 给错值**不崩但产物不同**（§15.8.2 的正确性契约）；WASI 缺 memory 描述符即失败。
//
// 【用法】
//   export PATH="$HOME/.moon/bin:$PATH"
//   moon build cmd/svg-probe --target wasm-gc --release && moon build cmd/svg-probe --target wasm --release
//   node scripts/svg-probe-abi.mjs _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm \
//                                  _build/wasm/release/build/cmd/svg-probe/svg-probe.wasm
import fs from 'node:fs';
import { loadWasmGc, loadWasmWasi } from './svg-probe-loader.mjs';

const [GC_FILE, WASI_FILE] = process.argv.slice(2);
if (!GC_FILE || !WASI_FILE) {
  console.error('用法: node scripts/svg-probe-abi.mjs <wasm-gc 产物> <wasm(WASI) 产物>');
  process.exit(2);
}
let fails = 0;
const ok = (cond, label, detail) => {
  if (!cond) fails++;
  console.log(`${cond ? '✅' : '❌'} ${label}${detail ? `\n     ${detail}` : ''}`);
};
const face = (f) => {
  const m = new WebAssembly.Module(fs.readFileSync(f));
  const im = {};
  for (const i of WebAssembly.Module.imports(m)) (im[i.module] ||= []).push(i.name);
  return { ex: WebAssembly.Module.exports(m), im };
};

const CASES = [
  'https://example.com/',
  'otpauth://totp/demo?secret=JBSWY3DPEHPK3PXP&issuer=chat_hub&algorithm=SHA1&digits=6&period=30',
  'otpauth://totp/zjh?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=chat_hub',
];

// ---- A 段：接口面 ----
console.log('=== A 段：接口面（导出 / 导入）===');
const gc = face(GC_FILE), wasi = face(WASI_FILE);
const names = (f) => f.ex.map((e) => e.name).sort();
ok(JSON.stringify(names(gc)) === '["qr_svg"]', `wasm-gc 导出面 = ${JSON.stringify(names(gc))}`, '主推形态：无 memory（GC 堆对宿主不可见）');
ok(JSON.stringify(names(wasi)) === '["memory","qr_svg"]', `wasm(WASI) 导出面 = ${JSON.stringify(names(wasi))}`, '必须导出 memory，否则宿主无法读写字符串');
ok(!gc.im.memory && Object.keys(gc.im).every((m) => m === '_' || m.startsWith('wasm:')),
  `wasm-gc 导入模块 = ${JSON.stringify(Object.keys(gc.im))}`, '仅 `_` 字符串常量 + 引擎 builtins');
ok(Object.keys(wasi.im).length === 0, `wasm(WASI) 导入模块 = ${JSON.stringify(Object.keys(wasi.im))}（空）`, '无 `_`、无 wasm:js-string——搬运全在内存里');
{
  // A3：`_` 是「宿主必须逐条自映射」的导入面 —— 数量可随优化档/编译器版本变，
  //     但必须存在，且必须包含已知的内容常量（否则 stringref 方案已漂移）。
  const ns = gc.im._ || [];
  ok(ns.length >= 30, `wasm-gc 的 \`_\` 导入 ${ns.length} 条（宿主逐条自映射；数量随 -Oz/工具链变，不可硬编码）`,
    'raw 36 条 / -Oz 35 条（wasm-opt 折叠掉 "0123456789…" 一条）');
  ok(ns.includes('#000000') && ns.includes('#ffffff'),
    '`_` 里含内容常量 `#000000` / `#ffffff`（**名字即内容**，§15.8.2 的正确性契约）',
    '缺任一条 ⇒ 宿主映射不可能正确，产物无声出错');
}

// ---- B 段：两后端同值 ----
console.log('\n=== B 段：同内容 → 两后端逐字节相同 ===');
const g = await loadWasmGc(fs.readFileSync(GC_FILE));
const w = await loadWasmWasi(fs.readFileSync(WASI_FILE));
for (const c of CASES) {
  const a = g.qr_svg(c), b = w.qr_svg(c);
  ok(a === b && a.startsWith('<svg'), `${c.slice(0, 46).padEnd(48)} ${a.length} B`, a === b ? '' : `wasm-gc ${a.length} B vs wasi ${b.length} B`);
}

// ---- C 段：溢出契约 ----
console.log('\n=== C 段：容量溢出 → 两后端同为空串 ===');
{
  const over = 'a'.repeat(3000);
  const a = g.qr_svg(over), b = w.qr_svg(over);
  ok(a === '' && b === '', `溢出输入 → wasm-gc=${JSON.stringify(a)} / wasm(WASI)=${JSON.stringify(b)}`, '下游 `if (!svg) throw` 分支零改动的前提');
}

// ---- D 段：负向（不修就发现不了的坑）----
console.log('\n=== D 段：负向断言 ===');
{
  // D1：`_` 给错值 → 不崩，但产物不同（正确性契约，不是样板）
  const raw = new WebAssembly.Module(fs.readFileSync(GC_FILE));
  const bad = { _: {} };
  for (const i of WebAssembly.Module.imports(raw)) if (i.module === '_') bad._[i.name] = i.name;
  const hasColor = '#000000' in bad._;
  if (hasColor) {
    bad._['#000000'] = '#000';
    const mod = await WebAssembly.compile(fs.readFileSync(GC_FILE), { builtins: ['js-string'] });
    let svg = null, err = null;
    try { svg = (await WebAssembly.instantiate(mod, bad)).exports.qr_svg(CASES[0]); } catch (e) { err = e; }
    ok(err === null && svg !== g.qr_svg(CASES[0]),
      '`_` 的 `#000000` 值改成 `#000` → **不崩**、但产物不同',
      err ? `意外抛错 ${err.message}` : `含 #000000=${svg.includes('#000000')}（给错值无声产错码，§15.8.2）`);
  } else {
    ok(false, '`_` 里应有 `#000000` 常量', '导入面变化 ⇒ ABI 漂移，需复核 §15.9.3');
  }
}
{
  // D2：wasm(WASI) 的契约「没有 memory 描述符就走不通」——断开内存即失败，
  //     证明它不是「多一个可选参数」，而是搬运本身的前提。
  const ex = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(WASI_FILE)), {}).exports;
  ok(typeof ex.memory === 'object' && ex.memory instanceof WebAssembly.Memory,
    'wasm(WASI) 导出 `memory`（宿主读写字符串的唯一通道）',
    `buffer = ${ex.memory.buffer.byteLength} B`);
  // 负向：不建头、直接拿 0 当指针 → 必炸（说明「直传 JS 字符串」在这条路上不存在）
  let err = null;
  try { ex.qr_svg(0); } catch (e) { err = e; }
  ok(err !== null, 'host 不按 ABI 建头、直接传 0 → 抛 `memory access out of bounds`（不是返回字符串）',
    err ? `${err.constructor.name}: ${err.message}` : '竟然返回了值?! ⇒ ABI 描述有误');
  // 正面对照：走 loader 的搬运路径 → 正常
  ok(w.qr_svg(CASES[0]).startsWith('<svg'),
    '走 loader 搬运路径（8B 头 + UTF-16LE）→ 正常产出',
    `长度 ${w.qr_svg(CASES[0]).length} B`);
}

console.log(`\n结论: ${fails === 0 ? '全部断言通过 ✅' : `${fails} 条断言失败 ❌`}（判据来源 docs/02-证据/04-宿主ABI与下游适配.md §3）`);
process.exit(fails === 0 ? 0 : 1);
