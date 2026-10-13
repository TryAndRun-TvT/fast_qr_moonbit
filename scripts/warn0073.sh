#!/usr/bin/env bash
# warn0073.sh —— `unnecessary_annotation`(0073) 的**生产面零命中**门禁
#
# 背景（ISSUE #99）：
#   0073 默认关闭，`--warn-list +a` 曾报 313 处。逐处分类后只有两类：
#     · **生产源码**里的 `Type::{ ... }` 结构体字面量 —— 返回类型已由 `fn` 签名锚定，
#       类型前缀是**纯冗余**，删掉零信息损失（本脚本守住「必须为零」）；
#     · **测试文件**里的 `Type::Variant` —— 常作 `Some(ECL::Q)` 实参，
#       删掉反而丢类型线索（显式更可读是本仓测试风格，**刻意保留**）。
#
# 判据（三条，任一不满足即红）：
#   ① 生产源码（`lib/**` 与 `cmd/**` 的 `.mbt`，**排除** `*_test.mbt` / `*_wbtest.mbt`）
#      的 0073 命中数 == 0；
#   ② 测试文件的 0073 命中数 == 全仓 0073 总数（即「零命中」不是因为探针失效）；
#   ③ 负向自检：临时往一个生产文件注入 `Type::{` 冗余标注，必须**变红**，
#      否则说明判据本身已失效（防「假绿」）。
#
# 用法: bash scripts/warn0073.sh
# 依据: docs/项目汇总文档.md §3.5（工具链升级适配清单）· §3.5.5（0073 分层判据）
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

# collect_0073 <pkg...> → stdout: 每个 0073 站点的绝对路径（逐行）
collect_0073() {
  moon check "$@" --warn-list +73 2>&1 \
    | grep -oE '/workspace/[A-Za-z0-9_./-]+\.mbt' || true
}

count_zero_assert() {
  local label="$1" total="$2" prod="$3"
  echo "    $label：0073 命中 = $total（生产面 $prod）"
}

fail=0

echo "=== 0073 生产面零命中门禁 ==="
all_hits="$(collect_0073 lib cmd/main cmd/bench cmd/qr-min cmd/host-probe)"
# 用「非空行数」计数：空输入必须为 0（grep -c . 在空输入上返回 0，但若把空串喂成一行会返回 1，故显式过滤）
count_nonempty() { printf '%s\n' "$1" | grep -c '[^[:space:]]' || true; }
total="$(count_nonempty "$all_hits")"
prod="$(count_nonempty "$(printf '%s\n' "$all_hits" | grep -E "$PROD_RE" | grep -vE "$TEST_RE")")"
test_only="$(count_nonempty "$(printf '%s\n' "$all_hits" | grep -E "$TEST_RE")")"

count_zero_assert "全仓" "$total" "$prod"

# ① 生产源码零命中
if [[ "$prod" -ne 0 ]]; then
  echo "❌ 生产源码仍有 $prod 处 0073（应为 0）：" >&2
  printf '%s\n' "$all_hits" | grep -E "$PROD_RE" | grep -vE "$TEST_RE" | sort | uniq -c | sed 's/^/       /' >&2
  echo '   处置：删掉冗余的 Type:: 前缀（返回类型已由 fn 签名锚定），见 §3.5.5。' >&2
  fail=1
else
  echo "    ✅ 生产源码（lib/** + cmd/**，排除测试）零命中"
fi

# ② 三类计数必须闭合：total == 生产面 + 测试面（防探针口径漂移造成的假绿/漏算）
if [[ $((prod + test_only)) -ne "$total" ]]; then
  echo "❌ 命中分类不闭合：total=$total ≠ 生产 $prod + 测试 $test_only（疑探针口径漂移）" >&2
  fail=1
else
  echo "    ✅ 分类闭合：total $total = 生产 $prod + 测试 $test_only"
fi
# ②b 生产面为零时，测试面应等于全仓（本仓既定形态，见 §3.5.5）
if [[ "$prod" -eq 0 && "$test_only" -ne "$total" ]]; then
  echo "❌ 生产面为零但全仓仍有非测试命中（疑探针失效）" >&2
  fail=1
fi

# ③ 负向自检：注入一处冗余标注，必须变红
probe_file="lib/qr_build.mbt"
cp "$probe_file" "$probe_file.warn0073.bak"
python3 - "$probe_file" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
# 找到第一个 `{ ` 结构的返回值字面量并补回 `QRCode::`
s2 = s.replace("  {\n    data,", "  QRCode::{\n    data,", 1)
assert s2 != s, "负向探针未能改动源码（结构已变，请更新探针）"
open(p, "w", encoding="utf-8").write(s2)
PY
neg_prod="$(count_nonempty "$(collect_0073 lib | grep -E "$PROD_RE" | grep -vE "$TEST_RE")")"
mv "$probe_file.warn0073.bak" "$probe_file"
if [[ "$neg_prod" -lt 1 ]]; then
  echo "❌ 负向自检失败：注入冗余标注后生产面仍报 0（判据已失效，防假绿）" >&2
  fail=1
else
  echo "    ✅ 负向自检通过（注入 1 处 ⇒ 生产面报 $neg_prod，门禁能变红）"
fi

echo
if (( fail )); then
  echo ">> 0073 门禁未通过 ❌" >&2
  exit 1
fi
echo ">> 0073 门禁全绿 ✅（生产面零命中；测试面 $test_only 处为既定风格，见 §3.5.5）"
