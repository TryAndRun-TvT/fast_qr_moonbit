#!/usr/bin/env node
// S9j 层② 性能对比驱动：统一 Node 进程内调用 **MoonBit wasm-gc** vs **fast_qr-wasm32**。
//
// 【口径（S9j，2026-09-11）】MoonBit 侧 = `wasm-gc`（`moon.mod` 的 `preferred_target`、
//   实际分发形态），与 fast_qr 在**同一 Node 进程**内对撞，消除「比的是哪个产物」的歧义。
//
// 为什么需要最小宿主 shim：wasm-gc 产物需 WasmGC + `spectest.print_char` +
//   `__moonbit_fs_unstable`（argv）宿主面；Node v24(V8) 已可编译运行 wasm-gc 产物（实测），
//   本驱动提供最小 shim（协议照 `moonbitlang/core` 的 `env/env_wasm.mbt` 实现，非猜测）。
//
// 计时口径（两侧同一进程、同一 performance.now()、同一 N 次循环、R 次取最小）：
//   (A) 逐次调用：每次迭代新建 Instance 后跑 `cmd/bench <点> 1`（`_start` 每次只跑一次），
//       含 Node 托管 Instance 创建的固定项（与 fast_qr「一次调用」同形的保守口径）。
//   (B) 单实例摊薄：一个 Instance 内一次 `_start` 跑 `cmd/bench <点> N`，剔除 Instance 固定项，
//       即**纯 build 边际成本**，为对外引用的主口径。
//
// 正确性护栏（缺一即退出码 1）：
//   逐位对齐：MoonBit(wasm-gc) `--dump <点>` 文本 vs fast_qr `qr_with` 规范矩阵，逐字符 + sha256。
//
// 宿主纪律（2026-11-19）：计时只经 Node 直调 wasm-gc——moonrun 宿主退役（含跨宿主抽检）。
//   共享 shim 与计时原语在 scripts/perf/node-runner.mjs（GcBenchHost + bestMs）。
//
// 用法:
//   node scripts/gc-compare.mjs \
//     --fast <fast_qr.js 绝对路径> \
//     --moon-gc <bench.wasm (wasm-gc) 绝对路径> \
//     [--reps 3] [--points V03,V10,V40] [--iters 2000,400,40]
//   （bash 包装见 scripts/bench-layer2.sh）

import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { GcBenchHost, bestMs } from './perf/node-runner.mjs';

const require = createRequire(import.meta.url);

// ---- 参数解析 ----
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const FAST_JS = arg('--fast', process.env.FAST_QR_PKG ? process.env.FAST_QR_PKG + '/fast_qr.js' : null);
const MOON_GC_WASM = arg('--moon-gc', process.env.MOON_GC_BENCH_WASM || null);
const REPS = Number(arg('--reps', '3'));
const POINTS = (arg('--points', 'V03,V10,V40')).split(',').filter(Boolean);
const ITERS = Object.fromEntries(
  (arg('--iters', '2000,400,40')).split(',').map((v, i) => [POINTS[i], Number(v)])
);
if (!FAST_JS || !MOON_GC_WASM) {
  console.error('usage: node gc-compare.mjs --fast <fast_qr.js> --moon-gc <bench.wasm>');
  process.exit(2);
}

const INPUT = 'https://example.com/';
const POINT_LABEL = { V03: 'V03H', V10: 'V10H', V40: 'V40H' };

const gc = new GcBenchHost(MOON_GC_WASM);
const fast = require(FAST_JS);
const ECL_H = fast.ECL.H;
const VER_OF = (pt) => fast.Version[pt];
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ---- 逐位对齐（每点一次 build，与计时正交）----
function fastRows(pt) {
  const m = fast.qr_with(INPUT, ECL_H, VER_OF(pt));
  if (!m || m.length === 0) throw new Error(`fast_qr qr_with(${pt}) returned empty`);
  const size = Math.round(Math.sqrt(m.length));
  const rows = [];
  for (let r = 0; r < size; r++) {
    let s = '';
    for (let c = 0; c < size; c++) s += m[r * size + c] ? '1' : '0';
    rows.push(s);
  }
  return rows;
}
function canonicalText(label, rows) {
  return `QR_MATRIX ${label} size=${rows.length}\n${rows.join('\n')}\n`;
}
function gcDump(pt) {
  const out = gc.run(['--dump', pt]);
  if (!out.startsWith('QR_MATRIX')) throw new Error(`wasm-gc --dump ${pt} failed: ${JSON.stringify(out)}`);
  return out;
}
function alignOne(pt) {
  const label = POINT_LABEL[pt];
  const fastText = canonicalText(label, fastRows(pt));
  const moonText = gcDump(pt);
  return { label, same: moonText === fastText, moonSha: sha256(moonText), fastSha: sha256(fastText), rows: fastRows(pt).length };
}

