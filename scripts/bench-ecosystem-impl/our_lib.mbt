import {
  "TryAndRun-TvT/fast_qr_moonbit/lib",
}

// 本仓库：QRBuilder 链式构造 + 强制版本（ver 是 QR 版本号 3/10/40 中的一档）。
fn build_once(ver : Int) -> Int {
  let v = if ver == 3 { @lib.V03 } else if ver == 10 { @lib.V10 } else { @lib.V40 }
  match @lib.QRBuilder::from_string(INPUT).ecl(H).version(v).build() {
    Ok(q) => sample(q.size(), fn(x, y) { q.get(x, y).byte().to_int() })
    Err(_) => 0
  }
}
