#!/usr/bin/env bash
# 生态横向对比的**钉版清单**（单一事实源，供 bench-ecosystem.sh 读取）。
#
# 为什么要独立文件：包版本会漂移，而横向数字只在**钉死版本**下才可复跑。
# 格式：`slug|包名|版本|备注`（备注会原样出现在结果表的标题里）。
#
# 收录与筛选判据（写全在 docs/02-证据/03-性能与体积.md §4）：QR **生成**为核心能力 · `moon add` 可取到 ·
# 能在当前工具链上编出 wasm-gc + wasm 产物。本仓库自身不在此表——由脚本以工作区源码驱动，
# 结果表里统称 `our-lib`。
#
# slug|package|version|note
naoto24kawa_moonqr|naoto24kawa/moonqr|0.2.1|
bobzhang_qrc|bobzhang/qrc|0.1.3|无强制版本（自动选最小版本）
allenli178_moonqrcode|allenli178/moon-qrcode|0.1.0|
PaiGack_moonbitqrcode|PaiGack/moonbitqrcode|0.1.0|无强制版本；mask 固定 0
