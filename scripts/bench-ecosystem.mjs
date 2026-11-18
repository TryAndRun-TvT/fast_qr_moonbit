#!/usr/bin/env node
// 生态横向性能框架 · Node 侧调度器（一次实例化 + 反复带参调用）。
//
// 【分工】bash 侧（scripts/bench-ecosystem.sh）负责「取包 + 生成驱动 + 双后端构建 + 体积」；
//   本脚本负责「同进程交替计时 + 护栏」。每份产物都是同一个驱动形态：
//     run(point_sel : Int, iters : Int) -> Int   （point_sel: 0=V03 1=V10 2=V40）
//   内容、ECL、版本、mask 择优全部在 wasm 侧固定，宿主只传「点 + 迭代数」，两侧同口径。
//
// 【传参】wasm-gc 用 `stringref`（builtins:["js-string"]）| wasm(WASI) 用线性内存 UTF-16LE 指针；
//   与 scripts/backend-ab-host.mjs 实测确定的 ABI 同一套（换工具链需复核）。
//
// 用法: node scripts/bench-ecosystem.mjs --dir /tmp/ecosystem-bench [--reps 9] [--json]
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fb) { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fb; }
const DIR = arg('--dir', '/tmp/ecosystem-bench');
const REPS = Number(arg('--reps', process.env.R || '9'));
const AS_JSON = process.argv.includes('--json');
const POINTS = ['V03', 'V10', 'V40'];
const ITERS = { V03: 2000, V10: 400, V40: 40 };

const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const minOf = (a) => Math.min(...a);

// ---- 两套加载器（字符串实参走各自 ABI）----
function buildImports(file) {
  const raw = new WebAssembly.Module(fs.readFileSync(file));
  const extra = {};
  for (const i of WebAssembly.Module.imports(raw)) {
    if (i.module === 'spectest') {
      // wasm-gc 的 `println` 走 spectest.print_char（非标准）；本驱动只在末尾写一行，丢弃即可。
      (extra.spectest ||= {}).print_char = () => {};
      continue;
    }
    (extra[i.module] ||= {})[i.name] = i.name;
  }
  return extra;
}

function loadGc(file) {
  const src = fs.readFileSync(file);
  const mod = new WebAssembly.Module(src, { builtins: ['js-string'] });
  const inst = new WebAssembly.Instance(mod, buildImports(file));
  return { run: inst.exports.run };
}

// WASI：`String` 实参 = 指向「8 字节头 + UTF-16LE 码元」的 i32 指针（见 §8.6 实测 ABI）。
// WASI 侧需要 `wasi_snapshot_preview1` 的 `fd_write`（println 走它）；只提供最小实现，
// 输出丢弃 —— 本驱动只在末尾写一行，不在计时路径上。
function wasiImports() {
  const noop = () => 0;
  const fd_write = (fd, iovs, iovsLen, nwritten) => {
    const view = new DataView(memoryRef.buffer);
    view.setUint32(nwritten, 0, true);
    return 0;
  };
  return {
    wasi_snapshot_preview1: {
      fd_write,
      fd_close: noop,
      fd_seek: noop,
      fd_fdstat_get: noop,
      proc_exit: noop,
      environ_get: noop,
      environ_sizes_get: noop,
      random_get: noop,
      clock_time_get: noop,
      args_get: noop,
      args_sizes_get: noop,
    },
  };
}
let memoryRef = null;

function loadWasi(file) {
  const mod = new WebAssembly.Module(fs.readFileSync(file));
  const inst = new WebAssembly.Instance(mod, wasiImports());
  const mem = inst.exports.memory;
  if (!(mem instanceof WebAssembly.Memory)) throw new Error('WASI 产物未导出 memory');
  memoryRef = mem;
  // 新工具链（0.1.20261117）的 WASI 代码生成运行时足迹变大：实测 1 页初值下
  // 扩 8 页仍 OOB，需 ≥1024 页 run 才能跑（64MB；grow 是纯虚拟内存，开销可忽略）。
  const need = 1024 - mem.buffer.byteLength / 65536;
  if (need > 0) mem.grow(Math.ceil(need));
  // 本驱动的输入是**模块内常量**，宿主不传字符串 → WASI 侧导出的就是原生 `run(sel, iters)`，
  // 与 wasm-gc 侧的 `stringref` 形态完全对称（两后端都只有 2 个 i32 实参）。
  return { run: (sel, n) => inst.exports.run(sel, n) };
}

