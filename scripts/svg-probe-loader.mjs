#!/usr/bin/env node
// 下游加载器：把 `cmd/svg-probe` 的**两个后端产物**包成同一个 `qr_svg(content) -> string`。
//
// 【为什么要有这个文件】ISSUE #102 的问题不是「能不能用」（能），而是
//   「wasm-gc / wasm(WASI) 分别要宿主做什么才叫无缝替换」。答案分散在两种搬运方式里，
//   本文件把它们收在一处，让「同一行调用」在两个后端上都成立——
//   也是 docs/02-证据/04-宿主ABI与下游适配.md §3 的可执行样本。
//
// 【wasm-gc】`String` = `stringref`，宿主 JS 字符串直传。
//   需要：compile 时开 `builtins: ["js-string"]`；为 `_` 命名空间做 `{name: name}` 自映射
//   （名字即内容 —— 给错值**不报错**、只产出错误 SVG，见 §15.8.2）。
//
// 【wasm(WASI)】`String` = 线性内存里的指针 `(i32) -> i32`。
//   需要：`export-memory-name` 导出的 memory；自建「8B 头 {i32 tag, i32 len} + UTF-16LE」缓冲区。
//   ⚠️ 实测 wasm 堆**只增不减**（几何扩容、无回收导出），长驻宿主须周期性 `reload()`
//   ——见 §15.9.4 的量测与 `scripts/svg-probe-mem.mjs` 的复现。

/** wasm-gc 侧：纯 `_` 自映射 + js-string builtins，无内存搬运。 */
export async function loadWasmGc(bytes) {
  const raw = new WebAssembly.Module(bytes);
  const imports = {};
  for (const i of WebAssembly.Module.imports(raw)) {
    if (i.module.startsWith('wasm:')) continue;        // wasm:js-string 是引擎 builtins
    (imports[i.module] ||= {})[i.name] = i.name;       // `_`：名字即内容
  }
  const mod = await WebAssembly.compile(bytes, { builtins: ['js-string'] });
  const ex = (await WebAssembly.instantiate(mod, imports)).exports;
  if (typeof ex.qr_svg !== 'function') throw new Error('wasm-gc 产物未导出 qr_svg');
  return { qr_svg: (content) => ex.qr_svg(content), reload: () => {}, backend: 'wasm-gc' };
}

/**
 * wasm(WASI) 侧：固定槽位缓冲 + 当次取走返回串。
 *
 * `reload()` 重建实例 —— **不是可选优化，是正确性要求**：
 *   实测该后端的 wasm 堆只增不减（分配器 ×2 几何扩容、导出面无回收入口），
 *   且返回值是线性内存里的**指针**，内存涨到 i32 寻址上界（4 GiB）后指针会溢出
 *   ⇒ 调用开始抛 `RangeError/WASM OOB`。`autoReloadAtCalls`（默认 2000）到点自动重建。
 */
export async function loadWasmWasi(bytes, { slotCount = 8, slotSize = 8192, offset = 1 << 17, autoReloadAtCalls = 2000 } = {}) {
  const src = bytes;
  const make = () => {
    const ex = new WebAssembly.Instance(new WebAssembly.Module(src), {}).exports;
    if (typeof ex.qr_svg !== 'function') throw new Error('wasm(WASI) 产物未导出 qr_svg（需 link.wasm.exports）');
    if (!(ex.memory instanceof WebAssembly.Memory)) throw new Error('wasm(WASI) 产物未导出 memory（需 link.wasm.export-memory-name）');
    // 必须先确保宿主槽位落在**已提交**的内存里：WASI 侧初始可能只有 1 page。
    const need = offset + slotCount * slotSize;
    if (ex.memory.buffer.byteLength < need) {
      ex.memory.grow(Math.ceil((need - ex.memory.buffer.byteLength) / 65536));
    }
    return ex;
  };
  let ex = make();
  let turn = 0;
  let calls = 0;
  const HEAD = 8;
  const qr_svg = (content) => {
    // 周期性重建（见上方说明）：把「只增不减的 wasm 堆」钉成常数上界。
    if (autoReloadAtCalls > 0 && ++calls > autoReloadAtCalls) { ex = make(); turn = 0; calls = 1; }
    const ptr = offset + (turn = (turn + 1) % slotCount) * slotSize + HEAD;
    const units = [...content].map((c) => c.codePointAt(0));
    // 写参数：DataView 必须**每次现建**——wasm 侧可能 grow，旧 view 会被 detach。
    const dvw = new DataView(ex.memory.buffer);
    dvw.setInt32(ptr - HEAD, -32, true);                // 宿主自建头：tag 用 -32（未初始化字面量）
    dvw.setInt32(ptr - HEAD + 4, units.length, true);   // 码元数
    for (let i = 0; i < units.length; i++) dvw.setUint16(ptr + i * 2, units[i], true);
    const ret = ex.qr_svg(ptr);                         // ← 返回的是**数据指针**
    // 读返回：同样现建 DataView（上面那次调用可能已 grow 过内存）。
    const dvr = new DataView(ex.memory.buffer);
    const n = dvr.getUint32(ret - 4, true);             // 头里的码元数
    if (n > 1 << 20) throw new Error(`返回长度异常 ${n}（ABI 漂移？）`);
    const chars = new Array(n);
    for (let i = 0; i < n; i++) chars[i] = dvr.getUint16(ret + i * 2, true);
    return String.fromCharCode.apply(null, chars);      // 当次立刻拷出，不跨调用持有
  };
  return {
    qr_svg,
    reload: () => { ex = make(); turn = 0; calls = 0; },
    backend: 'wasm(WASI)',
    /** 当前 wasm 线性内存页数（诊断用；宿主无法回收它，只能靠 reload 重建）。 */
    pages: () => ex.memory.buffer.byteLength / 65536,
  };
}

/** 按导出面自动选加载器——下游只关心「给我一个 qr_svg」。 */
export async function loadQrSvg(bytes, opts = {}) {
  const ex = WebAssembly.Module.exports(new WebAssembly.Module(bytes));
  if (!ex.some((e) => e.name === 'qr_svg')) throw new Error('产物未导出 qr_svg');
  return ex.some((e) => e.kind === 'memory' && e.name === 'memory')
    ? loadWasmWasi(bytes, opts)
    : loadWasmGc(bytes, opts);
}
