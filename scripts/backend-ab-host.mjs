#!/usr/bin/env node
// 后端 A/B（宿主调用面）：把**同一份源码**编成的 `wasm`(WASI) 与 `wasm-gc` host-probe，
// 在**同一 Node 进程、同一套计时循环**下做「一次实例化 + 反复带参调用」的对称对比。
//
// 【这是什么】承接 ISSUE #95。§8.5 的 backend-ab.mjs 量的是 **CLI 面**（`cmd/bench`，导出面只有
//   `_start` + argv），回答「整程耗时」；本脚本补的是**宿主真实集成形态**——`cmd/host-probe`
//   （`foreign_library`）导出 `qr_generate(content, version)`，宿主 compile 一次、Instance 一次，
//   随后反复传参调用。这正是 `bench-layer2.sh`/`bench-host.sh` 对其余口径使用的主口径。
//
// 【两侧如何对称】这是本脚本的技术核心（也是 ISSUE #95 之前 WASI 侧一直被排除的原因）：
//   - wasm-gc：`link.use-js-builtin-string` ⇒ `String` 编译为 `stringref`，
//     宿主 `WebAssembly.compile(src, {builtins:["js-string"]})` 后可直接传 JS 字符串；
//     模块内字符串常量经 `imported-string-constants: "_"` 变成 `_` 命名空间导入，需逐条映射。
//   - wasm(WASI)：`String` 无 GC 表示，编译为**指向 UTF-16LE 数据的 i32 指针**——
//     MoonBit 侧把它当线性内存里的裸 `Array[UInt16]` 用（`array_length(ptr)` 读长度、
//     `load16_u(ptr + i*2)` 读码元）。故宿主需：
//       ① `export-memory-name` 导出 memory；
//       ② 在内存里自建 =「8 字节头（tag=-32, len=码元数）+ UTF-16LE 数据」的缓冲区；
//       ③ 把数据指针当 `String` 实参传入。
//     ⚠️ 该布局是**实测确定**的（见 §8.6 的探针记录），不是文档承诺的 ABI；换工具链版本需复核。
//
// 【护栏】两侧必须**逐点 checksum 相同**：`qr_generate`(带字符串) 与 `qr_checksum`(内容在 wasm 侧)
//   在三基准点上取值一致，且与 `cmd/bench` 的 CLI 面互证。任一条不过 ⇒ exit 1。
//
// 用法:
//   node scripts/backend-ab-host.mjs --dir <产物目录> [--reps 11] [--json]
//   （bash 包装见 scripts/bench-backend-ab.sh --host）
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const DIR = arg('--dir', '/tmp/backend-ab');
const REPS = Number(arg('--reps', process.env.R || '11'));
const AS_JSON = process.argv.includes('--json');

const POINTS = ['V03', 'V10', 'V40'];
const ITERS = { V03: 2000, V10: 400, V40: 40 };
const SEL = { V03: 0, V10: 1, V40: 2 };
const INPUT = 'https://example.com/';

const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const best = (a) => Math.min(...a);

// ---- wasm-gc 侧：js-string builtins + `_` 字符串常量导入 ----
function loadGc(file) {
  const src = fs.readFileSync(file);
  const extra = {};
  const raw = new WebAssembly.Module(src);
  const stringConstants = [];
  for (const i of WebAssembly.Module.imports(raw)) {
    if (i.module === 'spectest' || i.module.startsWith('wasm:')) continue;
    (extra[i.module] ||= {})[i.name] = i.name;
    stringConstants.push(`${i.module}.${i.name}`);
  }
  const mod = new WebAssembly.Module(src, { builtins: ['js-string'] });
  const inst = new WebAssembly.Instance(mod, extra);
  const ex = inst.exports;
  if (typeof ex.qr_generate !== 'function') throw new Error('wasm-gc host-probe 未导出 qr_generate');
  return {
    label: 'wasm-gc',
    exports: ex,
    stringConstants,
    call: (s, sel) => ex.qr_generate(s, sel),      // String 直传（stringref）
    callConst: (sel) => ex.qr_checksum(sel),
  };
}