// ---- 计时：MoonBit（wasm-gc，Node 进程内）----
function timeGcPerCall(pt, n, reps) {
  const r = bestMs(reps, () => {
    let last = '';
    for (let i = 0; i < n; i++) last = gc.run([pt, '1']);
    return last;
  });
  const m = /TOTAL_CHECKSUM=(\d+)/.exec(r.result);
  return { bestMs: r.bestMs, cs: m ? Number(m[1]) : NaN };
}
function timeGcAmortized(pt, n, reps) {
  const r = bestMs(reps, () => gc.run([pt, String(n)]));
  const m = /TOTAL_CHECKSUM=(\d+)/.exec(r.result);
  return { bestMs: r.bestMs, cs: m ? Number(m[1]) : NaN };
}

// ---- 计时：fast_qr（Node 进程内直调）----
function timeFast(pt, n, reps) {
  let best = Infinity;
  let cs = 0;
  for (let r = 0; r < reps; r++) {
    let s = 0;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      const m = fast.qr_with(INPUT, ECL_H, VER_OF(pt));
      s += m.length; // 消费结果，防「调用被丢弃」
    }
    const d = performance.now() - t0;
    cs = s;
    if (d < best) best = d;
  }
  return { bestMs: best, cs };
}

// ---- 主体 ----
console.log('# S9j 层② 统一 Node 进程内对比：**MoonBit wasm-gc（默认后端）vs fast_qr-wasm32**');
console.log('> 两侧同一 Node 进程、同一 `performance.now()` 时钟、同一 N 次循环、R=' + REPS + ' 取最小。');
console.log('> MoonBit 侧 = wasm-gc 产物 + 最小宿主 shim（`spectest.print_char` + `__moonbit_fs_unstable` argv，');
console.log('> 协议照 `moonbitlang/core` `env/env_wasm.mbt` 实现）；fast_qr 侧 = wasm-bindgen 胶水直调 `qr_with`。');
console.log('');

console.log('| 基准点 | 迭代 N | 对齐 | MoonBit(wasm-gc) 单次(A) ms | MoonBit(wasm-gc) 单次(B) ms | fast_qr 单次 ms | fast/ours(A) | fast/ours(B) |');
console.log('|--------|-------:|:----:|---------------------------:|---------------------------:|---------------:|-------------:|-------------:|');

const rows = [];
let allSame = true;
for (const pt of POINTS) {
  const n = ITERS[pt];
  const al = alignOne(pt);
  const ta = timeGcPerCall(pt, n, REPS);
  const tb = timeGcAmortized(pt, n, REPS);
  const tf = timeFast(pt, n, REPS);
  rows.push({ pt, n, al, ta, tb, tf });
  if (!al.same) allSame = false;
  const ratioA = tf.bestMs / ta.bestMs;
  const ratioB = tf.bestMs / tb.bestMs;
  console.log(
    `| ${POINT_LABEL[pt]} | ${n} | ${al.same ? '✅' : '❌'} | ${(ta.bestMs / n).toFixed(4)} | ${(tb.bestMs / n).toFixed(4)} | ${(tf.bestMs / n).toFixed(4)} | ${ratioA.toFixed(3)}x | ${ratioB.toFixed(3)}x |`
  );
}

console.log('');
console.log('## 逐位对齐明细（sha256）');
for (const a of rows) {
  console.log(`- ${a.al.label}: ${a.al.same ? '一致' : '不一致'} (moon-gc=${a.al.moonSha} / fast=${a.al.fastSha}) rows=${a.al.rows}`);
}

if (!allSame) {
  console.error('\n❌ 逐位对齐存在差异，终止输出退出码 1。先核对参考检出版本/协议，勿改算法。');
  process.exit(1);
}
console.log('\n✅ 三基准点矩阵逐位对齐零差异（Node 直调口径）。');
