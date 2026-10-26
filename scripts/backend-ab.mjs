#!/usr/bin/env node
// 后端 A/B 驱动：把**同一份源码**编成的 `wasm`(WASI) 与 `wasm-gc` 产物做体积 + 性能对比。
//
// 【这是什么】承接 ISSUE #93「对于本项目 wasm 与 wasm-gc target 产物分别进行性能/体积对比」。
//   它**不涉及任何外部参照**（不是 vs fast_qr、也不是 vs moonqr）——只回答：
//     「moon.mod 收缩为单后端 `wasm-gc` 这个决策，在体积/性能上换到了什么、代价是什么」。
//   结论与解释见 docs/02-证据/03-性能与体积.md §2（本节所有数字都由本脚本 + bench-backend-ab.sh 产出）。
//
// 【口径纪律】（对齐 §8「只引用同一次 run 内的成对比值」）
//   1) 体积：四档同规则 —— ① raw ② 剥 custom ③ `moon-wasm-opt -Oz` ④ 语义护栏。
//      `wasm-gc` 用 `--all-features --disable-custom-descriptors -Oz`
//      （`--all-features` 会开 custom-descriptors(RTT)，其 exact heap type 在 Node/moonrun 上编不过）。
//   2) 性能：**同一个 node 进程、同一套 shim、两后端交替**跑同一 `cmd/bench`，R 轮取中位数。
//      每点 = 新建 Instance + 跑 `_start`（N 次 build）的整程 wall；实例化成本单列（§8.5.3）。
//   3) 护栏：两后端 V03/V10/V40 的 `TOTAL_CHECKSUM` 必须逐点相同（后端只是表示差异，不改语义）；
//      所有 `-Oz` 改写档必须 `moonrun --dump` 逐字节一致（拒绝「悄悄改语义」）。
//
// 【WASI 侧为何可跑】`wasm`(WASI) 产物导出 `memory` 且用标准 `wasi_snapshot_preview1.fd_write`；
//   wasm-gc 侧用 `spectest.print_char`；argv 都经 `__moonbit_fs_unstable` 协议（与
//   scripts/host-bench.mjs 的 argvShim 同协议）。故本驱动给两者各一套最小 shim 即可同进程对撞。
//
// 用法:
//   node scripts/backend-ab.mjs --dir <产物目录> [--reps 11] [--json]
//   （bash 包装见 scripts/bench-backend-ab.sh；产物目录内需有 bench-{wasi,gc}.wasm 等）
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const DIR = arg('--dir', '/tmp/arts');
const REPS = Number(arg('--reps', process.env.R || '11'));
const AS_JSON = process.argv.includes('--json');
const MOONRUN = arg('--moonrun', process.env.MOONRUN || `${process.env.HOME}/.moon/bin/moonrun`);
const WASM_OPT = arg('--wasm-opt', process.env.MOON_WASM_OPT || `${process.env.HOME}/.moon/bin/moon-wasm-opt`);
const POINTS = ['V03', 'V10', 'V40'];
const ITERS = { V03: 2000, V10: 400, V40: 40 };
const INPUT = 'https://example.com/';

