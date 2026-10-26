import {
  "allenli178/moon-qrcode/core",
}

// allenli178/moon-qrcode：@core.encode(text, ec_level=H, min_version/max_version=ver) → QrCode
fn build_once(ver : Int) -> Int {
  let q = @core.encode(INPUT, ec_level=@core.EcLevel::H, min_version=ver, max_version=ver) catch {
    _ => return 0
  }
  sample(q.size(), fn(x, y) { if q.get(x, y) { 1 } else { 0 } })
}
