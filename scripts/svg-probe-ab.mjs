#!/usr/bin/env node
// svg-probe 与参考侧 fast_qr 的对称 A/B：接口面 / 体积 / 产物可解码。
//
// 【为什么要「对称」】此前对比把 svg-probe 的 `-Oz` 产物与 fast_qr 的 **npm 原样**产物相比，
//   得出 −58.3%；但 fast_qr 侧若也过一遍 `-Oz` 是 70,898 B。同口径应为 **−57.7%**。
//   本脚本同时打印两口径，避免「我方优化过、对方没优化」的失真。
//
// 【用法】
//   npm pack fast_qr@0.13.0 && tar xzf fast_qr-0.13.0.tgz     # 取参考侧
//   npm i jsqr                                                 # 可选：真解码器回读
//   node scripts/svg-probe-ab.mjs <svg-probe.wasm> <fast_qr 包目录>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const [moonWasm, fastPkgDir] = process.argv.slice(2);
if (!moonWasm || !fastPkgDir) {
  console.error('用法: node scripts/svg-probe-ab.mjs <svg-probe.wasm> <fast_qr 包目录>');
  process.exit(2);
}
const gz = (b) => zlib.gzipSync(b, { level: 9 }).length;
const br = (b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const face = (f) => {
  const m = new WebAssembly.Module(fs.readFileSync(f));
  const im = {}; for (const i of WebAssembly.Module.imports(m)) (im[i.module] ||= []).push(i.name);
  return { ex: WebAssembly.Module.exports(m).map((e) => e.name), im };
};

const fastWasm = path.join(fastPkgDir, 'fast_qr_bg.wasm');
const rows = [
  ['fast_qr (npm 原样)', fs.readFileSync(fastWasm)],
  ['svg-probe (wasm-gc)', fs.readFileSync(moonWasm)],
];

console.log('=== 接口面（导出 / 导入）===');
for (const [n, f] of [['fast_qr', fastWasm], ['svg-probe', moonWasm]]) {
  const { ex, im } = face(f);
  console.log(`  ${n}: 导出 ${ex.length} 项 [${ex.slice(0, 6).join(', ')}${ex.length > 6 ? ' …' : ''}]`);
  for (const [m, ns] of Object.entries(im)) console.log(`          导入 ${m} × ${ns.length}`);
}

console.log('\n=== 体积（同时给「原样」与「同口径 -Oz」）===');
console.log('产物'.padEnd(24), 'raw'.padStart(8), 'gzip9'.padStart(8), 'brotli'.padStart(8));
for (const [n, b] of rows) console.log(n.padEnd(24), String(b.length).padStart(8), String(gz(b)).padStart(8), String(br(b)).padStart(8));

// 同口径：把 npm 那份也过 wasm-opt（若 PATH 中有 moon-wasm-opt / wasm-opt）
const opt = process.env.WASM_OPT || 'moon-wasm-opt';
let same = null;
try {
  const { execFileSync } = await import('node:child_process');
  const out = '/tmp/svg-probe-ab-fastq-oz.wasm';
  execFileSync(opt, ['-Oz', '--enable-bulk-memory', '--all-features', '--disable-custom-descriptors', fastWasm, '-o', out], { stdio: 'ignore' });
  same = fs.readFileSync(out);
} catch { /* 可选步骤 */ }

const rain = rows[1][1].length;
const cutRaw = (1 - rain / rows[0][1].length) * 100;
console.log(`\n  svg-probe 相对 fast_qr(原样): raw −${cutRaw.toFixed(1)}% | gzip −${(100 - (gz(rows[1][1]) / gz(rows[0][1])) * 100).toFixed(1)}% | brotli −${(100 - (br(rows[1][1]) / br(rows[0][1])) * 100).toFixed(1)}%`);
if (same) {
  console.log(`  svg-probe 相对 fast_qr(同口径 -Oz，${same.length} B): raw −${((1 - rain / same.length) * 100).toFixed(1)}%  ← 「都优化过」的公平口径`);
  console.log(`  两口径之差 ≈ ${(cutRaw - (1 - rain / same.length) * 100).toFixed(1)} 个百分点（勿只报前者）`);
}

// 产物一致性 + 可选真解码回读
console.log('\n=== 产物（同批输入）===');
const CASES = [
  'https://example.com/',
  'otpauth://totp/demo?secret=JBSWY3DPEHPK3PXP',
  'otpauth://totp/demo?secret=JBSWY3DPEHPK3PXP&issuer=chat_hub',
  'otpauth://totp/demo?secret=JBSWY3DPEHPK3PXP&issuer=chat_hub&algorithm=SHA1&digits=6&period=30',
  'otpauth://totp/zjh?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=chat_hub',
];
const mb = await WebAssembly.compile(fs.readFileSync(moonWasm), { builtins: ['js-string'] });
const imp = {}; for (const i of WebAssembly.Module.imports(new WebAssembly.Module(fs.readFileSync(moonWasm)))) if (!i.module.startsWith('wasm:')) (imp[i.module] ||= {})[i.name] = i.name;
const moonSvg = (await WebAssembly.instantiate(mb, imp)).exports.qr_svg;
const glue = await import(pathToFileURL(path.join(fastPkgDir, 'fast_qr.js')).href);
try { await glue.default(fs.readFileSync(fastWasm)); } catch { await glue.default({ module_or_path: fs.readFileSync(fastWasm) }); }
const fastSvg = (c) => glue.qr_svg(c, new glue.SvgOptions().module_color('#000000').background_color('#ffffff').shape(glue.Shape.Square).margin(4).ecl(glue.ECL.H));

let jsQR = null;
try { jsQR = createRequire(path.join(process.cwd(), 'noop.cjs'))('jsqr'); } catch { jsQR = null; }
function rasterize(svg) {
  const n = +/viewBox="0 0 (\d+) \1"/.exec(svg)[1];
  const d = /<path d="([^"]*)"/.exec(svg)[1];
  const grid = Array.from({ length: n }, () => new Array(n).fill(0));
  for (const m of d.matchAll(/M(\d+),(\d+)h1v1h-1/g)) grid[+m[2]][+m[1]] = 1;
  const s = 8, q = 4, size = (n + q * 2) * s;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (grid[y][x])
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      const p = (((y + q) * s + dy) * size + ((x + q) * s + dx)) * 4;
      data[p] = data[p + 1] = data[p + 2] = 0;
    }
  return { data, width: size, height: size };
}
console.log('内容'.padEnd(44), '解码  MoonBit   fast_qr   逐字节');
let pass = 0;
for (const c of CASES) {
  const a = moonSvg(c), b = fastSvg(c);
  let dec = '-';
  if (jsQR) { dec = jsQR(rasterize(a).data, rasterize(a).width, rasterize(a).height, { inversionAttempts: 'dontInvert' })?.data === c ? '✅' : '❌'; if (dec === '✅') pass++; }
  console.log(`${c.slice(0, 42).padEnd(44)} ${dec}  ${String(a.length).padStart(6)}  ${String(b.length).padStart(8)}   ${a === b ? '相同' : '不同'}`);
}
if (jsQR) console.log(`\n  jsQR 回读：${pass}/${CASES.length}（真解码器，非自证）`);
console.log(`  容量溢出（3000 B）→ ${JSON.stringify(moonSvg('a'.repeat(3000)))}（空串 ⇒ 现有 if(!svg) throw 分支复用）`);
console.log('  注：逐字节差异来自**掩码择优不同**（参考侧 npm 0.13.0 vs 本库移植的 0.14.0 语义），非缺陷；详见 §15.5');

function pathToFileURL(p) { return new URL(`file://${path.resolve(p)}`); }