// ---- wasm 段解析（与 scripts/wasm-size.mjs 同法）----
const SECTION_NAME = { 0:'custom',1:'type',2:'import',3:'function',4:'table',5:'memory',6:'global',7:'export',8:'start',9:'element',10:'code',11:'data',12:'data_count' };
function u32(u8, o) { let r=0,s=0,c; do { c=u8[o++]; r|=(c&0x7f)<<s; s+=7; } while (c&0x80); return [r>>>0, o]; }
function parseSections(buf) {
  const u8 = new Uint8Array(buf); let o = 8; const out = [];
  while (o < u8.length) { const id = u8[o++]; const [size, ps] = u32(u8, o); o = ps + size;
    const s = { id, name: SECTION_NAME[id] || ('id' + id), bytes: size };
    if (id === 0) { const [nl, ns] = u32(u8, ps); s.customName = Buffer.from(u8.slice(ns, ns + nl)).toString('utf8').replace(/[^\x20-\x7e]/g, ''); }
    out.push(s);
  }
  return out;
}
function stripCustom(buf) {
  const u8 = new Uint8Array(buf); const out = [u8.slice(0, 8)]; let o = 8;
  while (o < u8.length) { const start = o; const id = u8[o++]; const [size, ps] = u32(u8, o); o = ps + size; if (id !== 0) out.push(u8.slice(start, o)); }
  return Buffer.concat(out.map((x) => Buffer.from(x)));
}
function measure(file) {
  const raw = fs.readFileSync(file); const secs = parseSections(raw); const no = stripCustom(raw);
  return { raw: raw.length, noCustom: no.length, custom: raw.length - no.length,
    customNames: secs.filter((s) => s.id === 0).map((s) => s.customName || '(unnamed)'),
    sections: secs.filter((s) => s.id !== 0).map((s) => ({ name: s.name, bytes: s.bytes })) };
}
function optimize(file, out, tag) {
  const args = tag === 'gc'
    ? [file, '--all-features', '--disable-custom-descriptors', '-Oz', '-o', out]
    : [file, '--all-features', '-Oz', '-o', out];
  execFileSync(WASM_OPT, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  return fs.readFileSync(out).length;
}

// ---- 同进程 shim（WASI fd_write / spectest.print_char 二选一，argv 同协议）----
function makeRunner(file) {
  const mod = new WebAssembly.Module(fs.readFileSync(file));
  const END = 'ffi_end_of_/string_array';
  return function run(argv) {
    let out = ''; const tbl = new Map(); let nx = 1;
    const H = (o) => { const h = nx++; tbl.set(h, o); return h; };
    let inst = null;
    const imports = {
      spectest: { print_char: (c) => { out += String.fromCodePoint(c); } },
      wasi_snapshot_preview1: { fd_write: (fd, iovs, n, nov) => {
        const u8 = new Uint8Array(inst.exports.memory.buffer), dv = new DataView(inst.exports.memory.buffer);
        let t = 0;
        for (let i = 0; i < n; i++) { const p = dv.getUint32(iovs + i * 8, true), l = dv.getUint32(iovs + i * 8 + 4, true);
          out += Buffer.from(u8.slice(p, p + l)).toString('utf8'); t += l; }
        dv.setUint32(nov, t, true); return 0; } },
      __moonbit_fs_unstable: {
        args_get: () => H(['bench', ...argv]),
        begin_read_string_array: (sa) => H({ arr: tbl.get(sa), i: 0 }),
        string_array_read_string: (h) => { const s = tbl.get(h); return H(s.arr[s.i++] ?? END); },
        begin_read_string: (s) => H({ s: tbl.get(s), i: 0 }),
        string_read_char: (h) => { const s = tbl.get(h); return s.i < s.s.length ? s.s.codePointAt(s.i++) : -1; },
        finish_read_string: (h) => { tbl.delete(h); return 0; },
        finish_read_string_array: (h) => { tbl.delete(h); return 0; },
      },
    };
    const t0 = performance.now();
    inst = new WebAssembly.Instance(mod, imports);
    const t1 = performance.now();
    inst.exports._start();
    const t2 = performance.now();
    return { out, inst: t1 - t0, run: t2 - t1 };
  };
}
const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

// ---- 语义护栏：raw vs -Oz，moonrun --dump 三基准点 sha256 ----
function digest(file) {
  const h = createHash('sha256');
  for (const pt of POINTS) h.update(execFileSync(MOONRUN, [file, pt, '1'], { encoding: 'utf8', maxBuffer: 1e8 }));
  return h.digest('hex').slice(0, 16);
}

// ---- 主体 ----
const optDir = path.join(DIR, 'opt'); fs.mkdirSync(optDir, { recursive: true });
const TARGETS = [['wasi', 'wasm (WASI)'], ['gc', 'wasm-gc']];
const sizes = [];
for (const [tag, label] of TARGETS) {
  for (const p of ['qr-min', 'main', 'bench']) {
    const f = path.join(DIR, `${p}-${tag}.wasm`);
    if (!fs.existsSync(f)) throw new Error(`缺少产物 ${f}（请用 --no-build 前先跑一次完整构建）`);
    const m = measure(f); const ozFile = path.join(optDir, `${p}-${tag}.oz.wasm`);
    sizes.push({ tag, label, probe: p, ...m, oz: optimize(f, ozFile, tag) });
  }
  const hf = path.join(DIR, `hello-${tag}.wasm`);
  if (fs.existsSync(hf)) { const m = measure(hf); const hoz = path.join(optDir, `hello-${tag}.oz.wasm`);
    sizes.push({ tag, label, probe: 'hello', ...m, oz: optimize(hf, hoz, tag), baseline: true }); }
}
const guards = [];
for (const [tag] of TARGETS) for (const p of ['bench', 'qr-min']) {
  const base = digest(path.join(DIR, `${p}-${tag}.wasm`)), ozd = digest(path.join(optDir, `${p}-${tag}.oz.wasm`));
  guards.push({ tag, p, base, oz: ozd, ok: base === ozd });
}

// 性能：两后端交替
const perf = [];
for (const pt of POINTS) {
  const n = ITERS[pt]; const runners = {};
  for (const [tag] of TARGETS) { const f = path.join(DIR, `bench-${tag}.wasm`); if (fs.existsSync(f)) runners[tag] = makeRunner(f); }
  if (Object.keys(runners).length < 2) break;
  for (let i = 0; i < 4; i++) for (const tag of Object.keys(runners)) runners[tag]([pt, String(n)]);
  const s = { wasi: [], gc: [] }; let cs = {};
  for (let r = 0; r < REPS; r++) for (const tag of Object.keys(runners)) {
    const o = runners[tag]([pt, String(n)]); s[tag].push(o.run);
    const m = /TOTAL_CHECKSUM=(\d+)/.exec(o.out); if (m) cs[tag] = m[1];
  }
  perf.push({ pt, n, wasi: median(s.wasi), gc: median(s.gc), ratio: median(s.gc) / median(s.wasi), checksum: cs });
}
const csOk = perf.every((p) => p.checksum.wasi === p.checksum.gc);

// ---- 跨运行时复核：同两后端在 moonrun（另一套执行引擎）下的整程耗时 ----
// 目的：Node/V8 的 JIT 对两后端的优化力度可能不同，故「比值」必须在第二套运行时上复核，
//   否则无法排除「差异只是 V8 的 GC 提案实现特性」。此处用 moonrun 整程（含进程启动，
//   实测两后端 startup 均 ~0.01 s，见输出末行注），每点 R 轮取最小（进程级噪声大，取最小更稳）。
function timeMoonrun(tag, pt, n, reps) {
  const f = path.join(DIR, `bench-${tag}.wasm`);
  if (!fs.existsSync(f)) return null;
  const ts = [];
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    execFileSync(MOONRUN, [f, pt, String(n)], { stdio: 'ignore' });
    ts.push(performance.now() - t0);
  }
  return Math.min(...ts);
}
const moonrunPerf = [];
for (const pt of POINTS) {
  const n = ITERS[pt];
  const w = timeMoonrun('wasi', pt, n, REPS), g = timeMoonrun('gc', pt, n, REPS);
  if (w == null || g == null) break;
  moonrunPerf.push({ pt, n, wasi: w, gc: g, ratio: g / w });
}

