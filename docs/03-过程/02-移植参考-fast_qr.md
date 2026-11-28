# 过程 · 移植参考（fast_qr v0.14.0）

> **状态**：现行　｜　日期：2026-11-18　｜　索引：[docs/README.md](../README.md) §0

## 1. 移植映射与设计对齐

本库是 Rust 库 [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr)（钉版 commit `53e8c99`）的移植。
参考库源码**不在本仓库**（分析环境检出于 `/fast_qr` 或 `$HOME/.cache/fast_qr`）。

**上游协议**：fast_qr 以 **MIT** 许可发布；本库亦以 **MIT** 发布（2026-11-28 由 Apache-2.0 重授权，与上游对齐）——合规判定与致谢落点见 §2。

**移植映射**（本库 ↔ 参考）：

| 本库 | 参考 |
|------|------|
| `lib/ecl.mbt` | `src/ecl.rs` |
| `lib/version.mbt` + `internal/constants/capacity.mbt` | `src/version.rs` |
| `lib/mode.mbt` + `internal/data_encoding/encode.mbt` | `src/encode.rs` |
| `lib/mask.mbt` + `internal/matrix/datamasking.mbt` | `src/datamasking.rs` |
| `internal/constants/hardcode.mbt` | `src/hardcode.rs` |
| `internal/bitstream/bitbuffer.mbt` | `src/compact.rs` |
| `internal/reedsolomon/reedsolomon.mbt` | `src/polynomials.rs` |
| `internal/matrix/{matrix,placement,score,module}.mbt` | `src/{default,placement,score,module}.rs` |
| `lib/module.mbt` | `src/module.rs` |
| `lib/qr.mbt` + `lib/qr_build.mbt` + `lib/qr_builder.mbt` | `src/qr.rs`（含 `lib.rs` 导出面） |
| `lib/helpers.mbt` | `src/helpers.rs` |
| `lib/svg.mbt` + `lib/shape.mbt` | `src/convert/{mod,svg}.rs` |
| `cmd/host-probe` | `src/wasm.rs`（`wasm-bindgen` 绑定）+ `qr_with` 调用形态 |

**参考侧的 7 条性能设计决策**（本库均已对齐）：

1. **`Module` 单字节位打包**（`bit0` 明暗 + `bit1-3` 类型）——省内存、省分支；
2. **`CompactQR` 位级缓冲**——编码器到放置之间不落字节边界，省拷贝与对齐；
3. **查表 GF(256)**（`LOG`/`ANTILOG`）——Reed-Solomon 除法无乘法循环；
4. **大表硬编码**（容量/分组/生成多项式/格式信息）——脚本生成，零运行时计算；
5. **8 个特化掩码循环**——避免逐格的 `match` + 取模；
6. **掩码评分的一趟扫描**——把 N1/N3/N4 合并到同一趟；
7. **`is_data_byte` 类型门槛**——掩码与评分只碰 `Data` 类，功能图案天然免疫。

**移植最容易出错的三处**（都有黄金值/白盒用例兜底）：

- **GF(256) 除法的工作区对齐**（右对齐到 255 字节，余数在尾部）；
- **交织的两个方向**（数据区逐块跨字节 vs 纠错区逐字节跨块）；
- **掩码评分的 quiet zone**（N3 窗口行首以 0 起始、行尾补 4 浅色，可能双侧命中各计 40）。

## 2. 协议合规与第三方致谢

**协议对比**（2026-11-28 核实）：

| 项 | 本项目 | 上游 fast_qr v0.14.0（钉版 `53e8c99`） |
|----|--------|----------------------------------------|
| 协议 | **MIT**（`LICENSE`、`moon.mod`、README 徽章三处一致；2026-11-28 由 Apache-2.0 重授权，与上游对齐） | **MIT**（2023-03-24 commit `478b6e0` 由 AGPL 重授权为 MIT；crates.io 与 Cargo.toml 均标 `MIT`） |
| 版权 | `Copyright (c) 2026 TryAndRun-TvT` | `Copyright (c) 2023 Erwan VIVIEN` |

**合规判定**：本库属 fast_qr 的实质衍生作品（映射覆盖上游全部源文件，§1；大表由脚本从上游源码提取、测试用例转译）。
两侧同为 MIT，许可条款完全一致；MIT 条款要求在所有副本或实质部分中**保留上游版权与许可通告**——
仓库根 `LICENSE` 同时载明本项目与上游两条版权行，许可正文仅一份，通告随分发必达。

**致谢落点（现行口径）**：上游版权行保留在仓库根 `LICENSE`；README License 节保留指向 LICENSE 的致谢说明。
发布归档（`.moonignore`）明确分发 `README.md` + `LICENSE`，通告随包分发必达。
MIT 通告正文全仓库**只保留在 `LICENSE` 一处**——本文只承载判定与落点口径，不以全文引用。
