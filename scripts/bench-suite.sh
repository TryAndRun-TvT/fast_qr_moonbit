#!/usr/bin/env bash
# bench-suite.sh — 性能基准总编排：一条命令跑全口径。
#
# 【为什么要有它】七个基准脚本此前各自为政，跨口径对比要人工串跑——命令不在仓里，
#   下一次复跑就要靠考古（同款教训见 tiny-skia-path-moon 的 bench-compare.sh 头注）。
#   本脚本只做**编排**，不改任何计时段的内部逻辑；各段脚本自身仍是唯一口径。
#
# 【不进 gates.sh】性能不是正确性判据——门禁只红在「错」上，不红在「慢」上。
#
# 【跳过不是绿】缺件段打 ⏭ 并计入 SKIP——缺的那几方没有量，不得计成通过。
#   缺件 = 依赖不在场（cargo / fast_qr 产物）；段内运行失败 = 失败（不是跳过）。
#
# 【退出码纪律】`rc=$?` 必须紧跟被判的命令，不得经管道读取
#   （`moon test | tail` 会拿到 tail 的退出码——docs/01-规格/03 §5.6 实测教训）。
#
# 用法:
#   bash scripts/bench-suite.sh                  # 全段
#   STAGES="L1 ECOSYSTEM" bash scripts/bench-suite.sh   # 只跑指定段
#   R=5 bash scripts/bench-suite.sh              # R 透传给各段
#
# 段:
#   L1        层① 后端基准      scripts/bench.sh           （无条件可跑）
#   L2        层② vs fast_qr   scripts/bench-layer2.sh    （cargo / fast_qr 产物缺失→跳过）
#   ECOSYSTEM 生态横向          scripts/bench-ecosystem.sh （无条件可跑；拉包失败按段失败）
#   HOST      宿主调用面        scripts/bench-host.sh      （无条件可跑）
#   SIZE      体积对比          scripts/bench-size.sh      （cargo / fast_qr 产物缺失→跳过）
set -uo pipefail
export PATH="$HOME/.moon/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

DEFAULT_STAGES="L1 L2 ECOSYSTEM HOST SIZE"
STAGES="${STAGES:-$DEFAULT_STAGES}"
R="${R:-3}"

# ── 缺件判定：依赖不在场 = 跳过 �────────────────────────────────────────────
# L2/SIZE 依赖 fast_qr wasm 产物（rust 工具链构建）；产物目录约定见
# scripts/bench-layer2.sh 的 FAST_QR_WASM_DIR（默认 $HOME/.cache/fast_qr_wasm）。
stage_available() {
  case "$1" in
    L2)
      command -v cargo >/dev/null 2>&1 || return 1
      [[ -d "${FAST_QR_WASM_DIR:-$HOME/.cache/fast_qr_wasm}" ]] || return 1
      ;;
    SIZE)
      command -v cargo >/dev/null 2>&1 || return 1
      [[ -d "${FAST_QR_WASM_DIR:-$HOME/.cache/fast_qr_wasm}" ]] || return 1
      ;;
    *)
      return 0
      ;;
  esac
}

stage_script() {
  case "$1" in
    L1)        echo "scripts/bench.sh" ;;
    L2)        echo "scripts/bench-layer2.sh" ;;
    ECOSYSTEM) echo "scripts/bench-ecosystem.sh" ;;
    HOST)      echo "scripts/bench-host.sh" ;;
    SIZE)      echo "scripts/bench-size.sh" ;;
    *)         return 1 ;;
  esac
}

# ── 段名前置校验（全部未知段直接退出，不跑任何一段）─────────────────────────
for s in $STAGES; do
  if ! stage_script "$s" >/dev/null; then
    echo "!! 未知段: $s（可选段: $DEFAULT_STAGES）" >&2
    exit 2
  fi
done

echo "=== 性能基准总编排 bench-suite.sh ==="
echo "    段: $STAGES"
echo

passed=""
failed=""
skipped=""
SKIP=0

for stage in $STAGES; do
  script="$ROOT/$(stage_script "$stage")"
  log="/tmp/bench-suite-$stage.log"
  start="$(date +%s)"
  printf '[%s] ... ' "$stage"
  if ! stage_available "$stage"; then
    printf '⏭ 跳过（缺件：cargo 或 fast_qr 产物不在场——跳过不是绿，本段没有量）\n'
    skipped+="$stage "
    SKIP=$((SKIP + 1))
    continue
  fi
  R="$R" bash "$script" >"$log" 2>&1
  rc=$?
  if (( rc == 0 )); then
    printf '✅ (%.0fs, 日志 %s)\n' "$(($(date +%s) - start))" "$log"
    passed+="$stage "
  else
    printf '❌ rc=%s (%.0fs, 日志 %s)\n' "$rc" "$(($(date +%s) - start))" "$log"
    tail -8 "$log" | sed 's/^/       /'
    failed+="$stage "
  fi
done

echo
echo "=== 汇总 ==="
echo ">> 通过: $passed"
if (( SKIP > 0 )); then
  echo ">> ⏭ 跳过 $SKIP 段: $skipped——跳过不是绿：缺的那几方没有量，不得计成通过"
fi
if [[ -n "$failed" ]]; then
  echo ">> ❌ 失败: $failed"
  exit 1
fi
exit 0
