import {
  "naoto24kawa/moonqr/encode",
}

// naoto24kawa/moonqr：encode(text, ec, Some(version)) → Matrix?
fn build_once(ver : Int) -> Int {
  match @encode.encode(INPUT, @encode.EcLevel::H, Some(ver)) {
    Some(m) => sample(m.size, fn(x, y) { if m.get(x, y) { 1 } else { 0 } })
    None => 0
  }
}