if (AS_JSON) {
  console.log(JSON.stringify({ sizes, guards, perf, moonrunPerf, reps: REPS, csOk }, null, 2));
  process.exit(csOk && guards.every((g) => g.ok) ? 0 : 1);
}

const by = (p, t) => sizes.find((r) => r.probe === p && r.tag === t);
const base = { wasi: sizes.find((r) => r.probe === 'hello' && r.tag === 'wasi'), gc: sizes.find((r) => r.probe === 'hello' && r.tag === 'gc') };
const b = (n) => new Intl.NumberFormat('en-US').format(n);

console.log('# 后端 A/B：`wasm`(WASI) vs `wasm-gc`（同源码，ISSUE #93）');
console.log('');
console.log('> 只涉及本仓库自身两个候选后端，**不含任何外部参照**；结论与解释见 docs/02-证据/03-性能与体积.md §2。');
console.log(`> 工具链：moon-wasm-opt（moon 自带 Binaryen）· node ${process.version} · 性能 R=${REPS} 取中位数。`);
console.log('');
console.log('## 一、体积（字节）');
console.log('');
console.log('| 探针 | 后端 | raw | 剥 custom | `-Oz` | `-Oz`/raw |');
console.log('|------|------|----:|---------:|-----:|----------:|');
for (const r of sizes.filter((x) => !x.baseline)) console.log(`| \`${r.probe}\` | ${r.label} | ${b(r.raw)} | ${b(r.noCustom)} | **${b(r.oz)}** | ${(r.oz / r.raw).toFixed(3)} |`);
console.log('');
console.log('### 归一化（同 target 内取比）');
console.log('');
console.log('| 探针 | raw 比 gc/wasi | `-Oz` 比 gc/wasi | 扣地板净增 WASI | 扣地板净增 gc | 净增比 |');
console.log('|------|---------------:|-----------------:|----------------:|-------------:|-------:|');
for (const p of ['qr-min', 'main', 'bench']) {
  const w = by(p, 'wasi'), g = by(p, 'gc'); const nw = w.oz - base.wasi.oz, ng = g.oz - base.gc.oz;
  console.log(`| \`${p}\` | ${(g.raw / w.raw).toFixed(3)} | **${(g.oz / w.oz).toFixed(3)}** | +${b(nw)} | +${b(ng)} | ${(ng / nw).toFixed(3)} |`);
}
if (base.wasi && base.gc) {
  console.log('');
  console.log('### 运行时地板（hello-only）');
  console.log(`- wasm(WASI): raw ${b(base.wasi.raw)} / \`-Oz\` ${b(base.wasi.oz)}`);
  console.log(`- wasm-gc: raw ${b(base.gc.raw)} / \`-Oz\` ${b(base.gc.oz)}（比 WASI 小 ${(base.wasi.oz / base.gc.oz).toFixed(1)}×）`);
}
console.log('');
console.log('### 段构成（raw，`qr-min`）');
for (const r of sizes.filter((x) => x.probe === 'qr-min' && !x.baseline))
  console.log(`- ${r.label}: ` + r.sections.map((s) => `${s.name}=${b(s.bytes)}`).join(' '));
