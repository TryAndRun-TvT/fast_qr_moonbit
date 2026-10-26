#!/usr/bin/env node
// svg-probe 双后端**内存行为**判据：上游服务（Cloudflare Worker / Node 长驻进程）能不能长期跑。
// 退出码 0 = 结论符合预期（wasm-gc 有上界、wasm(WASI) 无界）；1 = 行为变了需复核 §15.9.4。
//
// 【为什么会无界——机制（实测，不是推测）】
//   wasm(WASI) 下 MoonBit 的 `String` 是**线性内存里的对象**（8B 头 + UTF-16LE），
//   由 wasm 侧分配器管理；分配器按几何扩容（×2）向上升，**且导出面里没有任何回收入口**
//   （只有 `qr_svg` + `memory`）⇒ 宿主无法触发 wasm 堆回收 ⇒ 只增不减。
//   实测 2 万次调用吃到 ~1 GiB（17408 pages），单调不减。
//   wasm-gc 侧则相反：GC 堆由**引擎**（GC 提案）托管，rss 在一个区间内波动、有上界。
//
// 【处置】长驻宿主用 WASI 时必须周期性 `reload()` 重建 Instance（scripts/svg-probe-loader.mjs），
//   否则内存无界；wasm-gc 无此需求。
//
// 【用法】
//   node --expose-gc scripts/svg-probe-mem.mjs <wasm-gc 产物> <wasm(WASI) 产物> [每批次数]
import fs from 'node:fs';
import { loadWasmGc, loadWasmWasi } from './svg-probe-loader.mjs';

const [GC_FILE, WASI_FILE] = process.argv.slice(2);
const N = Number(process.argv[4] || 4000);
if (!GC_FILE || !WASI_FILE) {
  console.error('用法: node --expose-gc scripts/svg-probe-mem.mjs <wasm-gc 产物> <wasm(WASI) 产物> [每批次数]');
  process.exit(2);
}
const MB = (b) => Number((b / 1048576).toFixed(1));
const C = 'otpauth://totp/demo?secret=JBSWY3DPEHPK3PXP&issuer=chat_hub';
let fails = 0;
const ok = (cond, label, detail) => {
  if (!cond) fails++;
  console.log(`${cond ? '✅' : '❌'} ${label}${detail ? `\n     ${detail}` : ''}`);
};

// ---- wasm-gc：只见宿主 rss；GC 堆由引擎托管，应在区间内波动（有上界）----
console.log('=== wasm-gc：反复调用（同一实例）===');
{
  const r = await loadWasmGc(fs.readFileSync(GC_FILE));
  const rss = [];
  for (let b = 0; b < 5; b++) {
    for (let i = 0; i < N; i++) r.qr_svg(C);
    if (global.gc) global.gc();
    rss.push(MB(process.memoryUsage().rss));
  }
  console.log('    每批末 rss(MB):', rss.join(' → '));
  ok(rss[rss.length - 1] < rss[0] * 2.2, 'wasm-gc rss 有上界（未随调用数线性增长）',
    `末批 ${rss[rss.length - 1]}MB vs 首批 ${rss[0]}MB（阈值 2.2×）`);
}

// ---- wasm(WASI)：能直接读 wasm 线性内存 ⇒ 可给出**精确**的增长曲线 ----
console.log('\n=== wasm(WASI)：反复调用（同一实例，宿主侧零新分配）===');
let wasiUnbounded = null;
{
  const bytes = fs.readFileSync(WASI_FILE);
  const ex = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
  const mem = ex.memory, OFF = 1 << 17;
  mem.grow(Math.ceil((OFF + 8192) / 65536));   // 先把宿主固定槽位留出来
  const pass = (s) => {
    const ptr = OFF + 8;
    const u = [...s].map((c) => c.codePointAt(0));
    const dv = new DataView(mem.buffer);       // 每次现建：wasm 侧 grow 会 detach 旧 view
    dv.setInt32(ptr - 8, -32, true);
    dv.setInt32(ptr - 4, u.length, true);
    for (let i = 0; i < u.length; i++) dv.setUint16(ptr + i * 2, u[i], true);
    return ptr;
  };
  pass(C);
  const pages = [mem.buffer.byteLength / 65536];
  const marks = [];
  for (let i = 1; i <= N; i++) {
    ex.qr_svg(pass(C));
    const p = mem.buffer.byteLength / 65536;
    if (p !== pages[pages.length - 1]) { pages.push(p); marks.push([i, p]); }
  }
  console.log('    扩容点（第 N 次调用 → pages）:', marks.map(([i, p]) => `${i}→${p}`).join('  '));
  console.log(`    ${N} 次后 = ${pages[pages.length - 1]} pages = ${MB(pages[pages.length - 1] * 65536)}MiB`);
  const monotone = pages.every((p, i) => i === 0 || p >= pages[i - 1]);
  wasiUnbounded = monotone && pages[pages.length - 1] > 8 * pages[0];
  ok(wasiUnbounded, 'wasm(WASI) 的线性内存**单调不减**（分配器只向上扩容、无回收入口）',
    `起 ${pages[0]} pages → 末 ${pages[pages.length - 1]} pages；扩容 ${marks.length} 次，倍数≈2`);
  // 负向护栏：总量翻倍后内存必须也变多（否则说明「增长」结论失效，需复核口径）
  const before = pages[pages.length - 1];
  for (let i = 0; i < N * 4; i++) ex.qr_svg(pass(C));
  const after = mem.buffer.byteLength / 65536;
  ok(after > before, '负向自检：再跑 4× 次数，内存**继续变大**（结论不是采样噪声）',
    `${before} → ${after} pages`);
}

// ---- 缓解：周期性重建 Instance 把上界钉住 ----
console.log('\n=== wasm(WASI) 缓解：周期性 reload() 重建 Instance ===');
{
  const bytes = fs.readFileSync(WASI_FILE);
  let h = await loadWasmWasi(bytes);
  const rss = [];
  for (let b = 0; b < 5; b++) {
    for (let i = 0; i < 200; i++) h.qr_svg(C);
    h = await loadWasmWasi(bytes);                 // 重建
    if (global.gc) global.gc();
    rss.push(MB(process.memoryUsage().rss));
  }
  console.log('    每轮 reload 后 rss(MB):', rss.join(' → '));
  ok(rss[rss.length - 1] < rss[1] * 1.6, 'reload 策略下 rss 收敛到常数（上界可钉）',
    `末轮 ${rss[rss.length - 1]}MB vs 第 2 轮 ${rss[1]}MB`);
}

console.log(`\n结论: ${fails === 0 ? '内存行为符合 §15.9.4 的描述 ✅' : `${fails} 条不符 ❌（复核 docs/02-证据/04-宿主ABI与下游适配.md §3.4）`}`);
process.exit(fails === 0 ? 0 : 1);
