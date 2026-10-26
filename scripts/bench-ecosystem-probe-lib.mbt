/// 分阶段探针的**包内入口**（由 `scripts/bench-ecosystem-probe.sh` 临时拷进 `lib/`，
/// 构建结束即删除；本体不入库）。
///
/// 为什么必须放在 `lib/` 内：探针要按阶段调用 `@data_encoding` / `@reedsolomon` /
/// `@matrix` 的内部管线，而 `internal/*` 对包外不可见（`moon` 的 internal visibility 规则）。
/// 放在 `lib/` 里就能以同包身份直达，且不改任何生产代码。
///
/// 阶段（累计）：
///   0 = 编码 + RS 交织
///   1 = + 建矩阵 + 放置码字 + Format
///   2 = + 8 轮掩码择优（= 库默认路径，止于 packed 矩阵）
///   3 = + 装配回公共容器（`QRCode::build` 全量，与基准驱动同口径）
///
/// `probe_path(fixed)`：0 = 固定掩码（跳过 8 轮择优），1 = 自动选掩码。
/// 二者之差 = 「额外 7 轮评分」的成本，用来横向对比两套评分器。

///|
pub fn probe_stage(input : String, ver : Int32, stage : Int32) -> Int32 {
  let idx = ver - 1
  let ecl = 3 // H
  let bytes : Array[Byte] = []
  for c in input {
    bytes.push(c.to_int().to_byte())
  }
  let mode_idx = @data_encoding.best_encoding(bytes)
  let compact = @data_encoding.encode(bytes, ecl, mode_idx, idx)
  let interleaved = @reedsolomon.structure(compact.data(), ecl, idx)
  let sink = compact.data().length() + interleaved[0].to_int()
  if stage == 0 {
    sink
  } else if stage == 1 {
    let size = idx * 4 + 21
    let m = @matrix.create_matrix(idx)
    @matrix.place_on_matrix_data(m, size, interleaved)
    @matrix.create_matrix_format_info(m, size, ecl, 0)
    m[0]
  } else if stage == 2 {
    let (m, mk) = @matrix.create_auto_qr(interleaved, idx, ecl)
    mk + m[0]
  } else {
    // 阶段 3 = 全量 `QRCode::build`：**只做一次采样**。
    // 注意：绝不能在计时槽里对 `q.data()` 全矩阵求值——那会把「宿主侧消费矩阵」的成本
    // 也算进管线（实测把 V40 放大到 0.8 s/次，纯属探针自身污染）。消费口径与基准驱动一致。
    let q : QRCode = match
      QRCode::build(
        bytes,
        None,
        Some(ECL::H),
        Some(Version::from_int(idx)),
        None,
      ) {
      Ok(q) => q
      Err(_) => return 0
    }
    q.size() + q.get(0, 0).byte().to_int()
  }
}

///|
pub fn probe_path(input : String, ver : Int32, auto : Int32) -> Int32 {
  let idx = ver - 1
  let bytes : Array[Byte] = []
  for c in input {
    bytes.push(c.to_int().to_byte())
  }
  let mask = if auto == 1 { None } else { Some(Mask::from_int(0)) }
  match
    QRCode::build(bytes, None, Some(ECL::H), Some(Version::from_int(idx)), mask) {
    Ok(q) => {
      let n = q.size()
      q.size() + q.get(0, 0).byte().to_int() + q.get(n - 1, n - 1).byte().to_int()
    }
    Err(_) => 0
  }
}
