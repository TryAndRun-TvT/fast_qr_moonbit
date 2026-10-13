#!/usr/bin/env bash
# warn0073.sh —— `unnecessary_annotation`(0073) 的**全仓零命中**门禁
#
# 背景（ISSUE #99）：
#   0073 默认关闭，`--warn-list +a` 曾报 313 处。逐处按**列号精确**分类后，
#   只有两类真实冗余，且**判据同一条**——「目标类型是否已由上下文唯一确定」：
#     · 生产源码里的 `Type::{ ... }` 结构体字面量：返回类型由 `fn` 签名锚定 ⇒ 冗余；
#     · 任意位置的 `Type::Variant` 枚举变体：目标类型由 `let` 标注 / 形参 / 数组元素类型 /
#       `assert_eq` 对侧唯一确定 ⇒ 同样冗余。
#   两者删掉后**零信息损失**，故本仓口径为**全仓零命中**（生产面 + 测试面 + 文档测试面）。
#
# 为何不靠 `warnings = "+73"` 把 0073 变硬门禁（两条路都实测否决）：
#   · `moon.pkg` 的 `warnings` 是**包级**，开了会把测试面一并变 `--deny-warn` 硬错误；
#   · 逐 `test` 块 `#warnings("-73")` 只作用于所附**单个**声明，一个文件几十处太吵。
#   运行期改写探针（本脚本）是唯一能「守住全仓、又不绑架包配置」的形态。
#
# 判据（三条，任一不满足即红）：
#   ① `moon check lib cmd/* README.mbt.md --warn-list +73` 的全仓 0073 命中数 == 0
#      （含生产源码、测试文件、README 文档测试三个面）；
#   ② **分类闭合**：total == 生产面 + 测试面 + 文档测试面（防探针口径漂移造成假绿）；
#   ③ **负向自检**：临时注入 1 处冗余变体标注，必须**变红**（否则判据本身已失效）。
#
# 用法: bash scripts/warn0073.sh
# 依据: docs/项目汇总文档.md §3.5（工具链升级适配清单）· §3.5.5（0073 分层判据与归零）
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/.moon/bin:$PATH"

if ! command -v moon >/dev/null 2>&1; then
  echo "❌ 未找到 moon（export PATH=\"\$HOME/.moon/bin:\$PATH\"）" >&2
  exit 1
fi

PROD_RE='^/workspace/(lib|cmd)/.*\.mbt$'
TEST_RE='_test\.mbt$|_wbtest\.mbt$'
DOC_RE='README\.mbt\.md$'

# collect_0073 <pkg...> → stdout: 每个 0073 站点的绝对路径（逐行）
collect_0073() {
  moon check "$@" --warn-list +73 2>&1 \
    | grep -oE '/workspace/[A-Za-z0-9_./-]+\.mbt(.md)?' || true
}

# 用「非空行数」计数：空输入必须为 0。
count_nonempty() { printf '%s\n' "$1" | grep -c '[^[:space:]]' || true; }

fail=0
echo "=== 0073 全仓零命中门禁 ==="

all_hits="$(collect_0073 lib cmd/main cmd/bench cmd/qr-min cmd/host-probe README.mbt.md)"
total="$(count_nonempty "$all_hits")"
doc="$(count_nonempty "$(printf '%s\n' "$all_hits" | grep -E "$DOC_RE")")"
prod="$(count_nonempty "$(printf '%s\n' "$all_hits" | grep -E "$PROD_RE" | grep -vE "$TEST_RE")")"
test_only="$(count_nonempty "$(printf '%s\n' "$all_hits" | grep -E "$TEST_RE")")"

echo "    全仓 0073 命中 = $total（生产 $prod + 测试 $test_only + 文档测试 $doc）"

# ① 全仓零命中
if [[ "$total" -ne 0 ]]; then
  echo "❌ 仍有 $total 处 0073（应为 0）：" >&2
  printf '%s\n' "$all_hits" | sort | uniq -c | sed 's/^/       /' >&2
  echo '   处置：删掉冗余的 Type:: 前缀（目标类型已由上下文唯一确定），见 §3.5.5。' >&2
  echo '   反例护栏：方法限定（如 ECL::to_char(ECL::L) 的第一个 ECL::）**必须保留**。' >&2
  fail=1
else
  echo "    ✅ 全仓零命中（生产源码 / 测试文件 / README 文档测试三面均为 0）"
fi

# ② 三类计数必须闭合：total == 生产 + 测试 + 文档（防探针口径漂移造成的假绿/漏算）
if [[ $((prod + test_only + doc)) -ne "$total" ]]; then
  echo "❌ 命中分类不闭合：total=$total ≠ 生产 $prod + 测试 $test_only + 文档 $doc（疑探针口径漂移）" >&2
  fail=1
else
  echo "    ✅ 分类闭合：total $total = 生产 $prod + 测试 $test_only + 文档 $doc"
fi

# ③ 负向自检：注入 1 处冗余变体标注，必须变红。
#    选 `lib/fast_qr_moonbit_wbtest.mbt`（包内测试，裸变体 `Shape::from_name("SQUARE") != Shape::Square`）：
#    给右侧裸变体补回 `Shape::` 前缀 —— 目标类型由 `!=` 左侧唯一确定，编译器应报 0073。
probe_file="lib/fast_qr_moonbit_wbtest.mbt"
cp "$probe_file" "$probe_file.warn0073.bak"
python3 - "$probe_file" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
needle = 'Shape::from_name("SQUARE") != Square'
repl = 'Shape::from_name("SQUARE") != Shape::Square'
assert needle in s, "负向探针锚点未命中（源码结构已变，请更新探针锚点）"
open(p, "w", encoding="utf-8").write(s.replace(needle, repl, 1))
PY
neg_total="$(count_nonempty "$(collect_0073 lib)")"
mv "$probe_file.warn0073.bak" "$probe_file"
if [[ "$neg_total" -lt 1 ]]; then
  echo "❌ 负向自检失败：注入冗余标注后全仓仍报 0（判据已失效，防假绿）" >&2
  fail=1
else
  echo "    ✅ 负向自检通过（注入 1 处 ⇒ 全仓报 $neg_total，门禁能变红）"
fi

echo
if (( fail )); then
  echo ">> 0073 门禁未通过 ❌" >&2
  exit 1
fi
echo ">> 0073 门禁全绿 ✅（全仓零命中，见 §3.5.5）"
