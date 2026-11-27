# 证据 · 宿主 ABI 与下游适配（vs fast_qr wasm-bindgen）

> **状态**：现行　｜　日期：2026-10-14　｜　索引：[docs/README.md](../README.md) §0

## 1. 能否复用 fast_qr 的 wasm-bindgen 胶水？

> **本节回答的问题**：下游（如 `cf-worker-totp-vue`）已有**为 fast_qr 写好的 wasm-bindgen 胶水**
> （`fast_qr.js`，664 行）。能否让本库的 wasm 产物**在 ABI 层面装作 fast_qr**，把那份胶水直接复用？
>
> **一句话结论**：**不能。** 不是「不愿实现」，而是 MoonBit 的 wasm 导出模型在
> **三处硬约束**上与 wasm-bindgen ABI 不兼容（§1.3 给出逐条实测）。可行的方向不是「伪装 ABI」，
> 而是「**换掉那 422 行调用代码、沿用调用形态**」——前端侧对外只暴露两个函数，签名与语义不变（§1.6）。
>
> 证据均来自**本机实跑**（moon `0.1.20261012` / Node v24.21.0），复现命令见 §1.7。
> §2 追加：下游在 ISSUE #30 的两条宿主契约描述**经复核有误**（`_` 常量是正确性契约不是样板、
> 体积口径不对称），更正与判据脚本同节点。
> §3 追加：**两个后端各自的适配形态**——`wasm-gc` 宿主零搬运（真正「换加载器就完了」），
> `wasm`(WASI) 宿主须自建内存搬运、且实测 wasm 堆**只增不减**（长驻服务须周期性重建 Instance）。
> 四段判据固化为 `scripts/svg-probe-abi.mjs` + `svg-probe-mem.mjs`，样本加载器 `svg-probe-loader.mjs`。

### 1.1 两个产物各导出了什么（实读导出表）

**参考侧 `fast_qr@0.13.0`（npm 分发，wasm-bindgen 生成）**：

| 导出 | 类型 | 说明 |
|------|------|------|
| `memory` | memory | 线性内存（宿主显式持有） |
| `__wbindgen_malloc` / `_realloc` / `_free` | function | 线性内存分配器族（宿主写字符串用） |
| `__wbindgen_start` | function | 实例化后初始化（含 `_init_externref_table`） |
| `__wbindgen_export_0` | table | externref 表 |
| `qr` | function | `(ptr,len) -> [ptr,len]`，返回 `Uint8Array` 数据 |
| `qr_svg` | function | `(ptr,len,optionsPtr) -> [ptr,len]`，返回 SVG 字符串 |
| `svgoptions_*` | function ×13 | 句柄式 setter（`shape`/`margin`/`shape_color`/`image_*`/`ecl`/`version`…） |

导入面**只有两条**：`wbg.__wbindgen_init_externref_table`、`wbg.__wbindgen_throw`。

**本库两个后端（实读 `cmd/host-probe` 产物）**：

| 目标 | 导出 | 导入 |
|------|------|------|
| `wasm-gc` | `qr_generate`、`qr_checksum`（**仅此 2 个**） | `wasm:js-string.*`（4 条）+ `_` 命名空间字符串常量（10 条） |
| `wasm`(WASI) | `memory`、`qr_generate`、`qr_checksum` | 无（纯 WASI 或空导入） |

> 表格给的是 `cmd/host-probe` 的导出面；`lib` 作为**库**时导出面更小（见 [项目结构与构建](../01-规格/03-项目结构与构建.md) §1.3）。
> 关键在于：**两个后端都不导出 `__wbindgen_*` 族，且 `qr_svg` 的签名与参考侧不同**。

### 1.2 逐条重放胶水的调用序列（实测，两种后端都跑）

把 `fast_qr.js` 里 `qr_svg(content, options)` 的**真实调用步骤**逐条打到本库产物上：

