// perf/node-runner.mjs —— 性能计时的**共享 Node 驱动**（唯一宿主）。
//
// 【口径（2026-11-19，docs/02-证据/03-性能与体积.md §1）】全部性能计时只经
//   Node.js 直调 wasm-gc/wasm 产物（`WebAssembly.Instance` + `performance.now`），
//   moonrun 宿主退役——所有口径从此共用同一把尺。
//
// 提供两件原语：
//   1. `GcBenchHost`：wasm-gc 产物的最小宿主 shim（`spectest.print_char` stdout 捕获 +
//      `__moonbit_fs_unstable` argv FFI），使 `_start` 形态的命令产物（如 `cmd/bench`）
//      可在 Node 内带参运行；
//   2. `bestMs(reps, fn)`：同一把尺下的 R 次取最小（剔冷启动，D15 口径）。
//
// 协议来源：`moonbitlang/core` 的 `env/env_wasm.mbt`（`#external` 绑定）——
//   args_get() -> XExternStringArray（不透明句柄，guest 只透传）；
//   数组以哨兵字符串 `ffi_end_of_/string_array` 结束（与官方 runner 同约定）。
// 句柄用宿主侧自增整数 + Map 承载，不涉及 guest 内存。

import fs from 'node:fs';

export const END_OF_STRING_ARRAY = 'ffi_end_of_/string_array';

export class GcBenchHost {
  constructor(file) {
    this.buf = fs.readFileSync(file);
    this.mod = new WebAssembly.Module(this.buf); // 预热编译一次（不含在计时内）
  }
  /// 跑一次 `_start`（新建 Instance，与 runner 同形），返回 stdout。
  run(argv) {
    const strings = ['bench', ...argv, END_OF_STRING_ARRAY];
    let out = '';
    let next = 1;
    const table = new Map();
    const H = (o) => {
      const h = next++;
      table.set(h, o);
      return h;
    };
    const imports = {
      spectest: {
        print_char: (c) => {
          out += String.fromCodePoint(c);
        },
      },
      __moonbit_fs_unstable: {
        args_get: () => H(strings),
        begin_read_string_array: (sa) => H({ arr: table.get(sa), i: 0 }),
        string_array_read_string: (h) => {
          const st = table.get(h);
          return H(st.arr[st.i++] ?? END_OF_STRING_ARRAY);
        },
        begin_read_string: (s) => H({ s: table.get(s), i: 0 }),
        string_read_char: (h) => {
          const st = table.get(h);
          // 以码点推进（与 runner 的 codepoint 语义一致）；-1 表示结束。
          return st.i < st.s.length ? st.s.codePointAt(st.i++) : -1;
        },
        finish_read_string: (h) => table.delete(h),
        finish_read_string_array: (h) => table.delete(h),
      },
    };
    const inst = new WebAssembly.Instance(this.mod, imports);
    inst.exports._start();
    return out;
  }
}

/// R 次取最小的通用计时：`fn()` 内部完成一整批工作，返回任意可观测结果（防裁剪）。
export function bestMs(reps, fn) {
  let best = Infinity;
  let result = null;
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    const out = fn();
    const d = performance.now() - t0;
    if (d < best) best = d;
    result = out;
  }
  return { bestMs: best, result };
}
