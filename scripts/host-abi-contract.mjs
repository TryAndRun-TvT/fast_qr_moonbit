#!/usr/bin/env node
// 宿主 ABI 契约探针：把「本库 wasm-gc 产物对宿主的要求」逐条打成可执行断言。
//
// 【回答什么】docs/02-证据/04-宿主ABI与下游适配.md §2 的两个常见误解：
//   ① 「宿主是不是要多传一堆参数？」—— 不是。imports 是**按「模块名 + 导入名」精确匹配的映射**，
//      没有位置参数一说：**多传被忽略、缺了才崩**（本脚本 A 段实证）。
//   ② 「`_` 自映射是不是一行兼容 glue 的样板？」—— **不是样板，是正确性契约**。
//      `_` 命名空间里每一条导入的**名字就是它该有的字符串值**（内容编码），
//      宿主给错值不会崩、只会**静默产出错误 SVG**（本脚本 B 段实证）。
//
// 【用法】
//   export PATH="$HOME/.moon/bin:$PATH"
//   moon build cmd/svg-probe --target wasm-gc --release
//   moon-wasm-opt -Oz --enable-bulk-memory --all-features --disable-custom-descriptors \
//     _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm -o /tmp/svg-probe-oz.wasm
//   node scripts/host-abi-contract.mjs /tmp/svg-probe-oz.wasm
//
// 【退出码】0 = 全部断言通过；1 = 有断言失败（含「宿主给错常量值却不崩」这类**反向**断言：
//   它必须成立——「不崩」正是危险所在，见 §15.8.2）。
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法: node scripts/host-abi-contract.mjs <svg-probe.wasm>');
  process.exit(2);
}
const bytes = fs.readFileSync(file);
const raw = new WebAssembly.Module(bytes);
const imp = WebAssembly.Module.imports(raw);
const byMod = {};
for (const i of imp) (byMod[i.module] ||= []).push(i.name);

const SAMPLE = 'https://example.com/';
let failures = 0;
const ok = (cond, label, detail) => {
  if (!cond) failures++;
  console.log(`${cond ? '✅' : '❌'} ${label}${detail ? `\n     ${detail}` : ''}`);
};

console.log('=== 产物接口面 ===');
console.log('  导出面:', WebAssembly.Module.exports(raw).map((e) => `${e.kind} ${e.name}`).join(', '));
for (const [m, ns] of Object.entries(byMod)) console.log(`  导入面 ${m.padEnd(16)} ${String(ns.length).padStart(2)} 条`);

// `_` 之外的导入模块（wasm:* 是引擎 builtins，编译期摘除，不必宿主提供）
const REQUIRED = Object.keys(byMod).filter((m) => !m.startsWith('wasm:'));
ok(REQUIRED.length === 1 && REQUIRED[0] === '_',
  `宿主必须提供的导入模块 = ${JSON.stringify(REQUIRED)}`,
  '仅 `_`（字符串常量）。无 memory / 无 malloc 族 / 无 __wbindgen_* / 无 spectest');

const selfMap = () => { const o = { _: {} }; for (const n of byMod._ || []) o._[n] = n; return o; };
const compile = () => WebAssembly.compile(bytes, { builtins: ['js-string'] });

// ---- A 段：多传参数被忽略，缺了才崩 ----
console.log('\n=== A 段：「多传」被忽略（imports 是按名字匹配的映射）===');
{
  const mod = await compile();
  const extra = {
    memory: new WebAssembly.Memory({ initial: 1 }),
    __wbindgen_malloc: () => 0, __wbindgen_realloc: () => 0,
    __wbindgen_free: () => 0, __wbindgen_start: () => 0,
    spectest: { print_char: () => {} },
  };
  let svg = null, err = null;
  try { svg = (await WebAssembly.instantiate(mod, { ...selfMap(), ...extra })).exports.qr_svg(SAMPLE); }
  catch (e) { err = e; }
  ok(err === null && typeof svg === 'string',
    `额外传入 ${Object.keys(extra).length} 个无关模块（含 memory/malloc 族/spectest）→ 照常工作`,
    err ? `${err.constructor.name}: ${err.message}` : `qr_svg 返回 ${typeof svg} ${svg?.length} B`);
}
{
  let err = null;
  try { await WebAssembly.instantiate(await compile(), {}); } catch (e) { err = e; }
  ok(err !== null, '完全不给 `_` → 装载即失败（「缺了才崩」的对照）',
    err ? `${err.constructor.name}: ${err.message.slice(0, 80)}` : '竟然通过了?!');
}

// ---- B 段：`_` 常量是「内容编码」的正确性契约 ----
console.log('\n=== B 段：`_` 常量名 == 内容；给错值**静默产出错误产物** ===');
{
  const mod = await compile();
  const good = (await WebAssembly.instantiate(mod, selfMap())).exports.qr_svg(SAMPLE);
  ok(good.startsWith('<svg') && good.includes('#000000'),
    '正确自映射 → 产出合法 SVG', `长度 ${good.length} B`);

  const bad = { _: {} };
  for (const n of byMod._) bad._[n] = n;
  bad._['#000000'] = '#000'; // 值写错（不是漏映射）
  let svg = null, err = null;
  try { svg = (await WebAssembly.instantiate(mod, bad)).exports.qr_svg(SAMPLE); } catch (e) { err = e; }
  ok(err === null && svg !== good,
    '把 `#000000` 的值改成 `#000` → **不崩**，但产物与正确值不同（静默错误）',
    err ? `${err.constructor.name}: ${err.message}` : `产物含 #000000=${svg.includes('#000000')} / 含 #000=${svg.includes('#000"')}`);
  console.log('     结论：`_` 自映射是**正确性契约**，不是「一行兼容样板」；');
  console.log('           宿主给错值不会报错，只会渲染出错误二维码。');
}

// ---- C 段：`_` 里混有诊断字符串（不只是排版字面量） ----
console.log('\n=== C 段：`_` 导入里混有 panic / 诊断字符串 ===');
{
  const diag = (byMod._ || []).filter((n) => /failed|unexpected|error/i.test(n));
  ok(diag.length > 0, `诊断类字符串 ${diag.length} 条（happy path 用不到，但仍在导入表里）`,
    diag.map((s) => JSON.stringify(s)).join('\n     '));
  console.log('     含义：把它们说成「排版用的字面量」不准确——它们是错误路径的消息，');
  console.log('           仍参与导入表，宿主映射错即为未来某条错误路径埋雷。');
}

console.log(`\n结论: ${failures === 0 ? '全部断言通过' : `${failures} 条断言失败`}（详见 docs/02-证据/04-宿主ABI与下游适配.md §2）`);
process.exit(failures === 0 ? 0 : 1);
