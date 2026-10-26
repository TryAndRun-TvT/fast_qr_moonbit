# 过程 · 移植参考（fast_qr v0.14.0）

> **状态**：现行　｜　日期：2026-10-14　｜　索引：[docs/README.md](../README.md) §0

## 1. 移植映射与设计对齐

本库是 Rust 库 [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr)（钉版 commit `53e8c99`）的移植。
参考库源码**不在本仓库**（分析环境检出于 `/fast_qr` 或 `$HOME/.cache/fast_qr`）。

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
