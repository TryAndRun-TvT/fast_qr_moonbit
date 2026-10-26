import {
  "PaiGack/moonbitqrcode/src/lib",
}

// PaiGack/moonbitqrcode 0.1.0：`LibLevel` 是 abstract enum（构造器对外不可见），
// 只暴露 `encode_low/medium/high` 三个封装；其中 `encode_high` 实为 **M 级**（见附录说明）。
// 该实现**无强制版本**（自动选最小版本）、**mask 固定 0**（不做择优）→ 只作附录中的限速项，
// 不与强制版本组同表比较（见 docs/02-证据/03-性能与体积.md §4）。
fn build_once(_ver : Int) -> Int {
  let q = @lib.encode_high(INPUT)
  sample(q.size(), fn(x, y) { if q.is_black(x, y) { 1 } else { 0 } })
}