```
# wasm(WASI) 侧（最接近 wbg 的形态：有 memory、有线性内存指针）
✅ wasm.memory                 → 65536 B
❌ wasm.__wbindgen_malloc      → undefined
❌ wasm.__wbindgen_realloc     → undefined
❌ wasm.__wbindgen_free        → undefined
❌ wasm.__wbindgen_start       → undefined
❌ wasm.qr_svg                 → undefined（本库导出的是 qr_generate，名字/签名都不同）
❌ wasm.svgoptions_new         → undefined
❌ glue call: passStringToWasm0 + qr_svg(ptr,len,opt) → TypeError（第一步 malloc 就没了）

# wasm-gc 侧
❌ 连 wasm.memory 都没有；直接按胶水的方式装载（只提供 { wbg: {...} }）会先撞
   TypeError: WebAssembly.instantiate(): Import #0 "_": module is not an object or function
   （`_` 命名空间来自 imported-string-constants；再往后还会缺 wasm:js-string.*）
```

**结论（实测）**：不是「结果不对」，是**在装载/首个调用就崩**。

### 1.3 三处硬约束（为什么「伪装 ABI」做不到）

我做了**反向实验**：在 `wasm`(WASI) 下新建一个 `foreign_library` 包，**把 wbg 的 5 个名字全部
按原名导出**（`memory` / `__wbindgen_malloc` / `_realloc` / `_free` / `_start`），看能走到哪一步。
结果如下——**名字能对上，语义对不上**：

| # | 约束 | 实测证据 | 影响 |
|:-:|------|----------|------|
| **C1** | **无法返回 `[ptr,len]` 多值** | `pub fn f(x:Int)->(Int,Int)` 编译为 `(param i32) (result i32)`——返回值是**GC 堆上的装箱元组对象指针**，JS 侧拿到的是 `number`，不是 `[number,number]`。胶水 `ret[0]`/`ret[1]` 直接取不到 | `qr_svg`/`qr` 的返回契约**永远对不上** |
| **C2** | **无对外裸内存分配器** | `__wbindgen_malloc` 即便按名导出，也无法返回「宿主可写的线性内存块地址」：core 的 `Bytes`/`FixedArray[Byte]` **只暴露按下标的读写**（`get`/`set`/`unsafe_read_*`）。实测唯一看起来像地址的 `BytesView::start_offset()` **返回的是 `Int` 偏移量**（不是带 `ptr` 语义的地址），且其宿主可见性依赖 wasm 内部对象布局——**不构成「交出裸块」的 API** | 胶水的 `passStringToWasm0` **无法写入字符串** |
| **C3** | **无句柄生命周期** | `svgoptions_new`→`__wbg_svgoptions_free` 这套「裸指针句柄 + 显式 free」模型，在 GC 语言里没有对应物（对象由 GC 管，不暴露裸指针、不可手动 free） | options 链式 setter 面**无法对齐** |

补一条**已可复现的旁证**：即便同名的 3 个 `__wbindgen_*` 函数能导出，`passStringToWasm0` 依然
会**静默写入无效地址**——因为 C2 让返回的「地址」不是真地址。这类失败**不会在编译期暴露**，
只会在运行期变成数据错乱，**比直接 undefined 更危险**。

### 1.4 那「本库自己」的 ABI 是什么？（可用的正确形态）

本库的宿主调用面是**另外两套**，且**已实测可用**（[性能与体积](../02-证据/03-性能与体积.md) §3 就是靠它们量出来的）：

| 后端 | 调用形态 | 传字符串的方式 | 实测 |
|------|----------|----------------|------|
| `wasm-gc` | `qr_generate(content: string, version: number) -> number` | **JS 字符串直传**（`stringref`） | ✅ 41 |
| `wasm`(WASI) | `qr_generate(ptr: number, version: number) -> number` | 宿主自建 `[8B 头(tag=-32,len)] + UTF-16LE` 缓冲区，传数据指针 | ✅ 41 |

两侧取值**逐点一致**（V03 = 41），且与 CLI 面同公式互证（[性能与体积](../02-证据/03-性能与体积.md) §3.4 护栏）。

- **`wasm-gc` 的用法要点**：`WebAssembly.compile(src, {builtins:["js-string"]})` +
  为 `_` 命名空间提供 `{name: name}` 自映射（否则访问字符串字面量 `illegal cast`）。
- **`wasm`(WASI) 的用法要点**：`link.wasm."export-memory-name": "memory"` 才会导出 memory；
  字符串是「**8 字节头 + UTF-16LE**」的线性内存区，宿主拿数据指针当 `String` 实参。
