// 本仓库：4 个累计阶段 + 两条路径。
// 阶段切换必须落在**包内**（`internal/*` 对外不可见），故阶段体由 lib 内的探针入口承担：
// `scripts/bench-ecosystem-probe.sh` 会把 `scripts/bench-ecosystem-probe-lib.mbt`
// 临时拷进 `lib/` 参与构建（用完即删，不入库的构建态），本文件只负责循环与导出。
import {
  "TryAndRun-TvT/fast_qr_moonbit/lib",
}

///|
pub fn stage(sel : Int, st : Int, iters : Int) -> Int {
  let ver = ver_of(sel)
  let mut cs = 0
  let mut i = 0
  while i < iters {
    cs = cs + @lib.probe_stage(INPUT, ver, st)
    i = i + 1
  }
  cs
}

///|
pub fn pathA(sel : Int, iters : Int) -> Int {
  let ver = ver_of(sel)
  let mut cs = 0
  let mut i = 0
  while i < iters {
    cs = cs + @lib.probe_path(INPUT, ver, 1)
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
    cs = cs + @lib.probe_path(INPUT, ver, 0)
    i = i + 1
  }
  cs
}
