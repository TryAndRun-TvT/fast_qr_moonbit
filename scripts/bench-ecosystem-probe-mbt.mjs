#!/usr/bin/env node
// 分阶段探针 · Node 侧计时器（配合 scripts/bench-ecosystem-probe.sh）。
//
// 与 bench-ecosystem.mjs 同口径：同一 Node 进程、一次实例化反复调用、R 轮取中位。
// 差别只在导出面：这里调 `stage(sel, st, iters)` / `pathA|pathB(sel, iters)`。
//
// 输出：
//   ① 本库 4 个**累计阶段**的绝对耗时 → 相邻差即该层成本；
//   ② 两实现 **A/B 路径差** = 「额外 7 轮掩码评分」的成本 → 比评分器本体。
//
// 用法: node scripts/bench-ecosystem-probe-mbt.mjs --dir /tmp/ecosystem-bench [--reps 9] [--json]
import fs from 'node:fs';
import path from 'node:path';

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : d;
};
const DIR = arg('--dir', '/tmp/ecosystem-bench');
const REPS = Number(arg('--reps', process.env.R || '9'));
const AS_JSON = process.argv.includes('--json');
const POINTS = ['V03', 'V10', 'V40'];
const ITERS = { V03: 2000, V10: 400, V40: 40 };

const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

function buildImports(file) {
  const raw = new WebAssembly.Module(fs.readFileSync(file));
  const extra = {};
  for (const i of WebAssembly.Module.imports(raw)) {
    if (i.module === 'spectest') { (extra.spectest ||= {}).print_char = () => {}; continue; }
    (extra[i.module] ||= {})[i.name] = i.name;
  }
  return extra;
}

function loadGc(file) {
  const src = fs.readFileSync(file);
  const inst = new WebAssembly.Instance(new WebAssembly.Module(src, { builtins: ['js-string'] }), buildImports(file));
  return inst.exports;
}

let memoryRef = null;
function loadWasi(file) {
  const noop = () => 0;
  const fd_write = (fd, iovs, iovsLen, nwritten) => { new DataView(memoryRef.buffer).setUint32(nwritten, 0, true); return 0; };
  const inst = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), {
    wasi_snapshot_preview1: {
      fd_write, fd_close: noop, fd_seek: noop, fd_fdstat_get: noop, proc_exit: noop,
      environ_get: noop, environ_sizes_get: noop, random_get: noop, clock_time_get: noop,
      args_get: noop, args_sizes_get: noop,
    },
  });
  const mem = inst.exports.memory;
  memoryRef = mem;
  if (mem.buffer.byteLength <= 1 << 17) mem.grow(8);
  return inst.exports;
}

function timeCall(fn, args, n) {
  fn(...args);
  const per = [];
  for (let r = 0; r < REPS; r++) {
    const t0 = performance.now();
    fn(...args);
    per.push((performance.now() - t0) / n);
  }
  return median(per) * 1000; // µs/次
}

const STAGES = [0, 1, 2, 3];
const out = { points: {}, reps: REPS, iters: ITERS };
for (const backend of ['wasm-gc', 'wasm']) {
  const oursF = path.join(DIR, 'artifacts', `probe_our_lib.${backend}.wasm`);
  const theirsF = path.join(DIR, 'artifacts', `probe_allenli178_moonqrcode.${backend}.wasm`);
  if (!fs.existsSync(oursF) || !fs.existsSync(theirsF)) continue;
  const load = backend === 'wasm-gc' ? loadGc : loadWasi;
  const ours = load(oursF);
  const theirs = load(theirsF);
  out[backend] = {};
  for (const p of POINTS) {
    const sel = POINTS.indexOf(p), n = ITERS[p];
    const stages = STAGES.map((st) => timeCall(ours.stage, [sel, st, n], n));
    const a = { ours: timeCall(ours.pathA, [sel, n], n), theirs: timeCall(theirs.pathA, [sel, n], n) };
    const b = { ours: timeCall(ours.pathB, [sel, n], n), theirs: timeCall(theirs.pathB, [sel, n], n) };
    out[backend][p] = { stages, pathA: a, pathB: b };
  }
}

if (AS_JSON) { console.log(JSON.stringify(out, null, 2)); process.exit(0); }

const f = (x) => x.toFixed(1);
for (const backend of ['wasm-gc', 'wasm']) {
  if (!out[backend]) continue;
  const label = backend === 'wasm-gc' ? 'wasm-gc' : 'wasm(WASI)';
  console.log(`## ${label}（R=${REPS}，µs/次，同进程一次实例化反复调用）`);
  console.log('');
  console.log('| 点 | 本库 编码+RS | +建矩阵/放置 | +8轮掩码评分 | +装配容器 | 本库合计 | moon-qrcode 合计 |');
  console.log('|----|------------:|-------------:|-------------:|----------:|---------:|-----------------:|');
  for (const p of POINTS) {
    const r = out[backend][p];
    const inc = [r.stages[0], r.stages[1] - r.stages[0], r.stages[2] - r.stages[1], r.stages[3] - r.stages[2]];
    console.log(`| ${p}H | ${inc.map(f).join(' | ')} | ${f(r.stages[3])} | ${f(r.pathA.theirs)} |`);
  }
  console.log('');
  console.log('| 点 | 本库 固定mask | 本库 自动择优 | 本库 择优溢价 | qrcode 固定mask | qrcode 自动择优 | qrcode 择优溢价 |');
  console.log('|----|-------------:|-------------:|-------------:|----------------:|----------------:|----------------:|');
  for (const p of POINTS) {
    const r = out[backend][p];
    console.log(`| ${p}H | ${f(r.pathB.ours)} | ${f(r.pathA.ours)} | ${f(r.pathA.ours - r.pathB.ours)} | ${f(r.pathB.theirs)} | ${f(r.pathA.theirs)} | ${f(r.pathA.theirs - r.pathB.theirs)} |`);
  }
  console.log('');
}
console.log('> 绝对微秒绑定宿主/工具链；只读同 run 内的增量与比值。复跑：`bash scripts/bench-ecosystem-probe.sh`。');