- ⚠️ **WASI 那套布局是「实测确定的 ABI」，不是官方文档承诺**（`moon.pkg` 已注明），
  **换工具链版本必须复核**。

### 1.5 评估结论（三条路，逐条否决）

| 方案 | 可行性 | 否决/采纳理由 |
|------|:------:|---------------|
| **A. 让本库伪装 wbg ABI，直接复用 664 行胶水** | ❌ | §1.3 的 C1/C2/C3 三处硬约束；且失败是**运行期**的，无编译期护栏 |
| **B. 给本库写一个「wbg 兼容胶水」（新胶水反向适配 wbg 语义）** | ❌ | 要让 wbg 语义成立，仍需 C1（多值返回）/C2（裸分配器）——**瓶颈在 wasm 侧，不在 JS 侧**，写多少 JS 都补不上 |
| **C. 换调用代码、沿用调用形态** | ✅ | 胶水里真正承担「调用」的 ≈422 行必须重写；但**对外只暴露两个函数**，签名/语义不变，上层组件**零改动**（§1.6） |

> **可复用的部分**：胶水的 ≈233 行**全是枚举常量表**（`ECL`/`Shape`/`Version`/`ImageBackgroundShape`）——
> 它们本就不承担「调用」，换个加载器照样能用。这正是「**调用形态可复用、调用代码不可复用**」的由来。

### 1.6 落地方案（最小、可验证）——已落地为 `cmd/svg-probe`

**上游（本仓库）**：`cmd/svg-probe` 已入库，就是把「下游实际用到的那一种配置」固化成
`qr_svg(content) -> String`（黑/白/Square/margin=4/ECL=H），选项写死不暴露句柄面——
这同时消掉了 C3 的句柄族与一大部分胶水。包内**不含新逻辑**，全是 `lib` 公共 API（`SvgBuilder::to_str`）：

```mbt
pub fn qr_svg(content : String) -> String {
  match @lib.QRBuilder::from_string(content).ecl(H).build() {
    Ok(q) => @lib.SvgBuilder::default().module_color("#000000")
      .background_color("#ffffff").margin(4).shape(Square).to_str(q)
    Err(_) => ""        // 容量不足 → 空串，对接下游 `if (!svg) throw`
  }
}
```

形态与 `cmd/host-probe` 同构，导出面经源码 `#export_name("qr_svg")` 声明
（moonc 1.0 起 `link.exports` 弃用，[项目结构与构建](../01-规格/03-项目结构与构建.md) §1.3）：

```toml
# cmd/svg-probe/moon.pkg
pkgtype(kind: "foreign_library")
options(link: { "wasm-gc": {
  "use-js-builtin-string": true,        # String ←→ stringref
  "imported-string-constants": "_",     # 字面量走 `_` 命名空间导入
}})
```

**下游（前端）**：`qr.ts` 换成极简加载器（~30 行）；`QrCodeDisplay.vue` / `sanitizeSvg()` /
懒加载拆分 / Workbox 预缓存**全部不变**（因为对外两个函数的签名与语义没变）。

> **本仓库的边界**：这里只负责回答「ABI 兼容是否可行」并给出**上游该提供什么形状**。
> 具体前端改造与体积量测在下游仓库落地（另见 [测试分层与登记处](../02-证据/01-测试分层与数字登记处.md) §1
> 与 [证据链与变异检测](./02-证据链与变异检测.md) §1 的「对外契约」纪律：**换 ABI 必须配一条端到端可解码护栏**）。
> 本仓库只把**上游该提供的入口**固化进 `cmd/svg-probe` 并给出可复现判据（§2）。

### 1.7 复现命令（本节结论全部可重建）