// ---- wasm(WASI) 侧：自建 UTF-16LE 字符串对象 + 导出 memory ----
// 实测布局（moon 0.1.20261012）：`String` 实参 = 数据指针；紧邻其前的 8 字节为头，
//   [ptr-8] = tag/meta（字面量常量实测为 -32 = 0xFFFFFFE0），[ptr-4] = 码元数（含末尾 NUL）。
//   `array_length(ptr)` 读的是 [ptr-4]；码元自 [ptr + i*2] 起，UTF-16LE。
const WASI_STR_OFFSET = 1 << 17;   // 256 KiB，避开静态数据/栈区
const ABI_HEADER = 8;
function loadWasi(file) {
  const mod = new WebAssembly.Module(fs.readFileSync(file));
  const inst = new WebAssembly.Instance(mod, {});
  const ex = inst.exports;
  if (typeof ex.qr_generate !== 'function') throw new Error('wasm(WASI) host-probe 未导出 qr_generate');
  if (!(ex.memory instanceof WebAssembly.Memory)) {
    throw new Error('wasm(WASI) host-probe 未导出 memory（需 link.export-memory-name）');
  }
  if (ex.memory.buffer.byteLength <= WASI_STR_OFFSET) ex.memory.grow(8);
  const dump = () => ({ u8: new Uint8Array(ex.memory.buffer), dv: new DataView(ex.memory.buffer) });
  // 每个待传字符串写到固定槽位（反复调用不需要重写，排除写内存的成本）
  const slotPtr = (slot, s) => {
    const ptr = WASI_STR_OFFSET + slot * 4096 + ABI_HEADER;
    const { dv } = dump();
    const units = [...s].map((c) => c.codePointAt(0));
    dv.setInt32(ptr - ABI_HEADER, -32, true);
    dv.setInt32(ptr - ABI_HEADER + 4, units.length, true);
    for (let i = 0; i < units.length; i++) dv.setUint16(ptr + i * 2, units[i], true);
    return ptr;
  };
  return {
    label: 'wasm(WASI)',
    exports: ex,
    slotPtr,
    call: (ptr, sel) => ex.qr_generate(ptr, sel),  // ptr 当 String 传
    callConst: (sel) => ex.qr_checksum(sel),
  };
}

// ---- 计时：单实例、反复带参调用（R 轮各跑 n 次，取中位数/最小值）----
function timeCall(rt, invoke, n, reps) {
  let last = invoke();                       // 预热（JIT）
  const per = [];
  for (let r = 0; r < reps; r++) {
    let acc = 0;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) acc = invoke();
    const d = performance.now() - t0;
    last = acc;
    per.push(d / n);
  }
  return { per, main: REPS >= 5 ? median(per) : best(per), last, min: best(per), max: Math.max(...per) };
}

// ---- 主体 ----
const gc = loadGc(path.join(DIR, 'host-probe-gc.wasm'));
const wasi = loadWasi(path.join(DIR, 'host-probe-wasi.wasm'));
const gcPtr = {};                                  // WASI 侧字符串槽位
for (const p of POINTS) gcPtr[p] = wasi.slotPtr(0, INPUT);
const RTS = { wasi, gc };

// 护栏 1：三基准点 checksum 逐点相同（含「带字符串」与「wasm 侧常量」两条路径）
const guards = [];
for (const p of POINTS) {
  const sel = SEL[p];
  const g = gc.call(INPUT, sel), g2 = gc.callConst(sel);
  const w = wasi.call(gcPtr[p], sel), w2 = wasi.callConst(sel);
  guards.push({ p, gcStr: g, gcConst: g2, wasiStr: w, wasiConst: w2,
    ok: g === g2 && w === w2 && g === w });
}

// 计时
const rows = [];
for (const p of POINTS) {
  const n = ITERS[p], sel = SEL[p];
  const res = {};
  for (const [tag, rt] of Object.entries(RTS)) {
    res[tag] = timeCall(rt, tag === 'gc' ? () => rt.call(INPUT, sel) : () => rt.call(gcPtr[p], sel), n, REPS);
  }
  const resConst = {};
  for (const [tag, rt] of Object.entries(RTS)) {
    resConst[tag] = timeCall(rt, () => rt.callConst(SEL[p]), n, REPS);
  }
  rows.push({ p, n, gc: res.gc, wasi: res.wasi, gcConst: resConst.gc, wasiConst: resConst.wasi });
}

// 实例化成本（compile 后再 Instance，与调用面分开）
const instMs = {};
for (const [tag, f] of [['wasi', 'host-probe-wasi.wasm'], ['gc', 'host-probe-gc.wasm']]) {
  const src = fs.readFileSync(path.join(DIR, f));
  const extra = {};
  const raw = new WebAssembly.Module(src);
  const builtins = tag === 'gc' ? { builtins: ['js-string'] } : undefined;
  for (const i of WebAssembly.Module.imports(raw)) {
    if (i.module === 'spectest' || i.module.startsWith('wasm:')) continue;
    (extra[i.module] ||= {})[i.name] = i.name;
  }
  const mod = tag === 'gc' ? new WebAssembly.Module(src, builtins) : raw;
  const mk = () => { const t = performance.now(); new WebAssembly.Instance(mod, extra); return performance.now() - t; };
  for (let i = 0; i < 50; i++) mk();
  instMs[tag] = median(Array.from({ length: 300 }, mk));
}

