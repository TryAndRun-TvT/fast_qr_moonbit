#!/usr/bin/env node
// perf/bench-node.mjs —— 层① 后端基准的计时器（Node 直调 wasm-gc 产物，moonrun 已退役）。
//
// 负载与消费口径镜像 `cmd/bench` 的三基准点（V03H/V10H/V40H：input=https://example.com/、
// ECL H、强制版本、mask 自动择优）。每次 rep = 新建 Instance + `_start` 跑 N 次整批，
// `performance.now` 包整批、R 次取最小（D15 口径）；`TOTAL_CHECKSUM` 从 stdout 解析，
// 做跨版本结果互证（与 moonrun 时代逐字节同源——同源码同产物）。
//
// 用法: node scripts/perf/bench-node.mjs --wasm <cmd/bench wasm> [--reps 3]

import { GcBenchHost, bestMs } from './node-runner.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const WASM = arg('--wasm', null);
const REPS = Number(arg('--reps', '3'));
if (!WASM) {
  console.error('usage: node bench-node.mjs --wasm <cmd/bench bench.wasm> [--reps 3]');
  process.exit(2);
}

// 三基准点（对齐 cmd/bench default_iters：版本越大单次越贵、迭代越少，避免计时噪声）。
const POINTS = [
  ['V03H', 'V03', 2000],
  ['V10H', 'V10', 400],
  ['V40H', 'V40', 40],
];

const host = new GcBenchHost(WASM);
console.log('### 层① 后端基准（wasm-gc，Node 直调）');
console.log('| 基准点 | 迭代 N | wasm-gc 最小(s) | TOTAL_CHECKSUM |');
console.log('|--------|-------:|----------------:|----------------|');
for (const [label, pt, n] of POINTS) {
  const { bestMs: best, result } = bestMs(REPS, () => host.run([pt, String(n)]));
  const m = /TOTAL_CHECKSUM=(\d+)/.exec(result);
  const cs = m ? m[1] : 'N/A';
  console.log(`| ${label} | ${n} | ${(best / 1000).toFixed(3)} | ${cs} |`);
}
