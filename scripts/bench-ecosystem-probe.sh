#!/usr/bin/env bash
# 生态横向对比的**分阶段探针**：把 §4「生态横向」的总量差归因到管线各层。
#
# 【回答什么问题】
#   §4「生态横向」的表只说「V03 时 moon-qrcode 是本库的 0.66×，V40 时是本库的 1.91×」。
#   本脚本回答**为什么**：差异落在编码、RS 交织、建矩阵/放置、掩码择优、装配，哪一层？
#   以及 moon-qrcode 的领先是不是「少做了活」（路径开关 A/B 差分即为答案）。
#
# 【同口径】复用 bench-ecosystem.sh 的模块骨架（`/tmp/ecosystem-bench/work`）与两套加载器，
#   只把驱动模板换成 `bench-ecosystem-probe.mbt.tmpl`，导出面换成
#   `stage(sel, stage, iters)` / `pathA` / `pathB`。
#
# 【本库探针入口为什么临时拷进 lib/】
#   阶段切换要直接调 `@data_encoding` / `@reedsolomon` / `@matrix`，而 `internal/*` 对包外不可见。
#   探针入口（`scripts/bench-ecosystem-probe-lib.mbt`）以**同包身份**落进 `lib/` 才能直达，
#   且**不修改任何生产代码**；构建结束（含失败）由 trap 删除。
#
# 用法:
#   bash scripts/bench-ecosystem-probe.sh          # 取包 + 构建 + 计时（R=9）
#   R=5 bash scripts/bench-ecosystem-probe.sh
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
export PATH="$HOME/.moon/bin:$PATH"

DIR="${ECOSYSTEM_BENCH_DIR:-/tmp/ecosystem-bench}"
R="${R:-9}"
WORK="$DIR/work"
TMPL="$SCRIPT_DIR/bench-ecosystem-probe.mbt.tmpl"
IMPL="$SCRIPT_DIR/bench-ecosystem-probe-impl"
PROBE_LIB="$SCRIPT_DIR/bench-ecosystem-probe-lib.mbt"
PROBE_DEST="$ROOT/lib/probe_entry_tmp.mbt"

[[ -d "$WORK" ]] || { echo "❌ 缺少对比模块 $WORK：先跑 bash scripts/bench-ecosystem.sh" >&2; exit 1; }
[[ -f "$PROBE_LIB" ]] || { echo "❌ 缺少探针入口 $PROBE_LIB" >&2; exit 1; }

cleanup() { rm -f "$PROBE_DEST"; }
trap cleanup EXIT INT TERM

gen() {
  local slug="$1" imports="$2" body="$3"
  local d="$WORK/cmd/probe_$slug"
  mkdir -p "$d"
  python3 - "$TMPL" "$body" "$imports" "$d" <<'PY'
import sys, re, pathlib
tmpl, body_file, imports, out = sys.argv[1:5]
body = re.sub(r'(?ms)^import \{.*?\}\n', '', pathlib.Path(body_file).read_text()).rstrip()
src = pathlib.Path(tmpl).read_text().replace('//@PROBE@', body)
pathlib.Path(out, 'main.mbt').write_text(src)
pathlib.Path(out, 'moon.pkg').write_text(f'''pkgtype(kind: "executable")

{imports.rstrip()}

options(
  link: {{
    "wasm-gc": {{ "exports": [ "stage", "pathA", "pathB" ] }},
    "wasm": {{ "exports": [ "stage", "pathA", "pathB" ] }},
  }},
)
''')
PY
}

echo "=== [1/3] 生成探针驱动（本库阶段体临时并入 lib/）==="
cp "$PROBE_LIB" "$PROBE_DEST"
# 本库的 internal 子包在探针体里被直接调用，需在读探针体的包上声明；
# 阶段体位于 lib/ 包内，因此**不需要**在这里额外声明（保持公共面不变）。
gen our_lib 'import {
  "TryAndRun-TvT/fast_qr_moonbit/lib",
}' "$IMPL/our_lib.mbt"
gen allenli178_moonqrcode 'import {
  "allenli178/moon-qrcode/core",
}' "$IMPL/allenli178_moonqrcode.mbt"
echo "  >>> 驱动就绪"

echo "=== [2/3] 双后端构建 ==="
# 产物名 = 包名（目录名），不取决于构建器内部目录层级：
# 工作区成员的产物落在 `_build/<t>/release/build/<module>/cmd/<pkg>/<pkg>.wasm`，
# 但也可能是 `.../<pkg>/main/main.wasm`（工具链版本差异）——直接用 find 定名，避免写死路径。
artifact_of() {
  local t="$1" slug="$2"
  find "$WORK/_build/$t/release/build" -type f -path "*cmd/probe_$slug/*" -name "*.wasm" \
    -printf '%s %p\n' 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2-
}
mkdir -p "$DIR/artifacts"
for slug in our_lib allenli178_moonqrcode; do
  for t in wasm-gc wasm; do
    ( cd "$WORK" && moon build "cmd/probe_$slug" --target "$t" --release >/dev/null 2>&1 ) \
      || { echo "  ⚠️ probe_$slug/$t 构建失败" >&2; exit 1; }
    cp "$(artifact_of "$t" "$slug")" "$DIR/artifacts/probe_$slug.$t.wasm"
  done
  echo "  >>> probe_$slug 构建完成"
done
# 构建完即撤掉 lib/ 里的临时探针（后续计时不再需要它）
cleanup
trap - EXIT INT TERM

echo "=== [3/3] 计时（同进程交替，R=$R）==="
node "$SCRIPT_DIR/bench-ecosystem-probe-mbt.mjs" --dir "$DIR" --reps "$R" "$@"