```bash
# ① 看两个产物的导出/导入面
export PATH="$HOME/.moon/bin:$PATH"
moon build cmd/host-probe --target wasm --release
moon build cmd/host-probe --target wasm-gc --release
# 用任意 wasm 工具看导入导出，例如：
node -e 'WebAssembly.compile(require("fs").readFileSync(process.argv[1])).then(m=>{
  console.log("exports:", WebAssembly.Module.exports(m).map(e=>e.name));
  console.log("imports:", WebAssembly.Module.imports(m).map(i=>i.module+"."+i.name));
})' _build/wasm/release/build/cmd/host-probe/host-probe.wasm

# ② 拿到参考侧（npm 分发版）的导出面做对照
npm pack fast_qr && tar xzf fast_qr-*.tgz && ls package/fast_qr_bg.wasm

# ③ 逐条重放胶水调用序列（两种后端都不通过，退出码 1 即结论）
node scripts/abi-probe.mjs _build/wasm/release/build/cmd/host-probe/host-probe.wasm wasi
node scripts/abi-probe.mjs _build/wasm-gc/release/build/cmd/host-probe/host-probe.wasm wbg

# ④ 本库自己的可用调用形态（两侧取值应一致）
node scripts/backend-ab-host.mjs --dir <产物目录>   # wasm-gc 与 wasm(WASI) 逐点 checksum 对比

# ⑤ 本文件 §2 新增结论的判据：`_` 常量是正确性契约 + 「多传被忽略」
moon build cmd/svg-probe --target wasm-gc --release
moon-wasm-opt -Oz --enable-bulk-memory --all-features --disable-custom-descriptors \
  _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm -o /tmp/svg-probe-oz.wasm
node scripts/host-abi-contract.mjs /tmp/svg-probe-oz.wasm      # 退出码 0 = 全部断言通过

# ⑥ 与参考侧的对称 A/B（接口面 / 体积两口径 / 产物可解码）
npm pack fast_qr@0.13.0 && tar xzf fast_qr-0.13.0.tgz && npm i jsqr
node scripts/svg-probe-ab.mjs /tmp/svg-probe-oz.wasm ./package
```

## 2. 宿主契约的两处「说反了」——实测更正（ISSUE #102）

下游 `cf-worker-totp-vue` 在 ISSUE #30 的结论里把宿主契约描述成两条容易误导的话。
本节逐条**实跑复核**后更正；判据脚本 `scripts/host-abi-contract.mjs`（退出码即结论）。

### 2.1 「宿主不用多传参数」——对，但原因不是「多余的无害」

**对的部分**：`qr_svg(content)` 确实是一行调用，`memory` / `__wbindgen_*` 从来不是**参数**
（§1.1–1.3）。**要说清的**：Wasm 实例化收的是**按「模块名 + 导入名」精确匹配的映射**，
这不是「多传无害」的宽容，而是「**没有位置参数这回事**」——

```
实测：把 memory / __wbindgen_malloc / _realloc / _free / _start / spectest 一并传入
      → 实例化照常成功，qr_svg 返回 string 5894 B
对照：完全不给 `_` 命名空间 → TypeError: Import #4 "_": module is not an object or function
```

> 所以正确表述是「**多传被忽略、缺了才崩**」；「多传也无害」容易被读成「传错没关系」，
> 而下一节说明**传错恰恰是最危险的**。

### 2.2 「`_` 自映射就是一行样板」——**错，它是正确性契约**

下游把 `_` 命名空间的 35～36 条导入写成「一行 `imp[name]=name` 的兼容样板」，
并把它类比成「glue 里那套 UTF-8 pass/get 编排的替代」。**实测两处都不准确**：

| 说法 | 实测 |
|------|------|
| 「只是一行兼容样板」 | **名字即内容**（内容编码）。宿主给**错值**不报错，只**静默产出错误产物**——实测把 `#000000` 的值改成 `#000`，`qr_svg` 照常返回、但 SVG 里已不是 `#000000`。**这是正确性契约，不是样板** |
| 「替代了 UTF-8 pass/get」 | 二者职责不同：glue 的 pass/get 是**把 JS 字符串搬进线性内存**（§1.1 的搬运 ABI）；`_` 自映射是**给 wasm 侧的字面量提供宿主字符串对象**。前者换 ABI 后确实消失了（stringref 直传），后者是 stringref 方案**新增**的配套 |
| 「35～36 条」 | 数目取决于是否过优化器：**raw 36 条 / `-Oz` 后 35 条**（`wasm-opt` 折叠掉 `"0123456789abcdefghijklmnopqrstuvwxyz"` 一条）。下游文档两个数字混用，未注明口径 |

**更关键的一点（下游文档完全没提）**：这 35～36 条里**混着错误路径的诊断字符串**，例如

