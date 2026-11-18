#!/usr/bin/env bash
# S9 性能三基准点 **层① 后端基准**脚本（wasm-gc）。
#
# 【后端角色约定】：
#   - wasm-gc = 主推/默认后端（moon.mod 的 preferred_target，实际分发形态）→ **对外对比口径**。
#   本脚本是对默认后端 wasm-gc 的基准（对齐层② 的默认口径），**不是** vs fast_qr 对比：
#   层②「vs fast_qr-wasm32」见 scripts/bench-layer2.sh，
#   见 docs/02-证据/03-性能与体积.md §1.1。
#
# 计时口径（D15）：`cmd/bench` 内部**不内置纳秒钟**，只稳定跑完指定点 N 次 build 并输出
#   可观测校验总量；真正耗时由 Node 直调 wasm-gc 产物（`scripts/perf/bench-node.mjs`：
#   同一 Node 进程内新建 Instance + `_start` 跑 N 次整批，`performance.now` 包整批），
#   R 次取最小剔除冷启动；同时解析每点 TOTAL_CHECKSUM 做跨版本结果互证。
#   ⚠️ moonrun 宿主已退役（2026-11-19）：计时只经 Node 直调 wasm-gc/wasm。
#
# 用法:
#   bash scripts/bench.sh                # 跑 wasm-gc × 三基准点，默认 R=3
#   R=5 bash scripts/bench.sh            # 指定重复次数
#
# 交叉引用：层②（vs fast_qr）scripts/bench-layer2.sh + docs/02-证据/03-性能与体积.md §1.1；
#   体积 scripts/bench-size.sh + docs/02-证据/S9i-纯库调用体积探针与库实际体积.md。
set -uo pipefail
export PATH="$HOME/.moon/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

R="${R:-3}"

moon build cmd/bench --release --target wasm-gc || exit $?
WASM="$(find _build -path '*cmd/bench*' -name 'bench.wasm' | head -1)"
if [[ -z "$WASM" ]]; then
  echo '!! cmd/bench wasm 产物未找到（moon build 输出见上）' >&2
  exit 1
fi

echo "# S9 三基准点基准（input=https://example.com/, ecl=H, auto-mask，后端=wasm-gc）"
echo "> 宿主计时口径：Node 直调 wasm-gc（同一 Node 进程内新建 Instance + \`_start\` 跑 N 次整批，"
echo "> \`performance.now\` 包整批），R=$R 次取最小（剔冷启动）；量级供选型/对比。"
echo "> TOTAL_CHECKSUM 相同 = 跨版本结果互证（同源码语义一致）。"
echo ""
node "$SCRIPT_DIR/perf/bench-node.mjs" --wasm "$WASM" --reps "$R"
echo ""
echo "### 层③ native 注记（可选，需具 C 工具链 + fast_qr 环境）"
echo "MoonBit native 与 fast_qr native 对比仅为方法学/量级参考（注明 32 位 wasm 形态 vs 64 位 native 差异），非主口径。"
echo ""
echo "### 层②（vs fast_qr-wasm32）已独立实现，不在本脚本内"
echo "本脚本只做层① 后端基准；层② 见 bash scripts/bench-layer2.sh，"
echo "详见 docs/02-证据/03-性能与体积.md §1.1。"
