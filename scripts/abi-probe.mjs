#!/usr/bin/env node
// 宿主 ABI 探针：把 fast_qr (wasm-bindgen) 胶水的调用契约逐条打到本库产物上，
// 判定「能否在 ABI 层面伪装 fast_qr、直接复用其 664 行胶水」。
//
// 【判据】wbg 胶水要 6 个导出：memory / __wbindgen_malloc / __wbindgen_realloc /
//   __wbindgen_free / __wbindgen_start / qr_svg(ptr,len,opt)->[ptr,len]。
//   缺任一 ⇒ 该后端不可复用 wbg 胶水（结论与逐条证据见 docs/02-证据/04-宿主ABI与下游适配.md §1）。
//
// 【用法】
//   node scripts/abi-probe.mjs _build/wasm/release/build/cmd/host-probe/host-probe.wasm wasi
//   node scripts/abi-probe.mjs _build/wasm-gc/release/build/cmd/host-probe/host-probe.wasm wbg
//
// 【退出码】0 = 全部通过（可复用 wbg 胶水）；1 = 存在缺口（当前两后端的实测结论）
import fs from 'node:fs';

const file = process.argv[2];
const kind = process.argv[3] || 'wasi';
if (!file) {
  console.error('用法: node scripts/abi-probe.mjs <wasm> [wasi|wbg]');
  process.exit(2);
}

const bytes = fs.readFileSync(file);
const rows = [];
const check = (name, fn) => {
  try { rows.push([name, 'OK', String(fn())]); }
  catch (e) { rows.push([name, 'FAIL', `${e.constructor.name}: ${e.message}`]); }
};

// 装载：wbg 形态下只给胶水会提供的 { wbg: {...} }（最小桩），
// 装载本身就是第一条判据——胶水的 init(bytes) 也是这样装载的。
let ex = null;
let loadErr = null;
try {
  ex = (await WebAssembly.instantiate(bytes, {
    wbg: { __wbindgen_throw: () => {}, __wbindgen_init_externref_table: () => {} },
  })).instance.exports;
} catch (e) {
  loadErr = `${e.constructor.name}: ${e.message}`;
}
if (loadErr) {
  console.log(`❌ 装载失败（胶水式实例化）\n     ${loadErr}`);
  console.log(`\n结论: wbg 胶水所需导出面缺 1 项（装载即失败）⇒ 不可复用（见 docs/02-证据/04-宿主ABI与下游适配.md §1）`);
  process.exit(1);
}

// --- wbg 胶水所需导出面（逐条） ---
check('exports.memory', () => {
  if (!(ex.memory instanceof WebAssembly.Memory)) throw new TypeError('不是 WebAssembly.Memory');
  return `${ex.memory.buffer.byteLength} B`;
});
for (const n of ['__wbindgen_malloc', '__wbindgen_realloc', '__wbindgen_free', '__wbindgen_start']) {
  check(`exports.${n}`, () => {
    if (typeof ex[n] !== 'function') throw new TypeError('不是函数（undefined）');
    return 'fn';
  });
}
check('exports.qr_svg', () => {
  if (typeof ex.qr_svg !== 'function') throw new TypeError('不是函数（undefined）');
  return 'fn';
});

// --- 胶水真实调用序列：passStringToWasm0 + qr_svg(ptr,len,opt) -> [ptr,len] ---
check('glue.call: passStringToWasm0 + qr_svg(...) -> [ptr,len]', () => {
  if (typeof ex.__wbindgen_malloc !== 'function') throw new TypeError('缺少 __wbindgen_malloc');
  const enc = new TextEncoder().encode('https://example.com/');
  const ptr = ex.__wbindgen_malloc(enc.length, 1) >>> 0;
  new Uint8Array(ex.memory.buffer, ptr, enc.length).set(enc);
  const ret = ex.qr_svg(ptr, enc.length, 0);
  if (typeof ret !== 'object' || ret === null || ret[0] === undefined) {
    throw new TypeError(`qr_svg 未返回 [ptr,len]（实际 typeof=${typeof ret}）`);
  }
  return new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ret[0], ret[1])).slice(0, 40) + '…';
});

// --- 本库自己的可用调用形态（对照，非判据） ---
let own = '(无 qr_generate)';
if (typeof ex.qr_generate === 'function') {
  try {
    if (kind === 'wasi' && ex.memory instanceof WebAssembly.Memory) {
      const OFF = 1 << 17, HDR = 8, s = 'https://example.com/';
      if (ex.memory.buffer.byteLength <= OFF) ex.memory.grow(8);
      const units = [...s].map((c) => c.codePointAt(0));
      const ptr = OFF + HDR;
      const dv = new DataView(ex.memory.buffer);
      dv.setInt32(ptr - HDR, -32, true);
      dv.setInt32(ptr - HDR + 4, units.length, true);
      for (let i = 0; i < units.length; i++) dv.setUint16(ptr + i * 2, units[i], true);
      own = `qr_generate(ptr,0)=${ex.qr_generate(ptr, 0)}（WASI：UTF-16LE 指针）`;
    } else if (kind !== 'wasi') {
      // wasm-gc 需 builtins + `_` 常量映射，交由 scripts/backend-ab-host.mjs 处理
      own = 'qr_generate(string,0) —— wasm-gc 需 builtins:["js-string"] + `_` 自映射';
    }
  } catch (e) { own = `调用失败: ${e.message}`; }
}

for (const [n, s, d] of rows) console.log(`${s === 'OK' ? '✅' : '❌'} ${n}\n     ${d}`);
console.log(`\n本库自有调用形态（对照）: ${own}`);
const failed = rows.filter(([, s]) => s === 'FAIL').length;
console.log(`\n结论: ${failed === 0 ? '可复用 wbg 胶水' : `wbg 胶水所需导出面缺 ${failed} 项 ⇒ 不可复用（见 docs/02-证据/04-宿主ABI与下游适配.md §1）`}`);
process.exit(failed === 0 ? 0 : 1);
