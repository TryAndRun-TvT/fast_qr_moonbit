#!/usr/bin/env bash
# 格式门禁：`moon fmt --check` 校验 moon.mod / moon.pkg / 所有 .mbt 是否已被格式化，
# 提前拦截配置与代码格式腐化。
#
# 【为什么本脚本不只是 `moon fmt --check`】
# `moon fmt` 的规范化规则**随工具链版本变化**，于是「工具链漂移」会表现为
# 「门禁红 + 几十个文件的全库 diff」，而真实原因（版本变了）被淹没在 diff 里。
# 实测（2026-10-13，moon 0.1.20261012）：新版把 `Int` 规范化成 `Int32`，
# 在**完全干净的 `main`** 上即产生 42 文件 / 292+256 行改写——**基线本就红**，
# 与「本次改动是否引入格式腐化」无关。
# 【2026-10-14 已接纳】该漂移经实证为**纯声明层重写**（`lib/pkg.generated.mbti` 逐字节不变、
# 两后端 147/147），故已 `moon fmt` 全量重排并把 `MOON_EXPECTED_VERSION` 更新到
# `0.1.20261012`——此后本阶段在干净检出上**应为绿**，再红即**真实格式腐化**。
# 故本脚本在失败时**先归因**，再决定措辞：
#   · 版本 ≠ `MOON_EXPECTED_VERSION` ⇒ 判为**版本漂移**，给出两条处置路径；
#   · 版本一致 ⇒ 判为**真实格式腐化**，让 `moon fmt` 修正。
#
# 处置路径（版本漂移时）：
#   A. 与本次改动无关、且不想引入全库重排 ⇒ 跳过本阶段：
#        STAGES="check test docs-link-check docs-ref-check docs-index docs-consistency test-scale build-and-run diff-gate publish-check" bash scripts/gates.sh
#   B. 有意接纳新格式 ⇒ 先复核 **公共签名**是否变了（`Int`→`Int32` 会改 `.mbti`，不是纯格式！），
#      再 `moon fmt` 全量重排、更新 `MOON_EXPECTED_VERSION`，并在汇总文档 §3.4/§3.5 登记。
#
# 用法: bash scripts/fmt-check.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/.moon/bin:$PATH"

# 工具链不在 PATH 时必须**显式失败并指明真实原因**：否则 `moon: command not found` 会被
# 下面的分歧归因误读成「工具链版本漂移」——一个看似可信的替罪羊（AGENTS.md §四.2 门禁纪律）。
if ! command -v moon >/dev/null 2>&1; then
  echo "❌ 未找到 moon：$HOME/.moon/bin 不在 PATH 或工具链未安装（先 bash scripts/setup-moonbit.sh）。"
  echo "   本阶段**没有执行**，不是因为格式有问题。"
  exit 1
fi

log="$(mktemp)"
if moon fmt --check >"$log" 2>&1; then
  echo "✅ moon fmt --check 通过"
  rm -f "$log"
  exit 0
fi

expected="$(grep -oE 'MOON_EXPECTED_VERSION:-[0-9.]+' scripts/setup-moonbit.sh | head -1 | sed 's/.*:-//')"
actual="$(moon version 2>/dev/null | head -1 | awk '{print $2}')"
changed="$(grep -acE 'diff --git ' "$log" || true)"

echo "❌ moon fmt --check 未通过（差异涉及 $changed 个文件）" >&2
echo "" >&2
if [[ -n "$expected" && "$actual" != "$expected" ]]; then
  echo ">> 归因：**工具链版本漂移**——实际 moon $actual ≠ 期望 $expected。" >&2
  echo "   \`moon fmt\` 的规范化规则随版本变化，故本阶段红**不等于**本次改动引入格式腐化" >&2
  echo "   （实测：在漂移版本下，**干净的 main** 本身就红）。处置二选一：" >&2
  echo "     A. 与本次改动无关 ⇒ 跳过本阶段（把 fmt-check 从 STAGES 里去掉即可）。" >&2
  echo "     B. 有意接纳新格式 ⇒ 先确认 \`.mbti\` 是否变化（如 \`Int\`→\`Int32\` 是**公共签名**变化），" >&2
  echo "        再 moon fmt 全量重排 + 更新 MOON_EXPECTED_VERSION + 登记到汇总文档 §3.4。" >&2
  echo "   漂移探针（含潜伏告警直方图）：bash scripts/toolchain-probe.sh" >&2
else
  echo ">> 工具链版本与期望一致（moon $actual）⇒ 判定为**真实格式腐化**。请跑 \`moon fmt\` 修正后重试。" >&2
fi
echo "" >&2
echo "---- 差异摘要（前 20 行；完整日志 $log）----" >&2
head -20 "$log" >&2
exit 1