```
"bounds check failed: allocate_len = "
"unexpected char in Alphanumeric mode: "
```

它们是 panic / 诊断消息，happy path 用不到，但**仍参与导入表**。宿主映射错 = 给未来的错误路径埋雷。
把它们笼统称作「排版用的字面量」不准确。

> **缺一条会怎样**：漏掉 `_` 里某一项**不会**导致实例化失败，而是**延迟到调用时才 `RuntimeError: illegal cast`**
> （实测）。即失败是运行期的、且发生在「用到的那个字面量」被求值时——没有编译期护栏。

### 2.3 体积口径：±0.6 个百分点的「不对称优化」

下游报的 **−58.3%** 是拿 `svg-probe` 的 **`-Oz` 产物**比参考侧的 **npm 原样产物**。
参考侧若也过一遍 `-Oz`（71,947 → 70,898 B），同口径为 **−57.7%**。两口径都成立，
但报数时应注明，否则是「我方优化过、对方没优化」。

| 口径 | 参考侧 | `svg-probe` | 缩减 |
|------|-------:|------------:|-----:|
| 参考侧原样 | 71,947 B | 30,015 B | **−58.3%** |
| **两侧同过 `-Oz`（公平口径）** | 70,898 B | 30,015 B | **−57.7%** |

> 另：下游 `wasm-调用方式评审.md` 与 `fast_qr_moonbit-替换评估.md` 内**同一量有多值**
> （glue `17,709 B / 664 行` vs 脚本输出 `17,749 B / 665 行`；Vite 口径 `6,532+87=6,619 B`
> vs 实跑 `6,525+84=6,609 B`；loader `95 B` vs `89 B`）。本地实跑值：
> `fast_qr.js` 源码 **6,525 B（665 行）**、`?url` 壳 **84 B**、合计 **6,609 B**。
> 差异不影响 −61.7% 的结论（以 6,609 算仍为 −61.7%），但**多值并存本身就是漂移**。

### 2.4 排除的路径（实测，避免重复尝试）

| 想法 | 实测结论 |
|------|----------|
| 用 `wasm-opt --string-lifting` 把 35 条 `_` 导入折叠掉 | ❌ 产出的是 `stringref`（非 GC）指令，Node 24 编译即 `Invalid opcode 0xfb`（需 `--experimental-wasm-stringref`）。**当前不可用** |
| 用 `wasm-opt --string-gathering` 减少常量 | ❌ 体积与导入条数均不变（30,015 B / 35 条） |
| 尝试 `"string-constants": true` 选项 | ❌ **不是文档化选项**，静默无效（写成也不会报错，但什么都不做）——别照抄 |
| 宿主给 `_` 常量填占位值 | ❌ 见 §2.2：不崩，但**产出错误二维码** |

## 3. 两个后端如何适配上游服务、实现「无缝替换」？（ISSUE #102 追问）

> **本节回答的问题**：§1.6/§2 只把 `cmd/svg-probe` 做成了 **wasm-gc 单后端**。
> 追问是：**`wasm-gc` 与 `wasm`(WASI) 各自要宿主做什么，才能叫「无缝替换 fast_qr」？**
>
> **一句话结论**：**两个后端都能做到「下游只改加载器、调用代码一行不动」**——
> 因为二者**同源码、同导出名**（`qr_svg(String) -> String`），差别全在**宿主侧字符串搬运**。
> 但代价完全不同，选型是明确的：
>
> | | `wasm-gc`（**推荐**） | `wasm`(WASI)（备选） |
> |---|---|---|
> | 宿主搬运 | **零**：JS 字符串直传（`stringref`） | **宿主自建内存块**：8B 头 + UTF-16LE，传/取指针 |
> | 导出面 | `qr_svg` | `qr_svg` + **`memory`** |
> | 导入面 | `_`（35–36 条字符串常量）+ `wasm:js-string` | **空** |
> | 同口径体积（`-Oz`） | **30,015 B**（−57.7% vs 参考侧） | 39,303 B（−44.6%） |
> | 同实例 2 万次后内存 | 有上界（引擎托管 GC 堆） | **无上界**：分配器只增不减，需周期性重建 Instance |
> | 结 | **默认选它** | 仅在宿主**没有 wasm-GC 提案**时选，且必须配 `reload()` |
>
> 全部数字来自本机实跑（moon `0.1.20261012` / Node v24.21.0）；
> 判据已固化为**两个可执行脚本**（退出码即结论）：
> `scripts/svg-probe-abi.mjs`（接口面 + 同值 + 溢出契约 + 负向）、
> `scripts/svg-probe-mem.mjs`（内存上界/无界，含负向自检）；样本加载器 `scripts/svg-probe-loader.mjs`。

### 3.1 「无缝替换」的判据（先定义，再逐条验）

「无缝」不是形容词，是四条可验的断言。下游（如 `cf-worker-totp-vue`）已有的集成点
——`QrCodeDisplay.vue` / `sanitizeSvg()` / 懒加载拆分 / Workbox 预缓存——**都不许动**。

| # | 判据 | 为什么是它 | 本轮实测 |
|:-:|------|-----------|----------|
| **S1** | 对外**只有一个入口** `qr_svg(content) -> string` | 前端只有一行调用（§2 复核过的前提） | ✅ 两后端同导出名 |
| **S2** | **调用点零改动**：`qr_svg(content)` 字面不变 | 改调用=改组件=改测试=改缓存策略 | ✅ `scripts/svg-probe-loader.mjs` 自动按导出面选路径 |
| **S3** | **产物逐字节相同**（同内容 → 同 SVG） | 否则输出快照/视觉回归会全红，还得解释「为什么不一样」 | ✅ 3 组用例两后端逐字节一致 |
| **S4** | **失败形态一致**：容量溢出同为空串 | 下游 `if (!svg) throw` 分支零改动的前提 | ✅ 两后端同为 `""` |

> S2 是本节最容易被读错的一条：**「调用代码零改动」≠「集成成本为零」**。
> wasm-gc 是两件事都零；wasm(WASI) **只有调用代码零**，宿主必须新写一层内存搬运
> （约 40 行，见 §3.3），并承担 §3.4 的内存治理。**这两笔账必须分开记。**

### 3.2 `wasm-gc`：真正做到「换掉加载器就完了」

同一份 `cmd/svg-probe/main.mbt`，`moon.pkg` 里只写了：

```toml
options(link: { "wasm-gc": {
  "use-js-builtin-string": true,        # String ↔ stringref（JS 字符串直传）
  "imported-string-constants": "_",     # 字面量走 `_` 命名空间导入（§2.2 的正确性契约）
}})
```

（`qr_svg` 的导出经源码 `#export_name` 属性声明——moonc 1.0 起 `link.exports` 弃用，
见 [项目结构与构建](../01-规格/03-项目结构与构建.md) §1.5。）

宿主侧唯一要做对的是**两处**（都在 `svg-probe-loader.mjs` 的 `loadWasmGc`）：

```js
WebAssembly.compile(bytes, { builtins: ["js-string"] });   // ① 开 JS String Builtins
for (const i of imports) if (!i.module.startsWith("wasm:"))
  imports[i.module] ||= {}, imports[i.module][i.name] = i.name;  // ② `_` 自映射：名字即内容
```

之后 `qr_svg(content)` 就是普通函数调用——**字符串直传、字符串直返**，没有指针、没有内存。
这是「无缝」的满分解：S1–S4 全中，且宿主零内存治理。

> **一个易踩的坑（本轮新发现，§3.5 有负向断言）**：`_` 的**条数随优化档变化**
> （raw 36 条 / `-Oz` 35 条），且里面**混着 panic 诊断字符串**（`"bounds check failed: …"`）。
> 宿主不该硬编码任何条数或名单——**遍历导入表生成映射**即可。

> **[项目结构与构建](../01-规格/03-项目结构与构建.md) §1.3 的旧表述需要收窄（本轮实测更正）**：那里写「`imported-string-constants: "_"` 必须写」
> ——**结论对、归因错**。实测：**带上与否，产物逐字节相同**（MD5 一致、大小同为 41,406 B、
> `_` 同为 36 条、`wasm:js-string` 同为 4 条），且**删掉它调用照常成功**。
> 真正的因果是反向的：**开了 `use-js-builtin-string: true`（`String` 走 `stringref`）
> 就必然产生 `_` 导入**，因为 wasm 侧的字面量得有个宿主字符串对象可指，
> 而 JS String Builtins 只提供**操作** stringref 的导入、不提供字面量常量池。
> 故 `imported-string-constants` 在当前 moonc（`v0.10.15`）下是**恒等选项**（写了不多、不写不少），
> 它的价值是**显式声明意图**、并锁住未来编译器版本真用到它时的行为。**留着它，但别再写成「缺了就崩」。**

