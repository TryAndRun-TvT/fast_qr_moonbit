// allenli178/moon-qrcode：`core` 包把管线拆成若干 pub 入口，
// 但 `build_matrix` / `place_codewords` / `penalty` 是 **priv**，外部只能整体调用 `encode`。
// 故本实现只有两条路径（自动选掩码 / 固定掩码），阶段粒度到「全量」为止——
// 这一限制本身就是结论的一部分（见 [性能与体积](docs/02-证据/03-性能与体积.md) §4.5）。
import {
  "allenli178/moon-qrcode/core",
}

///|
fn build(ver : Int, fixed : Bool) -> Int {
  let q = if fixed {
    @core.encode(
      INPUT,
      ec_level=@core.EcLevel::H,
      min_version=ver,
      max_version=ver,
      mask=@core.Mask::M0,
    ) catch {
      _ => return 0
    }
  } else {
    @core.encode(INPUT, ec_level=@core.EcLevel::H, min_version=ver, max_version=ver) catch {
      _ => return 0
    }
  }
  sample(q.size(), fn(x, y) { if q.get(x, y) { 1 } else { 0 } })
}

///|
pub fn stage(sel : Int, st : Int, iters : Int) -> Int {
  pathA(sel, iters)
}

///|
pub fn pathA(sel : Int, iters : Int) -> Int {
  let ver = ver_of(sel)
  let mut cs = 0
  let mut i = 0
  while i < iters {
    cs = cs + build(ver, false)
    i = i + 1
  }
  cs
}

///|
pub fn pathB(sel : Int, iters : Int) -> Int {
  let ver = ver_of(sel)
  let mut cs = 0
  let mut i = 0
  while i < iters {
    cs = cs + build(ver, true)
    i = i + 1
  }
  cs
}
