///|
/// cmd/svg-probe —— 面向「JS 宿主直接调用」的 SVG 输出入口（ISSUE #102 §15.8）。
///
/// 与 `cmd/host-probe` 的关系：同是 `foreign_library`，差别在**导出面**——
///   host-probe 导 `qr_generate`/`qr_checksum`（返回校验和，供性能口径用），
///   本包只导 `qr_svg`（返回 SVG 字符串，供下游渲染用）。
///
/// 为什么需要一个包装：SVG 能力**本就在 `lib` 公共面**（`SvgBuilder::to_str`）——
///   本包不含任何新逻辑，只是给同一份能力换一个「JS 能直接调」的入口形态，
///   并把下游恒定的选项（黑/白/Square/margin=4/ECL=H）在上游写死。
///
/// 宿主契约（实测，见 docs/项目汇总文档.md §15.8）：
///   ① `WebAssembly.compile(src, { builtins: ["js-string"] })`；
///   ② 为 `_` 命名空间提供 `{ 导入名: 导入名 }` 自映射——**这是正确性契约**：
///      名字即内容，给错值不报错、只产出错误 SVG；
///   ③ 无需 `memory`、无需 malloc 族、无需 `spectest`；多余的 imports 字段会被忽略。

///|
/// 把内容编码为二维码 SVG；选项固定为黑模块 / 白底 / Square / margin=4 / ECL=H。
///
/// 超出容量时返回空串 —— 下游既有 `if (!svg) throw` 分支可零改动复用。
pub fn qr_svg(content : String) -> String {
  match @lib.QRBuilder::from_string(content).ecl(H).build() {
    Ok(q) =>
      @lib.SvgBuilder::default()
      .module_color("#000000")
      .background_color("#ffffff")
      .margin(4)
      .shape(Square)
      .to_str(q)
    Err(_) => ""
  }
}