### 3.3 `wasm`(WASI)：能「调用代码零改动」，但要宿主自己搬指针

WASI 后端下 `String` **不是一个值，是一块线性内存**。`qr_svg` 的 wasm 签名实测为
`(param i32) (result i32)`（`--output-wat` 实读，非推测）：

- **入参**：指向 `{i32 tag, i32 len}` 头**之后**那段 UTF-16LE 数据的指针；
- **返回**：同样形状的指针——所以返回值读法 = **先读 `[ptr-4]` 得码元数，再从 `ptr` 起读 `n` 个 UTF-16LE 码元**。

最小可用的宿主封装（完整版见 `scripts/svg-probe-loader.mjs` 的 `loadWasmWasi`）：

```js
// 一、固定高位槽位（避开静态数据/栈），并确保落在已提交的页里
const need = offset + slotCount * slotSize;
if (mem.buffer.byteLength < need) mem.grow(Math.ceil((need - mem.buffer.byteLength) / 65536));

// 二、写参数：自建 8B 头 + UTF-16LE
const dv = new DataView(mem.buffer);      // ⚠️ 每次现建：调用可能 grow，旧 view 会被 detach
dv.setInt32(ptr - 8, -32, true);          // tag：宿主自建用 -32
dv.setInt32(ptr - 4, units.length, true); // 码元数
for (let i = 0; i < units.length; i++) dv.setUint16(ptr + i * 2, units[i], true);

// 三、调用 + **当次立刻拷贝**返回串（指针不跨调用持有）
const ret = ex.qr_svg(ptr);
const n = new DataView(mem.buffer).getUint32(ret - 4, true);
const s = String.fromCharCode(...new Uint16Array(mem.buffer, ret, n));
```

三个**必须**（缺一即在运行期失败，没有编译期护栏）：

1. `moon.pkg` 必须写 `link.wasm."export-memory-name": "memory"`——**默认不导出 memory**，
   宿主拿不到内存碰都碰不了。
2. 注释里先前记的 `tag = -32` 只对**宿主自建**的常量成立；本次实测 dump 出 wasm 侧字面量的 tag
   是**动态值**（`33`、`25260` 都出现过）。**宿主侧只需知道自己建头该填什么**，
   不要去解释 tag 的语义——它不是公开 ABI。
3. 返回串**当次取走**。实测同一批槽位反复调用时旧指针内容不立刻变形，但这属于实现细节，
   不可依赖（§3.5 不把它写成断言）。

> **「WASI 的 ABI 是实测确定的，不是文档承诺」**——这条纪律 [项目结构与构建](../01-规格/03-项目结构与构建.md) §1.3 与本文件 §1.4 都写过，
> 本节是它的第二次印证。`scripts/svg-probe-abi.mjs` 的 A 段就是防它静默漂移的判据。

### 3.4 「上游服务」的真实约束：WASI 侧内存**只增不减**（本轮最重要的发现）

判据不是「一次调用能不能跑通」，而是「**同一实例反复调 2 万次之后**」。实测（同源码、同 Node 进程）：

```
wasm(WASI)：线性内存只增不减，分配器按 ×2 几何扩容，导出面里**没有任何回收入口**
  扩容量：  1 → 3 → 20 → 58 → 128 → 289 → 611 → 1257 → 2547 次调用时各翻一倍
  4000 次 →  128 MiB；  2 万次 → 约 1 GiB（17408 pages）；**单调不减**
  再跑 4× 次数 → 内存**继续变大**（负向自检，排除采样噪声）

wasm-gc：GC 堆由**引擎**（GC 提案）托管，宿主看不见也无须管
  5 批 × 4000 次后 rss：127 → 191 → 191 → 193 → 193 MiB（**收敛**）
```

