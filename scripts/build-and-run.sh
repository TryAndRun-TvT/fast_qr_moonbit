#!/usr/bin/env bash
# 后端回归：两个受支持后端（wasm-gc 主推 + wasm(WASI) 备选）。
#
# 【后端角色约定】：
#   - **wasm-gc = 主推/默认后端**（`moon.mod` 的 `preferred_target`，实际分发形态）→ 对外对比口径；
#   - **wasm(WASI) = 并列支持的备选**（宿主无 GC 提案时的落点）。
# 说明：js 后端已按项目决策移除；ISSIE #95 起 wasm 回到 supported_targets。
# 本脚本对**两个后端都要过**——这正是「后端只是表示差异、不改语义」的回归手段。
# 注意：不要加 native 阶段 —— 需系统 C 编译器，本镜像未安装。
# 模块根无包（方案 3 布局），构建需显式指定包：lib（库）+ cmd/main（CLI）+ cmd/qr-min（S9i 体积探针）。
#
# 语义护栏（S10 §6 T7-c）：cmd/qr-min 的 QR_MIN_CHECKSUM 与 cmd/bench 的 TOTAL_CHECKSUM
# 是「跨优化档/跨后端语义等价」的廉价指纹——同为真则实现未语义漂移。此处由「仅打印」升级为
# 「断言」：不匹配即 CI 失败（避免静默语义回归）。
#
# 用法: bash scripts/build-and-run.sh
set -euo pipefail
export PATH="$HOME/.moon/bin:$PATH"

EXPECT_QR_MIN_CHECKSUM=283   # cmd/qr-min 三基准点单次 build 校验总量（跨优化档恒定）
EXPECT_BENCH_TOTAL=123       # cmd/bench 单点 V03 3 次迭代的 TOTAL_CHECKSUM（同上）

for t in wasm-gc wasm; do
  echo "=== target: $t ==="
  moon build lib --target "$t" --release
  moon build cmd/main --target "$t" --release
  moon build cmd/qr-min --target "$t" --release
  moon run cmd/main --target "$t"
  moon test --target "$t"

  # T7-c：语义指纹断言
  qr_min_out="$(moon run cmd/qr-min --target "$t" --release)"
  qr_min_cs="$(sed -n 's/.*QR_MIN_CHECKSUM=\([0-9]*\).*/\1/p' <<<"$qr_min_out")"
  if [[ "$qr_min_cs" != "$EXPECT_QR_MIN_CHECKSUM" ]]; then
    echo "!! T7-c 失败：QR_MIN_CHECKSUM 期望 $EXPECT_QR_MIN_CHECKSUM，实际 ${qr_min_cs:-<无输出>}" >&2
    exit 1
  fi
  bench_out="$(moon run cmd/bench --target "$t" --release -- V03 3)"
  bench_cs="$(sed -n 's/.*TOTAL_CHECKSUM=\([0-9]*\).*/\1/p' <<<"$bench_out")"
  if [[ "$bench_cs" != "$EXPECT_BENCH_TOTAL" ]]; then
    echo "!! T7-c 失败：TOTAL_CHECKSUM 期望 $EXPECT_BENCH_TOTAL，实际 ${bench_cs:-<无输出>}" >&2
    exit 1
  fi
  echo ">> T7-c 语义指纹一致：QR_MIN_CHECKSUM=$qr_min_cs，TOTAL_CHECKSUM=$bench_cs"
done

# 下游入口探针（ISSUE #102）：cmd/svg-probe 仅 wasm-gc 有 foreign_library 导出配置，
# 故不进上面的双后端循环，单独构建一次防「新包静默腐化」。
echo "=== cmd/svg-probe（wasm-gc，下游 JS 入口）==="
moon build cmd/svg-probe --target wasm-gc --release
node -e 'const m=new WebAssembly.Module(require("fs").readFileSync(process.argv[1]));
  const ex=WebAssembly.Module.exports(m).map(e=>e.name);
  if (ex.length!==1||ex[0]!=="qr_svg") { console.error("!! svg-probe 导出面应为 [qr_svg]，实际", ex); process.exit(1); }
  const im=WebAssembly.Module.imports(m).filter(i=>i.module==="wasm:js-string"||i.module==="_");
  if (im.length!==WebAssembly.Module.imports(m).length) { console.error("!! svg-probe 出现预期外导入：", WebAssembly.Module.imports(m).map(i=>i.module)); process.exit(1); }
  console.log(">> svg-probe 接口面护栏通过：导出 [qr_svg]，导入仅 wasm:js-string + `_`（"+WebAssembly.Module.imports(m).length+" 条）");
' _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm
