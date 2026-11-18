#!/usr/bin/env bash
# 生态横向性能框架：把 mooncakes 上已收录的 QR 生成库与本仓库拉到**同一口径**下对比。
#
# 【回答什么问题】
#   「同为 MoonBit 写的 QR 生成库，在同一个 wasm 宿主里、同一输入/ECL/版本下，
#     单次生成差多少倍？两个后端（wasm-gc / wasm）各自的排序是否一致？」
#   不是与 fast_qr（Rust）对比——那是 §8.1 的「层②」/宿主调用面口径。
#
# 【同口径的三个支点】
#   ① **同驱动**：所有库都编同一个模板（只替换 `build_once`），导出 `run(sel, iters)`；
#      迭代循环、消费口径、导出面由框架统一。每个实现装两个壳：`bench`（导出 run，计时用）
#      与 `bench-min`（纯库调用，量体积），同一份驱动体、只有导出面不同。
#   ② **同宿主**：同一 Node 进程内交替调用，一次实例化 + 反复调用；R 轮取中位。
#      wasm-gc 走 `js-string` builtins，wasm(WASI) 走线性内存 UTF-16LE 指针（§8.6 实测 ABI）。
#      本驱动的输入是**模块内常量**，故两后端的传参路径差异不进入计时。
#   ③ **同参数**：输入 `https://example.com/`（20B）、ECL H、强制版本 V03/V10/V40、mask 自动择优。
#      做不到这三项的库照样收录，但 note 里写明偏差（见 scripts/ecosystem-pins.sh）。
#
# 【不污染本模块】对比模块落在 `${ECOSYSTEM_BENCH_DIR:-/tmp/ecosystem-bench}`，**不入库**；
#   本仓库以 `moon.work` 工作区成员身份加入（`moon.mod` 一行不改）。
#   ⚠️ 模板必须**不带 moon.pkg**：带 pkg 的目录会被本模块的 `moon check` 当真包扫进去而砸红门禁
#   （`options(exclude:…)` 在 moon 0.1.20261023 上只影响发布归档，不影响包发现）。
#
# 用法:
#   bash scripts/bench-ecosystem.sh              # 全流程：取包 + 构建 + 计时（R=9）
#   R=5 bash scripts/bench-ecosystem.sh
#   bash scripts/bench-ecosystem.sh --no-build   # 复用上次产物，只计时
#   bash scripts/bench-ecosystem.sh --json       # 输出 JSON（供文档生成）
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
export PATH="$HOME/.moon/bin:$PATH"

DIR="${ECOSYSTEM_BENCH_DIR:-/tmp/ecosystem-bench}"
R="${R:-9}"
PINS="$SCRIPT_DIR/ecosystem-pins.sh"
MODE_JSON=0
NO_BUILD=0
for a in "$@"; do
  case "$a" in
    --json) MODE_JSON=1 ;;
    --no-build) NO_BUILD=1 ;;
    *) echo "未知参数: $a" >&2; exit 2 ;;
  esac
done

TMPL="$SCRIPT_DIR/bench-ecosystem-tmpl"
[[ -d "$TMPL" ]] || { echo "❌ 缺少模板目录 $TMPL" >&2; exit 1; }

pkg_imports() {
  local cached="$1"
  python3 - "$cached" <<'PY'
import sys, pathlib, re
root = pathlib.Path(sys.argv[1])
mod = (root / 'moon.mod').read_text()
name = re.search(r'^name\s*=\s*"(.*?)"', mod, re.M).group(1)
m = re.search(r'^source\s*=\s*"(.*?)"', mod, re.M)
src = root / (m.group(1) if m else '.')
out = []
for d in sorted([src] + [p for p in src.rglob('*') if p.is_dir()]):
    if '_build' in d.parts or not any(d.glob('*.mbt')):
        continue
    opts = (d / 'moon.pkg').read_text() if (d / 'moon.pkg').exists() else ''
    if 'pkgtype(kind: "executable")' in opts:
        continue
    rel = d.relative_to(src)
    out.append(name if str(rel) == '.' else f'{name}/{rel.as_posix()}')
print('import {')
for p in out:
    print(f'  "{p}",')
print('}')
PY
}
# ---------------------------------------------------------------- ① 造模块骨架
mkdir -p "$DIR/artifacts"
if [[ "$NO_BUILD" == 0 ]]; then
  RMOD="$DIR/work"
  rm -rf "$RMOD"
  mkdir -p "$RMOD"
  cat > "$RMOD/moon.mod" <<'EOF'