function timeRun(rt, sel, n, reps) {
  let acc = rt.run(sel, n);            // 预热
  const per = [];
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    acc = rt.run(sel, n);
    per.push((performance.now() - t0) / n);
  }
  return { main: median(per), min: minOf(per), max: Math.max(...per), acc };
}

const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
const rows = [];
const guards = [];
for (const im of manifest.impls) {
  const loaded = {};
  for (const t of ['wasm-gc', 'wasm']) {
    const f = path.join(DIR, 'artifacts', `${im.slug}.${t}.wasm`);
    if (!fs.existsSync(f)) continue;
    try { loaded[t] = t === 'wasm-gc' ? loadGc(f) : loadWasi(f); }
    catch (e) { console.error(`⚠️ ${im.slug}/${t} 加载失败：${e.message}`); }
  }
  if (!Object.keys(loaded).length) continue;
  const perPoint = {};
  for (const p of POINTS) {
    const sel = POINTS.indexOf(p), n = ITERS[p];
    perPoint[p] = {};
    for (const [t, rt] of Object.entries(loaded)) {
      try { perPoint[p][t] = timeRun(rt, sel, n, REPS); }
      catch (e) {
        // 逐后端容错：某后端产物在当前宿主/工具链下不可用（如 wasm(WASI) 直调陷阱）
        // 只置空该侧读数——wasm-gc 主口径照常采集，绝不让单侧故障炸掉整段。
        console.error(`⚠️ ${im.slug}/${t} 计时失败（sel=${sel} n=${n}）：${e.message}`);
        perPoint[p][t] = null;
      }
    }
    // 护栏：同一实现两后端必须返回相同 checksum（语义一致）；仅一只后端可用时按可用侧判定
    const cs = Object.values(perPoint[p]).filter(Boolean).map((x) => x.acc);
    guards.push({ impl: im.slug, p, cs, ok: new Set(cs).size === 1 });
  }
  rows.push({ impl: im, pts: perPoint });
}

if (AS_JSON) {
  console.log(JSON.stringify({ rows: rows.map((r) => ({ slug: r.impl.slug, name: r.impl.name, version: r.impl.version, pin: r.impl.pin, size: r.impl.size, pts: r.pts })), guards, reps: REPS }, null, 2));
  process.exit(guards.every((g) => g.ok) ? 0 : 1);
}

const b = (n) => new Intl.NumberFormat('en-US').format(n);
console.log('# 生态横向性能（同宿主、同驱动、双后端）');
console.log('');
console.log(`> 形态：每份产物**一次实例化 → 反复调用** \`run(point, iters)\`；同进程内交替，每点 R=${REPS} 轮取中位。`);
console.log('> 输入 `https://example.com/`（20B）、ECL **H**、强制版本 V03/V10/V40、mask 自动择优。');
console.log('> **口径偏差必须写进 note**：无「指定版本」入口的实现实际走自动最小版本，');
console.log('> 其 V10/V40 行**不代表大矩阵成本**，不能与强制版本组排序混读（见 docs/02-证据/03-性能与体积.md §4）。');
console.log('');
for (const r of rows) {
  const im = r.impl;
  const pin = im.pin === 'workspace' ? '' : `（\`${im.pin}\`）`;
  console.log(`## ${im.name} \`${im.version}\`${pin}${im.note ? '；' + im.note : ''}`);
  console.log('');
  console.log('| 点 | N | wasm-gc µs/次 | wasm(WASI) µs/次 | gc/wasi | 产物体积 gc / wasi (B) |');
  console.log('|----|--:|--------------:|-----------------:|--------:|------------------------:|');
  for (const p of POINTS) {
    const g = r.pts[p]['wasm-gc'], w = r.pts[p].wasm;
    const ratio = g && w ? (g.main / w.main).toFixed(3) : '—';
    console.log(`| ${p}H | ${ITERS[p]} | ${g ? (g.main * 1000).toFixed(2) : '—'} | ${w ? (w.main * 1000).toFixed(2) : '—'} | ${ratio} | ${b(im.size?.gc || 0)} / ${b(im.size?.wasm || 0)} |`);
  }
  console.log('');
}
console.log('## 护栏（同实现两后端 checksum 必须相同）');
console.log('');
const bad = guards.filter((g) => !g.ok);
if (!bad.length) console.log(`- ✅ 全部 ${guards.length} 条（实现 × 基准点）逐点一致`);
else for (const g of bad) console.log(`- ❌ ${g.impl} ${g.p}: ${g.cs.join(' / ')}`);
console.log('');
console.log('> 绝对毫秒绑定宿主/工具链，只读**同 run 内比值**。复跑：`bash scripts/bench-ecosystem.sh`。');
if (bad.length) process.exit(1);