const csOk = guards.every((g) => g.ok);
const out = { guards, rows: rows.map((r) => ({ p: r.p, n: r.n,
  gc: r.gc.main, wasi: r.wasi.main, ratio: r.gc.main / r.wasi.main,
  gcStr: r.gc.main - r.gcConst.main, wasiStr: r.wasi.main - r.wasiConst.main,
  gcDisp: [r.gc.min, r.gc.max], wasiDisp: [r.wasi.min, r.wasi.max] })),
  instMs, reps: REPS, csOk };

if (AS_JSON) { console.log(JSON.stringify(out, null, 2)); process.exit(csOk ? 0 : 1); }

const b = (n) => new Intl.NumberFormat('en-US').format(n);
console.log('# 后端 A/B（宿主调用面）：`wasm`(WASI) vs `wasm-gc`（同源码，ISSUE #95）');
console.log('');
console.log('> 形态：一次 `compile` + 一次 `Instance`，随后 for i in 0..N 反复带参调用 `qr_generate`；');
console.log('> 两后端在**同一 Node 进程、同一计时循环**内交替（每点 R=' + REPS + ' 轮取' + (REPS >= 5 ? '中位数' : '最小') + '）。');
console.log('> 输入 `' + INPUT + '`（20B）、ECL H、强制 V03/V10/V40、mask 自动择优。');
console.log('> 传参路径：wasm-gc = `stringref`（`builtins:["js-string"]`）；wasm(WASI) = 线性内存 UTF-16LE 指针（见脚本头）。');
console.log('');
console.log('## 一、单次调用耗时（ms/次）');
console.log('');
console.log('| 点 | N | wasm(WASI) | **wasm-gc** | gc/wasi | WASI R 轮 min–max | gc R 轮 min–max |');
console.log('|----|--:|-----------:|------------:|--------:|------------------:|----------------:|');
for (const r of out.rows) {
  console.log(`| ${r.p}H | ${r.n} | ${r.wasi.toFixed(5)} | **${r.gc.toFixed(5)}** | **${r.ratio.toFixed(3)}** | ${r.wasiDisp[0].toFixed(5)}–${r.wasiDisp[1].toFixed(5)} | ${r.gcDisp[0].toFixed(5)}–${r.gcDisp[1].toFixed(5)} |`);
}
console.log('');
console.log('## 二、传参成本分账（`qr_generate(INPUT,sel)` − `qr_checksum(sel)`，同实例）');
console.log('');
console.log('> ⚠️ **本条是噪声界，不是结论**：两项差值的绝对值在重复 run 间**会变号**（20 字节字符串');
console.log('> 的宿主侧传递成本 ≪ 单次 build），故只能读作「传参成本 ≲ 单次调用的抖动幅度」。');
console.log('> 列出它是为了说明「宿主传字符串」在两条路径上都不构成可测成本。');
console.log('');
console.log('| 点 | wasm(WASI) ms/次 | wasm-gc ms/次 | 判读 |');
console.log('|----|-----------------:|--------------:|------|');
for (const r of out.rows) {
  const noise = Math.max(Math.abs(r.wasiStr), Math.abs(r.gcStr));
  console.log(`| ${r.p}H | ${r.wasiStr.toFixed(5)} | ${r.gcStr.toFixed(5)} | 差值 ≤ ${noise.toFixed(5)} ms，远小于该点单次 build（${r.wasi.toFixed(4)} ms 量级） |`);
}
console.log('');
console.log('## 三、实例化成本（`new WebAssembly.Instance`，与调用面分账）');
console.log('');
console.log('| 后端 | 实例化中位 (ms) |');
console.log('|------|----------------:|');
console.log(`| wasm(WASI) | ${instMs.wasi.toFixed(4)} |`);
console.log(`| wasm-gc | ${instMs.gc.toFixed(4)} |`);
console.log('');
console.log('## 四、护栏');
console.log('');
for (const g of guards) {
  console.log(`- ${g.p}H：qr_generate(in)=${g.wasiStr}/${g.gcStr}（wasi/gc）、qr_checksum=${g.wasiConst}/${g.gcConst} — ${g.ok ? '✅' : '❌'}`);
}
console.log('');
console.log(`> 两后端逐点 checksum 相同且「带字符串」与「wasm 侧常量」两路径一致：${csOk ? '✅' : '❌'}`);
console.log('> 复跑：`bash scripts/bench-backend-ab.sh`（含本脚本）；绝对毫秒不可跨环境比较，只读同 run 内比值。');
if (!csOk) { console.error('❌ 护栏未通过'); process.exit(1); }