name = "tmp/ecosystem_bench"

version = "0.1.0"

preferred_target = "wasm-gc"

supported_targets = "+wasm-gc +wasm"

import {
  "TryAndRun-TvT/fast_qr_moonbit@0.1.2",
}
EOF
  # 本仓库以**工作区成员**身份加入：
  #   - `moon work use .` 先把对比模块自身列入 members（否则 `moon add` 推断不出目标模块）；
  #   - `moon work use "$ROOT"` 再把本仓库加入。工作区内的本地依赖只用 `name@ver` 声明，
  #     `@ver` 被忽略、直接取本地源码（这正是「对比的就是工作区这一版」）。
  #   - `moon.work` 落在 /tmp，**不写进仓库**。
  ( cd "$RMOD" && moon work init >/dev/null 2>&1 && moon work use . "$ROOT" >/dev/null 2>&1 )

  # 每个 slug 两个壳：`bench`（导出 run，供宿主反复调用计时）/ `bench-min`（纯库调用，量体积）。
  # 两个壳共用同一份驱动体，只有导出面不同 —— 「体积」与「性能」测的是同一段管线。
  gen_impl() {
    local slug="$1" imports="$2" bodyfile="$3"
    for shell in bench bench-min; do
      local d="$RMOD/cmd/$slug/$shell"
      mkdir -p "$d"
      python3 - "$TMPL" "$bodyfile" "$imports" "$d" "$shell" <<'PY'
import sys, re, pathlib
tmpl, body_file, imports, out, shell = sys.argv[1:6]
body = re.sub(r'^import \{.*?\}\n', '', pathlib.Path(body_file).read_text(), flags=re.S).rstrip()
src = pathlib.Path(tmpl, 'bench.mbt.tmpl').read_text().replace('//@BUILD_ONCE@', body)
if shell == 'bench':
    src = src.replace('println("MIN=\\{run(0, 1)}")', 'println("bench driver ok")')
else:
    # 体积壳：去掉宿主调用面与导出，只保留一次生成（防死代码消除）
    src = src.split('///|\n/// 宿主调用面')[0] + '///|\nfn main {\n  println("MIN=\\{build_once(0)}")\n}\n'
pathlib.Path(out, 'main.mbt').write_text(src)
pkg = pathlib.Path(tmpl, 'moon.pkg.tmpl').read_text().replace('__IMPORTS__', imports.rstrip())
if shell == 'bench':
    pkg += '\noptions(\n  link: {\n    "wasm-gc": { "exports": [ "run" ] },\n    "wasm": { "exports": [ "run" ] },\n  },\n)\n'
pathlib.Path(out, 'moon.pkg').write_text(pkg)
PY
    done
  }

  echo "=== [1/3] 取包（钉版）并生成同口径驱动 ==="
  # 本仓库：直接用工作区源码
  gen_impl our_lib 'import {
  "TryAndRun-TvT/fast_qr_moonbit/lib",
}' "$SCRIPT_DIR/bench-ecosystem-impl/our_lib.mbt"

  while IFS='|' read -r slug pkg ver note; do
    [[ -z "${slug:-}" || "$slug" == \#* ]] && continue
    # 新版 moon（0.1.20261117 实测）在**下载校验阶段**即拒绝旧格式 `moon.mod.json`
    #（add 直接失败、缓存目录为空），故走「fetch 落 .repos → fmt 迁移 → 拷入 .mooncakes
    # → 手写 import」四步（等价于旧版 moon add 的效果，且可离线重放）：
    cached="$RMOD/.mooncakes/$pkg"
    if [[ ! -f "$cached/moon.mod" ]]; then
      ( cd "$RMOD" && moon fetch "$pkg@$ver" >/dev/null 2>&1 || true )
      repo="$RMOD/.repos/$pkg/$ver"
      ( cd "$repo" && moon fmt >/dev/null 2>&1 || true )
      rm -rf "$repo/_build" "$cached"
      mkdir -p "$(dirname "$cached")"
      cp -r "$repo" "$cached"
    fi
    # import 声明直接写进对比模块的 moon.mod（等价于 moon add 的写入口，幂等）：
    if ! grep -q "\"$pkg@$ver\"" "$RMOD/moon.mod"; then
      sed -i "s|^import {|import {\n  \"$pkg@$ver\",|" "$RMOD/moon.mod"
    fi
    imports="$(pkg_imports "$cached")"
    gen_impl "$slug" "$imports" "$SCRIPT_DIR/bench-ecosystem-impl/$slug.mbt"
    echo "  >>> $slug（$pkg@$ver）驱动就绪"
  done < <(grep -v '^\s*#' "$PINS" | grep -v '^\s*$')
fi

# 构建产物路径：工作区成员的产物落在 `_build/<target>/release/build/<module>/cmd/...`（多一层模块名）。
artifact_of() {
  local pkg="$1" t="$2" slug="$3"
  local p="$DIR/work/_build/$t/release/build/tmp/ecosystem_bench/cmd/$slug/$pkg/$pkg.wasm"
  [[ -f "$p" ]] && echo "$p" && return
  echo "$DIR/work/_build/$t/release/build/cmd/$slug/$pkg/$pkg.wasm"
}

if [[ "$NO_BUILD" == 0 ]]; then
  echo "=== [2/3] 双后端构建（wasm-gc / wasm）==="
  slugs=(our_lib)
  while IFS='|' read -r slug _p _v _n; do
    [[ -z "${slug:-}" || "$slug" == \#* ]] && continue
    slugs+=("$slug")
  done < <(grep -v '^\s*#' "$PINS" | grep -v '^\s*$')

  python3 - "$DIR/manifest.json" "${#slugs[@]}" "${slugs[@]}" <<'PY' > "$DIR/manifest.json"
import json, sys
out = sys.argv[1]
slugs = sys.argv[3:]
meta = {}
try:
    import subprocess
except Exception:
    pass
pins = {}
for line in open('scripts/ecosystem-pins.sh'):
    line = line.strip()
    if not line or line.startswith('#') or '|' not in line:
        continue
    s, p, v, n = (line.split('|') + [''])[:4]
    pins[s] = (p, v, n)
impls = []
for s in slugs:
    if s == 'our_lib':
        impls.append({'slug': s, 'name': 'our-lib（本仓库源码）', 'package': None, 'version': 'workspace', 'pin': 'workspace', 'note': ''})
    else:
        p, v, n = pins[s]
        impls.append({'slug': s, 'name': p, 'package': p, 'version': v, 'pin': f'{p}@{v}', 'note': n})
json.dump({'impls': impls}, open(out, 'w'), ensure_ascii=False, indent=2)
print(open(out).read())
PY

  for slug in "${slugs[@]}"; do
    for t in wasm-gc wasm; do
      ( cd "$DIR/work" && moon build "cmd/$slug/bench" --target "$t" --release >/dev/null 2>&1 ) \
        || { echo "  ⚠️ $slug/$t 构建失败（跳过该组合）" >&2; continue; }
      cp "$(artifact_of bench "$t" "$slug")" "$DIR/artifacts/$slug.$t.wasm"
    done
    for t2 in wasm-gc wasm; do
      ( cd "$DIR/work" && moon build "cmd/$slug/bench-min" --target "$t2" --release >/dev/null 2>&1 ) \
        && cp "$(artifact_of bench-min "$t2" "$slug")" "$DIR/artifacts/$slug.min.$( [[ $t2 == wasm ]] && echo wasi || echo gc ).wasm"
    done
    echo "  >>> $slug 构建完成"
  done
fi

# ---------------------------------------------------------------- ③ 体积 + 计时
echo "=== [3/3] 体积 + 计时（同进程交替，R=$R）==="
python3 - "$DIR" <<'PY'
import json, os, sys
d = sys.argv[1]
m = json.load(open(os.path.join(d, 'manifest.json')))
for im in m['impls']:
    s = im['slug']
    size = {}
    for t, f in (('gc', f'{s}.min.gc.wasm'), ('wasm', f'{s}.min.wasi.wasm')):
        p = os.path.join(d, 'artifacts', f)
        size[t] = os.path.getsize(p) if os.path.exists(p) else None
    im['size'] = size
json.dump(m, open(os.path.join(d, 'manifest.json'), 'w'), ensure_ascii=False, indent=2)
PY

# 还原 moon.mod（trap 是兜底；正常路径也显式还原，避免 trap 静默失败）
if [[ -f "$DIR/moon.mod.orig" ]]; then
  cp "$DIR/moon.mod.orig" "$ROOT/moon.mod" && rm -f "$DIR/moon.mod.orig"
  trap - EXIT
fi

if [[ "$MODE_JSON" == 1 ]]; then
  node "$SCRIPT_DIR/bench-ecosystem.mjs" --dir "$DIR" --reps "$R" --json
else
  node "$SCRIPT_DIR/bench-ecosystem.mjs" --dir "$DIR" --reps "$R"
fi
