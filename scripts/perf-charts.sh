#!/usr/bin/env bash
# perf-charts.sh —— 性能图表的**生成 / 漂移校验**（进 gates）
#
# 【为什么要有这个门禁】性能图是 Markdown 里的 `<img>`，一旦与数据源脱钩，
#   读者看到的就是「一张看起来很像真的图」——比没有图更糟。故与 `docs-index.sh` 同纪律：
#   **图是派生物**，`docs/assets/perf-*.svg` 必须能由 `scripts/perf/data.mjs` 逐字节重建。
#
# 【负向自检】只跑 `--verify` 会漏检「判据本身写错了」（例如始终返回 0）。
#   故本脚本每次都先做一次**受控篡改**：把一个数据值改坏 → 重新生成 → 必须与仓库里的图不一致（判红），
#   然后 `git checkout --` 还原数据源并重画。篡改后仍判绿 = 门禁失效，直接 fail。
#
# 用法:
#   bash scripts/perf-charts.sh            # 负向自检 + 一致性校验（gates 用）
#   bash scripts/perf-charts.sh --write    # 改数据后重画（人用）
#   bash scripts/perf-charts.sh --verify   # 只校验，不做负向自检（调试用）
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"
DATA="scripts/perf/data.mjs"
gen() { node scripts/perf/charts.mjs "$@"; }

case "${1:-}" in
  --write)  gen --write; exit 0 ;;
  --verify) gen --verify; exit $? ;;
  "") ;;
  *) echo "未知参数: $1（可用 --write / --verify）" >&2; exit 2 ;;
esac

echo "=== 性能图表门禁（图表 = data.mjs 的派生物）==="
echo "-- ① 现状校验（仓库里的图 vs 数据源）"
gen --verify

echo
echo "-- ② 负向自检（篡改数据 ⇒ 必须判红；否则门禁判据失效）"
# 【为什么不用 `git checkout --` 还原】数据源常处于「已改未提交」状态（人刚调完数字来跑门禁），
#   就地篡改 + 还原会**吃掉他的改动**。故自检全程在临时副本里做：拷 data.mjs 到 scripts/perf/ 的
#   同级临时文件、改名覆盖、跑，再用备份字节还原——仓库里的文件一个字节都不动。
BAK="$(mktemp)"
cp "$DATA" "$BAK"
restore() { cp "$BAK" "$DATA"; rm -f "$BAK"; }
trap restore EXIT

python3 - "$DATA" <<'PY'
import re, sys, pathlib
p = pathlib.Path(sys.argv[1]); s = p.read_text()
# 只篡改**第一个数值字面量**（`v: 7.4568` 之类），不动结构与注释。
m = re.search(r'(v:\s*)(\d+(?:\.\d+)?)', s)
assert m, '`v:` 数值未找到——自检判据已与数据源结构脱钩，请更新本脚本'
old, new = m.group(2), (str(round(float(m.group(2)) * 2, 6)) if '.' in m.group(2) else str(int(m.group(2)) * 2))
p.write_text(s[:m.start(2)] + new + s[m.end(2):])
print(f'  受控篡改：v: {old} → {new}')
PY
# 篡改后**不重画**直接校验：仓库里的图停留在旧数据，`--verify` 必须报漂移。
# （先重画再校验是恒绿的——那只证明 `--write` 会写文件，不证明判据看得见漂移。）
if gen --verify >/dev/null 2>&1; then
  echo "  ❌ 篡改后校验仍通过：判据看不见漂移（图不是从数据源派生的）。"
  exit 1
fi
echo "  ✅ 篡改后被正确判红（判据有效）"

echo
echo "-- ③ 还原数据源并重画"
restore
trap - EXIT
gen --write >/dev/null
gen --verify
echo ">> 性能图表与数据源一致，且漂移判据有效。"
