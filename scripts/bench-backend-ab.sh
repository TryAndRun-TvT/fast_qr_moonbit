#!/usr/bin/env bash
# 后端 A/B 入口：把**同一份源码**分别编成 `wasm`(WASI) 与 `wasm-gc` 产物，做体积 + 性能对比。
#
# 【这是什么】承接 ISSUE #93。**不含任何外部参照**（不是 vs fast_qr、也不是 vs moonqr）——
#   只回答「moon.mod 收缩为单后端 `wasm-gc` 这个决策，在体积/性能上换到了什么、代价是什么」。
#   结论与解释见 docs/02-证据/03-性能与体积.md §2（CLI 面）/ §3（宿主调用面）；
#   数字由本脚本 + scripts/backend-ab.mjs + scripts/backend-ab-host.mjs 产出。
#
# 【做法】`lib/`、`cmd/` **零改动**——`moon.mod` 自 ISSUE #95 起同时声明
#   `supported_targets = "+wasm-gc +wasm"`，故 `--target wasm-gc` / `--target wasm` 各编一轮即可。
#   WASI 产物仅存在于 /tmp，不入库。
#
# 【两条口径】本脚本依次跑两个驱动，回答两个不同问题：
#   1) `backend-ab.mjs`（CLI 面）：`cmd/bench` 导出面只有 `_start` + argv → 量「整程耗时」；
#   2) `backend-ab-host.mjs`（宿主调用面，ISSUE #95 新增）：`cmd/host-probe` 导出
#      `qr_generate(content, version)` → 量「一次实例化 + 反复带参调用」，这才是宿主真实形态。
#
# 【产物】各编 4 个探针（`cmd/bench` / `cmd/main` / `cmd/qr-min` / `cmd/host-probe`）
#   + 1 个 hello-only 地板探针（临时模块）。
#
# 用法:
#   bash scripts/bench-backend-ab.sh              # 全流程（构建 + 体积 + 性能）
#   R=15 bash scripts/bench-backend-ab.sh         # 指定性能轮次（默认 11）
#   bash scripts/bench-backend-ab.sh --no-build   # 跳过构建（/tmp 产物已就绪，只量测）
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
export PATH="$HOME/.moon/bin:$PATH"

ARTS="${BACKEND_AB_DIR:-/tmp/backend-ab}"
R="${R:-11}"
cd "$ROOT"

build_target() {
  local t="$1" tag="$2"
  # 两后端都已在 moon.mod 的 supported_targets 内（ISSUE #95 起 wasm 是受支持后端），
  # 故这里不再改 moon.mod——只需按 target 分别构建（`--target` 本身即选择后端）。
  rm -rf "_build/$t"
  moon build lib      --target "$t" --release >/dev/null
  moon build cmd/bench    --target "$t" --release >/dev/null
  moon build cmd/main     --target "$t" --release >/dev/null
  moon build cmd/qr-min   --target "$t" --release >/dev/null
  # host-probe：宿主调用面（foreign_library）；两后端分别导出，供 backend-ab-host.mjs 对比。
  moon build cmd/host-probe --target "$t" --release >/dev/null
  for p in bench main qr-min host-probe; do
    cp "_build/$t/release/build/cmd/$p/$p.wasm" "$ARTS/$p-$tag.wasm"
  done
  echo "  >>> $tag ($t) 产物就绪"
}

if [[ "${1:-}" != "--no-build" ]]; then
  mkdir -p "$ARTS"
  echo "=== [1/3] 构建 wasm(WASI) 产物 ==="
  build_target wasm wasi
  echo "=== [2/3] 构建 wasm-gc 产物 ==="
  build_target wasm-gc gc
  echo "=== [3/3] hello-only 地板探针（临时模块，不入库）==="
  HELLO="$ARTS/hello-probe"
  mkdir -p "$HELLO/cmd/hello"
  printf 'name = "tmp/backend_ab_hello"\n\nversion = "0.1.0"\n' > "$HELLO/moon.mod"
  echo 'pkgtype(kind: "executable")' > "$HELLO/cmd/hello/moon.pkg"
  printf '///|\nfn main {\n  println("hello")\n}\n' > "$HELLO/cmd/hello/main.mbt"
  for t in wasm wasm-gc; do
    ( cd "$HELLO" && rm -rf "_build/$t" && moon build cmd/hello --target "$t" --release >/dev/null )
    dest="$ARTS/hello-$t.wasm"
    [[ "$t" == "wasm" ]] && dest="$ARTS/hello-wasi.wasm"
    [[ "$t" == "wasm-gc" ]] && dest="$ARTS/hello-gc.wasm"
    cp "$HELLO/_build/$t/release/build/cmd/hello/hello.wasm" "$dest"
  done
fi

MOONRUN="${MOONRUN:-$(command -v moonrun || echo "$HOME/.moon/bin/moonrun")}"
MOON_WASM_OPT="${MOON_WASM_OPT:-$HOME/.moon/bin/moon-wasm-opt}"
echo ""
echo "=== CLI 面（cmd/bench，_start + argv）==="
node "$SCRIPT_DIR/backend-ab.mjs" --dir "$ARTS" --reps "$R" \
  --moonrun "$MOONRUN" --wasm-opt "$MOON_WASM_OPT"

echo ""
echo "=== 宿主调用面（cmd/host-probe，单实例反复带参调用）==="
node "$SCRIPT_DIR/backend-ab-host.mjs" --dir "$ARTS" --reps "$R"