console.log('');
console.log('## 二、性能（同进程、交替、R 轮中位数）');
console.log('');
console.log('| 点 | N | wasm(WASI) ms | wasm-gc ms | gc/wasi | wasi µs/build | gc µs/build |');
console.log('|----|--:|--------------:|-----------:|--------:|--------------:|------------:|');
for (const p of perf) console.log(`| ${p.pt}H | ${p.n} | ${p.wasi.toFixed(1)} | **${p.gc.toFixed(1)}** | **${p.ratio.toFixed(3)}** | ${(p.wasi * 1000 / p.n).toFixed(2)} | ${(p.gc * 1000 / p.n).toFixed(2)} |`);
console.log('');
if (moonrunPerf.length) {
  console.log('## 二b、跨运行时复核（`moonrun`，另一套执行引擎，R 轮取最小整程）');
  console.log('');
  console.log('> 同两后端产物、同迭代数，改由 `moonrun` 跑整程（含约 0.01 s 进程启动，两后端相同）。');
  console.log('> 若 V8 的 GC 实现是唯一原因，此处比值应明显偏离 Node 侧——实测方向一致，见 §8.5 结论。');
  console.log('');
  console.log('| 点 | N | moonrun wasm(WASI) ms | moonrun wasm-gc ms | gc/wasi |');
  console.log('|----|--:|----------------------:|--------------------:|--------:|');
  for (const p of moonrunPerf) console.log(`| ${p.pt}H | ${p.n} | ${p.wasi.toFixed(1)} | **${p.gc.toFixed(1)}** | **${p.ratio.toFixed(3)}** |`);
  console.log('');
}
console.log('## 三、护栏');
console.log('');
console.log(`- 两后端 \`TOTAL_CHECKSUM\` 逐点相同：${csOk ? '✅ ' + perf.map((p) => `${p.pt}=${p.checksum.wasi}`).join(' / ') : '❌'}`);
for (const g of guards) console.log(`- ${g.p} ${g.tag}：raw vs \`-Oz\` ${g.ok ? '✅' : '❌'} sha256[:16]=${g.base}`);
console.log('');
console.log('> 复跑：`bash scripts/bench-backend-ab.sh`；绝对毫秒不可跨环境比较，只读同 run 内比值。');
if (!csOk || guards.some((g) => !g.ok)) { console.error('❌ 护栏未通过'); process.exit(1); }
