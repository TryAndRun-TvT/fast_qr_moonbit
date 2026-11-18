import {
  "bobzhang/qrc",
}

// bobzhang/qrc：`encode_with_ec`（无强制版本）| `generate_qr`（ECL + 自动版本）。
// 该库**没有**"指定版本"入口，故 `ver` 被忽略——这一点写在 note 里，
// 结果不参与「强制版本组」排序（见 docs/02-证据/03-性能与体积.md §4）。
// ⚠️ 合规实证（2026-11-19，jsQR 解码回读）：20B 输入 @ H 的自动选版落在 V02（超容量，
// V02-H 字节容量仅 14），导出矩阵**双极性均不可解码**——本库读数不得参与「可扫码」语义对比；
// 其源码 0.1.3 已实现掩码评分与格式/版本信息（README 的限制声明已过时）。
fn build_once(_ver : Int) -> Int {
  let q = @qrc.encode_with_ec(INPUT, @qrc.ErrorCorrectionLevel::H)
  // `Module` 的构造器对外不可见（abstract enum）→ 用一次取原值得出的基准值做比较，
  // 保证"跨库同口径"的 0/1 采样（哪个变体算暗不影响边长与三格采样的一致性）。
  let probe = @qrc.new_matrix(1)
  let m0 = @qrc.get_module(probe, 0, 0)
  sample(q.matrix.size, fn(x, y) { if @qrc.get_module(q.matrix, x, y) == m0 { 0 } else { 1 } })
}