**机制**：wasm(WASI) 下 MoonBit 的 `String` 是线性内存里的对象，由 wasm 侧分配器管理；
分配器几何扩容向上走，而**导出面只有 `qr_svg` + `memory`** ⇒ 宿主**没有任何办法触发 wasm 堆回收**。
这不是实现 bug，是「GC 语言 + 无 GC 提案」的结构性结果。

**第二重后果（更容易踩）**：返回的是 **i32 指针**，而内存涨到 i32 寻址上界后指针溢出。
实测约 4 万次调用后 `ret` 达到 `1,369,832,056`（逼近 2³¹），继续跑就抛
`RangeError: Offset is outside the bounds of the DataView`——**失败发生在调用方，不在 wasm 里**。

**唯一可靠的缓解**：**周期性重建 Instance**（`scripts/svg-probe-loader.mjs` 已内置
`autoReloadAtCalls`，默认 2000 次）。实测效果：

| 策略 | 5 万次后 rss | 说明 |
|------|-------------:|------|
| 不重建 | **失败**（指针溢出 / ~1 GiB+） | 长驻服务不可用 |
| 每 2000 次 `reload()` | **281 MB 常数** | wasm-gc 侧 205 MB，同一量级 |

> 结论取向：**上游服务（Cloudflare Worker 等长驻进程）默认选 `wasm-gc`**。
> 选 WASI 的场合只有一个——宿主运行时**没有 wasm-GC 提案**——且必须配 `reload()`，
> 并把「重建 Instance」写进容量规划（实例化成本本身可忽略，见 [性能与体积](../02-证据/03-性能与体积.md) §3.3）。

### 3.5 判据固化为脚本（不是叙述）

两个脚本都是**退出码即结论**，并已接入 `scripts/gates.sh` → `build-and-run.sh`：

```bash
export PATH="$HOME/.moon/bin:$PATH"
moon build cmd/svg-probe --target wasm-gc --release
moon build cmd/svg-probe --target wasm --release

# ① ABI 判据：接口面 / 同值 / 溢出契约 / 负向
node scripts/svg-probe-abi.mjs \
  _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm \
  _build/wasm/release/build/cmd/svg-probe/svg-probe.wasm

# ② 内存行为判据（含负向自检：内存必须「继续变大」才算测到真现象）
node --expose-gc scripts/svg-probe-mem.mjs \
  _build/wasm-gc/release/build/cmd/svg-probe/svg-probe.wasm \
  _build/wasm/release/build/cmd/svg-probe/svg-probe.wasm
```

`svg-probe-abi.mjs` 的四段（缺一段就会漏掉一类「不崩但错」的失败）：

| 段 | 断言 | 为什么负向不可省 |
|:-:|------|-----------------|
| A | 两后端导出面 = `[qr_svg]` / `[memory, qr_svg]`；导入面 = `_`+`wasm:js-string` / 空 | 导出名漂移 ⇒ 下游 `undefined`，第一步就崩 |
| B | 3 组用例两后端**逐字节相同** | 不验就不知道后端是否悄悄改了语义 |
| C | 容量溢出两后端同为 `""` | 溢出若变成 `undefined`/抛错，下游 `if (!svg)` 分支失效 |
| D | ① `_` 给错值**不崩但产物不同**（§2.2）；② WASI 不建头直接传 0 → `memory access out of bounds` | **这两条是「静默出错」，不是崩溃**——只在正向断言下永远看不见 |

### 3.6 下游落地的最小改动（按后端分）

| 后端 | 下游要改的 | 不改的 |
|------|-----------|--------|
| `wasm-gc` | **只换加载器**（`qr.ts` 里的实例化 + `_` 映射，~30 行） | 调用点、组件、`sanitizeSvg()`、懒加载、Workbox、类型声明 |
| `wasm`(WASI) | 换加载器（~40 行，含内存搬运）+ 接一条 `reload()` 定时/计数策略 | 同上（调用点仍是一行 `qr_svg(content)`） |

两后端都可直接复用 `scripts/svg-probe-loader.mjs`（`loadQrSvg` 会按导出面自动选路径），
下游无需自己判断 ABI——**这也是把 loader 放进本仓库、而不是只写文档的原因**。

---
