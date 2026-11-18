# 过程 · 移植参考（fast_qr v0.14.0）

> **状态**：现行　｜　日期：2026-11-18　｜　索引：[docs/README.md](../README.md) §0

## 1. 移植映射与设计对齐

本库是 Rust 库 [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr)（钉版 commit `53e8c99`）的移植。
参考库源码**不在本仓库**（分析环境检出于 `/fast_qr` 或 `$HOME/.cache/fast_qr`）。

**上游协议**：fast_qr 以 **MIT** 许可发布；本库以 Apache-2.0 发布——合规判定与致谢落点见 §2。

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

**协议对比**（2026-11-18 核实）：

| 项 | 本项目 | 上游 fast_qr v0.14.0（钉版 `53e8c99`） |
|----|--------|----------------------------------------|
| 协议 | Apache-2.0（`LICENSE`、`moon.mod`、README 徽章三处一致） | **MIT**（2023-03-24 commit `478b6e0` 由 AGPL 重授权为 MIT；crates.io 与 Cargo.toml 均标 `MIT`） |
| 版权 | — | `Copyright (c) 2023 Erwan VIVIEN` |

**合规判定**：本库属 fast_qr 的实质衍生作品（映射覆盖上游全部源文件，§1；大表由脚本从上游源码提取、测试用例转译）。
MIT → Apache-2.0 是**允许的单向兼容**（MIT 代码可并入 Apache-2.0 项目再授权），方向合法；
但 MIT 条款要求在所有副本或实质部分中**保留上游版权与许可通告**，Apache-2.0 §4(c)(d) 同样要求保留
attribution——故全仓库必须存在一处该通告。

**致谢落点（现行口径）**：上游 MIT 版权与许可声明的**完整引用保留在仓库根 `README.md` 的 License 节**。
理由：发布归档（`.moonignore`）明确分发 `README.md` + `LICENSE`，通告随包分发必达；
符合 Apache-2.0 项目「NOTICE/README 承载第三方声明」的社区惯例，且不新增文件与门禁负担。
本文与 `README.md` 之间**不得出现两份 MIT 通告全文**——本文只承载判定与落点口径，全文以 README 为准。
