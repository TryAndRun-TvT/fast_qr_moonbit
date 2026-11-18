# TryAndRun-TvT/fast_qr_moonbit

> 基于 [MoonBit](https://www.moonbitlang.cn/) 的高性能二维码（QR Code）生成库。
> 纯 MoonBit 实现、无外部依赖，与 Rust 参考库 [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr)
> 在基准锚点上**逐字节一致**。

[![mooncakes](https://cnb.cool/svg/badge/mooncakes?message=TryAndRun-TvT%2Ffast_qr_moonbit&color=blue)](https://mooncakes.io/docs/TryAndRun-TvT/fast_qr_moonbit)
[![star](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/badge/star)](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit)
[![fork](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/badge/fork)](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit)
[![latest release](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/badge/release)](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/releases)
[![license](https://cnb.cool/svg/badge/license?message=Apache-2.0&color=green)](./LICENSE)

**项目状态**：功能对齐收口（M0–M3 里程碑 ✅），`moon test` 全绿（含快照与 README 文档测试），
**两个后端（`wasm-gc` 主推 / `wasm`(WASI) 备选）回归均通过**。**文档按域组织**
→ [docs/README.md](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/README.md)。

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/qr-example.svg" alt="由 fast_qr_moonbit 生成的二维码：内容 https://example.com/" width="220" height="220">

示例二维码（内容 `https://example.com/`，由 `SvgBuilder` 生成、**SVG 矢量**，缩放不失真）；
复跑 `moon run cmd/main` 可同时看到终端字符画与 SVG 输出。

| | |
|---|---|
| **语言** | [MoonBit](https://www.moonbitlang.cn/)（`wasm-gc` 主推 · `wasm`(WASI) 备选） |
| **标准** | ISO/IEC 18004 二维码（版本 V01–V40，ECL L/M/Q/H，8 掩码评分择优） |
| **许可** | [Apache-2.0](LICENSE) |
| **参考** | Rust [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr) 移植 |
| **性能/体积** | 单次 build 慢 fast_qr ≈1.0–2.2×（**逐位零差异**）· 库体积约 **0.65×** · 生态内 V10/V40 最快　→ [性能与体积](#性能与体积) |
| **测试** | 三载体分层（黑盒/白盒/文档测试）· 变异检测 + 第三方解码回读全绿　→ [测试](#测试) |

> 本页是**落地页**：只给「能做什么 / 怎么用 / 边界在哪 / 去哪看细节」。
> **全部正文（API 契约、生成管线、测试证据链、性能口径、发布、门禁、历史决策、移植对照）
> 都在 [docs/](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/README.md) 下按域分的 12 篇里**（入口 = 那页的读者路径表）。

---

## 目录

- [功能特性](#功能特性)
- [能力与局限](#能力与局限)
- [快速开始](#快速开始)
- [构建与运行](#构建与运行)
- [性能与体积](#性能与体积)
- [测试](#测试)
- [文档](#文档)
- [项目结构](#项目结构)
- [工程约定与贡献](#工程约定与贡献)
- [License](#license)

---

## 功能特性

- **纯 MoonBit 实现**，无外部依赖，可直接 `moon add` 依赖到你的项目。
- **标准合规**：ISO/IEC 18004 —— 版本 V01–V40、四种纠错级别、三模式自动编码
  （Numeric / Alphanumeric / Byte）+ 自动回退、8 种掩码评分择优。
- **与参考逐字节一致**：矩阵与 fast_qr v0.14.0 在基准锚点上 sha256 零差异，可被第三方解码器读回原文。
- **默认后端 `wasm-gc`**（体积小、三档调用均快），**并列支持 `wasm`(WASI)**——宿主无 GC 提案时的备选。
- **两用接口**：过程式 `QRCode::build` 编排入口 + 链式 `QRBuilder` 便捷构造器。
- **多样输出**：终端字符画（`to_str`/`print`）与 SVG 字符串（`SvgBuilder`，6 种模块形状）。

## 能力与局限

| 能力 | 说明 |
|------|------|
| 编码内容 | **字节（ASCII）** 输入；自动选择 Numeric / Alphanumeric / Byte，也可强制指定模式 |
| 版本/纠错 | 自动最小适配或强制指定版本 V01–V40；ECL 缺省 Quartile(Q)，可显式 L/M/Q/H |
| 掩码 | 自动 8 轮评分择优，或指定固定掩码（走快速路径） |
| 输出 | 终端 Unicode 字符画、SVG 字符串 |

已知局限（完整清单见
[已知局限与明确不做](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/04-元/03-已知局限与明确不做.md)）：

- **编码模式**仅支持 Numeric / Alphanumeric / Byte；**Kanji 模式不支持**（与参考 fast_qr 一致）。
- 输入按 **ASCII 字节** 处理：`from_string` 逐 `Char` 取低字节，非 ASCII 多字节字符**不做编码转换**。
- **支持 `wasm-gc`（主推）+ `wasm`(WASI)（备选）**：`moon.mod` 声明
  `supported_targets = "+wasm-gc +wasm"`；下游 `native`/JS 消费者会被构建系统**直接拒绝**
  （实测 `does not support target backend 'native'`）。`native` 另需系统 C 编译器（当前构建镜像未装）。
- **`wasm-gc` 分发形态要求宿主支持 GC 提案**：如 Node ≥ 22 / V8、启用 GC 的 wasmtime；
  传字符串还需 `js-string` builtins。CLI `println` 依赖 `spectest.print_char`（非标准导入）。
  **故保留 `wasm`(WASI) 作备选**：标准 `wasi_snapshot_preview1`、不要求 GC 提案，
  代价是体积 ≈+28%、宿主传参需自建 UTF-16LE 缓冲区。
- **两后端的语义完全相同**（三基准点校验和逐点一致），差异集中在**体积**；
  性能差在有量级差异：`wasm-gc` 宿主调用面三档均快（V03/V10/V40 = 0.89/0.76/0.68），
  仅 CLI 面 V03 在 Node 上略慢（换 `moonrun` 即反超）——
  见 [性能与体积](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/03-性能与体积.md) §2/§3。
- `QRCode::get/set` **无边界检查**（与参考一致，换取零开销）。

---

## 快速开始

在项目根目录（`moon.mod` 所在处）添加本库为依赖：

```bash
moon add TryAndRun-TvT/fast_qr_moonbit
```

> **发布状态**：**已发布**；本页为**仓库当前文档**，可能领先于线上归档，
> 精确版本以 [mooncakes 页面](https://mooncakes.io/docs/TryAndRun-TvT/fast_qr_moonbit) 为准。

在 `moon.pkg` 中声明依赖并起别名（本库包路径为 `.../lib`，别名默认即目录名 `lib`）：

```toml
import {
  "TryAndRun-TvT/fast_qr_moonbit/lib",
}
```

然后即可用 `QRBuilder` 生成二维码——下面的示例**由门禁真编译真运行**（`mbt check` 文档测试），
可运行版本另见 [`cmd/main/main.mbt`](cmd/main/main.mbt)（`moon run cmd/main` 输出字符画 + SVG）。

```mbt check
///|
test "readme_quick_start" {
  let qr = @lib.QRBuilder::from_string("https://example.com/").build()
  match qr {
    Ok(q) => {
      // V02 → 边长 4*2+17 = 25；访问器返回 Option（手搓 QRCode 无元数据）
      assert_eq(q.size(), 25)
      assert_eq(q.version().unwrap().width(), q.size())
      assert_eq(q.ecl().unwrap(), Q)
      assert_true(q.to_str().length() > 0)
      let svg = @lib.SvgBuilder::default()
        .module_color("#0000ff")
        .background_color("#ffffff")
        .shape(RoundedSquare)
        .to_str(q)
      assert_true(svg.has_prefix("<svg"))
    }
    Err(_) => abort("README 示例内容构建失败")
  }
}
```

> 上面的 `mbt check` 块是 **document test**：`moon test` 会真编译、真运行它——
> 改公共 API 而不同步改示例，测试直接变红。

**公共 API 完整清单**（11 个公共类型 + 3 个 build 入口 + 输出层）
见 [代码事实基线与分层](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/01-代码事实基线与分层.md) §3；
签名以 `moon info` 的 `.mbti` 与 `lib/*.mbt` 为准。

---

## 构建与运行

先安装 MoonBit 工具链：

```bash
curl -fsSL https://cli.moonbitlang.cn/install/unix.sh | bash
export PATH="$HOME/.moon/bin:$PATH"
```

模块根不设实现包（core 式布局）：库包在 `lib/`，CLI 在 `cmd/main/`，构建需显式给包名。

```bash
moon build lib                    # 编译库包（默认后端 wasm-gc）
moon build lib --target wasm      # 另一受支持后端：wasm(WASI)
moon build cmd/main --release     # 编译 CLI
moon run   cmd/main               # 运行 CLI 演示（终端字符画 + SVG）
moon test                         # 运行单元/快照/文档测试（两后端均通过）

bash scripts/bench-backend-ab.sh  # 后端 A/B：wasm-gc vs wasm(WASI)（同源码，体积+两条性能口径）
bash scripts/bench-ecosystem.sh   # 生态横向：mooncakes 上 QR 库同表排序（双后端）
bash scripts/bench-size.sh        # 体积：五档同规则（含 vs fast_qr 同功能锚点）

bash scripts/perf-charts.sh        # 性能图表漂移校验（--write 重画，数据源 scripts/perf/data.mjs）
```

提交前**必须**跑一次本地一键门禁（**没有 push CI**，2026-09-14 移除）：

```bash
bash scripts/gates.sh                 # 全量；支持 STAGES="check test" / SKIP_SLOW=1
```

---

## 性能与体积

> 数字仅作选型与迭代基线，**不代表对 fast_qr 的追赶承诺**。
> 本页只给**图 + 一句读法**；完整表格、参数、统计离散与护栏见
> [性能与体积](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/03-性能与体积.md)。

**先说口径**——每张图右下角都标了它的**采信层**（`L1` 本轮实跑 / `L2` 钉版脚本可复跑 /
`L3` 历史单次记录）与复跑命令；数字本身登记在
[`scripts/perf/data.mjs`](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/scripts/perf/data.mjs)，
图由 `bash scripts/perf-charts.sh --write` 派生、`bash scripts/perf-charts.sh` 校验漂移（改数字不改图 = 门禁红）。

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-meta.svg" alt="性能口径速览：批次、工具链、统计口径与铁律" width="720">

### 和谁比

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-vs-fastqr.svg" alt="vs fast_qr：单次 build 慢多少倍" width="720">

- **vs fast_qr（Rust 参考实现）**：单次 build 慢 **≈1.0–2.2×**，**矩阵逐位 sha256 零差异**；
  差距集中在 8 轮掩码择优主循环，**随版本增大而收窄**（V40H 已逼近 1.0×）。复跑 `bash scripts/bench-host.sh`。

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-ecosystem-v40.svg" alt="同语言生态：V40H 单次生成耗时（wasm-gc）" width="720">

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-ecosystem-scale.svg" alt="同语言生态：三个版本点的相对倍率（本仓库 = 1.0）" width="720">

- **vs 同语言生态**：强制版本组里，V40H 从 3.9 ms 到 20.9 ms（**跨实现 5.3×**）；
  本仓库在 V10/V40 是组内最快，V03 略慢于「小矩阵专精」的实现（0.66×）——
  **单点排名不可外推**，成本结构见下一张图。复跑 `bash scripts/bench-ecosystem.sh`。
- ⚠️ 生态单点脚本 `bench-moonqr.sh` 另记 `moonqr` 为 **2.7–4.3×**（两侧独立进程的 `moonrun` 整程）。
  它与上图的 **2.47–5.35×** 量的是**两种执行形态**，两个数都对，**不要互相印证**。

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-ecosystem-stages.svg" alt="成本花在哪：本仓库 vs moon-qrcode（V40H 分阶段）" width="720">

- **成本花在哪**：编码 + RS 交织只占 4%、建矩阵 2.4%，**8 轮掩码择优占 84%**——
  它既是唯一值得继续优化的一层，也是「谁的循环更紧」真正分胜负的地方。

### 两个后端怎么选

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-backend-size.svg" alt="双后端体积：库口径（cmd/qr-min，-Oz）" width="720">

<img src="https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/git/raw/main/docs/assets/perf-backend-host.svg" alt="双后端宿主调用面：gc/wasi 单次调用比（< 1 = wasm-gc 更快）" width="720">

- **同一个后端换不得的只有体积**：`wasm-gc` 的 `-Oz` 库口径比 WASI 小 **22%**；
  但差值大头是**运行时地板**（263 B vs 2,106 B），QR 业务代码只差 ~18%。
  库对库同功能锚点 vs fast_qr 裸探针 **≈0.65×**（本仓库更小）。复跑 `bash scripts/bench-size.sh`。
- **宿主调用面**（主口径：一次实例化 + 反复带参调用）`wasm-gc` 三档全优 **0.885 / 0.764 / 0.680**；
  两者**语义逐点相同**（三基准点校验和 41 / 81 / 230）。CLI 面上 V03 在 Node 偏慢 +4%~9%，
  换 `moonrun` 即反超（0.80）——属 V8 专属现象，不是后端性质。复跑 `bash scripts/bench-backend-ab.sh`。
- **选型**：默认分发 `wasm-gc`（小、快）；`wasm`(WASI) 留在支持列表，服务「宿主无 GC 提案」的消费者——
  它不是「更快的备选」，而是「更宽的兼容面」。
- **优化状态**：已落地 P0 掩码特化 + P2 评分去闭包/列缓冲 + P2b + **矩阵介质去 `Array` 间接
  （`FixedArray[Int]`，V40 宿主 ≈−15%、体积 ≈−6%）**；已否决「字节窄化加速」（真杠杆是**去二层间接**，不是窄到 byte）。
- **报告纪律**：只引用**同 run 内成对比值**；绝对毫秒绑定 Node 版本与调度态，跨环境不可比。

## 测试

- **分层**：黑盒 `*_test.mbt`（锁公共契约）/ 白盒 `*_wbtest.mbt`（锁实现）/ README `mbt check`（文档测试）。
- **证据链**：变异检测（植入最小缺陷须被检出）+ 第三方解码回读（jsQR 读回原文）+
  黄金值钉版重建 + 与参考 wasm 逐位 sha256 差分。
- **门禁**：`bash scripts/gates.sh`（全量）· 单项 `scripts/test.sh`、`scripts/coverage.sh --floor`。
- **细则**：见 [测试分层与数字登记处](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/01-测试分层与数字登记处.md) ·
  [证据链与变异检测](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/02-证据链与变异检测.md)。

> **用例数与文件数不写进 README**——它们随实现漂移。需要数字时以 `moon test` 实跑为准
> （登记处见 [测试分层与数字登记处](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/01-测试分层与数字登记处.md)）。

---

## 文档

入口：[**docs/README.md**](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/README.md)（按域导航 + 读者路径 + 全量清单）。正文分四个域：

| 域 | 篇目 | 回答的问题 |
|----|------|-----------|
| **规格** | [代码事实基线与分层](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/01-代码事实基线与分层.md) · [生成管线：七个阶段](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/02-生成管线七个阶段.md) · [项目结构与构建](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/03-项目结构与构建.md) | 代码是什么样、怎么构建 |
| **证据** | [测试分层与数字登记处](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/01-测试分层与数字登记处.md) · [证据链与变异检测](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/02-证据链与变异检测.md) · [性能与体积](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/03-性能与体积.md) · [宿主 ABI 与下游适配](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/02-证据/04-宿主ABI与下游适配.md) | 数据与判据是不是真的 |
| **过程** | [发布与复现入口](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/03-过程/01-发布与复现入口.md) · [移植参考（fast_qr）](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/03-过程/02-移植参考-fast_qr.md) | 怎么发布、怎么对照参考实现 |
| **元** | [门禁与脚本](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/04-元/01-门禁与脚本.md) · [历史沿革与决策去向](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/04-元/02-历史沿革与决策去向.md) · [已知局限与明确不做](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/04-元/03-已知局限与明确不做.md) | 门禁怎么跑、为什么这样定 |

现行树 `docs/` **只放这 12 篇**——每一篇都是可引用的口径，没有例外。
早期篇章与旧版单一汇总文档（共 68 篇）已下沉到
[`docs/archive/`](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/archive/)
作为**历史存档**：保留原路径层级让旧引用仍然可达，但**不作口径引用**。

### 链接约定（摘要）

发布归档（mooncakes）**只收录随包分发面**（`README.md` / `LICENSE` / `lib/**` / `cmd/main` 等），
`.moonignore` 排除 `/docs/` 与 `/AGENTS.md`。故本页规则是：**归档内目标用相对链接；`docs/**` 与 `AGENTS.md`
一律用仓库绝对链接**（`https://cnb.cool/.../-/blob/main/...`）；图片资产用 `/-/git/raw/main/...` 绝对直链。
本页**不含**任何 `./docs/**` 相对链接（否则归档读者必 404）。完整纪律与 `publish-check.sh` ⑤ 断言见
[AGENTS.md](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/AGENTS.md) §四。

---

## 项目结构

```
.
├── moon.mod                    # MoonBit 模块配置（唯一元数据源）
├── moon.pkg                    # 模块根空包：README 文档测试宿主（不写库代码）
├── lib/                        # 库包（公共 API）
│   ├── ecl / version / mode / mask.mbt  # 公共枚举（ECL/Version/Mode/Mask）
│   ├── module / qr / qr_build / qr_builder.mbt  # 容器、编排入口、链式构造器
│   ├── helpers / svg / shape.mbt        # 输出层（终端画 + SVG）
│   ├── *_test.mbt / *_wbtest.mbt        # 黑盒测试 / 白盒测试
│   └── internal/               # 实现子包（各带 moon.pkg；不反向依赖 lib）
│       ├── constants/          #   常量表 + 容量/元数据表（叶节点）
│       ├── bitstream/          #   位流缓冲（CompactQR）
│       ├── reedsolomon/        #   GF(256) 除法 + 交织
│       ├── data_encoding/      #   三模式编码 + 自动回退
│       └── matrix/             #   功能图案 / 放置 / 掩码 / 评分
├── cmd/                        # 5 个包：main（CLI）/ bench / qr-min / host-probe / svg-probe
├── docs/                       # 文档（现行：01-规格/02-证据/03-过程/04-元 共 12 篇）
│   └── archive/                #   历史存档（68 篇冻结快照，不作口径）
│   └── assets/                 #   文档资源（qr-example.svg = README 示例码）
├── scripts/                    # 构建/门禁/基准脚本（按角色分组）
├── .githooks/ .cnb.yml         # 可选 Git 钩子 / 云原生构建配置
├── AGENTS.md                   # AI 协作代理指南（贡献前必读）
├── README.mbt.md -> README.md  # 文档测试入口（符号链接；正文在 README.md）
└── LICENSE                     # Apache-2.0
```

> **布局纪律**：模块根只放元数据；库代码一律 `lib/`，实现细节 `lib/internal/`（**不要建 `src/`**）；
> 唯一例外是根空 `moon.pkg`（README 文档测试宿主）；测试放所属包内，`*_test.mbt`（黑盒）与
> `*_wbtest.mbt`（白盒）**不可混用**。详见
> [项目结构与构建](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/03-项目结构与构建.md) §1 ·
> [代码事实基线与分层](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/docs/01-规格/01-代码事实基线与分层.md) §2。

---

## 工程约定与贡献

- **硬性约定（贡献前必读）**：[AGENTS.md](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/blob/main/AGENTS.md)——密钥/Token 永不入库、
  不提交本地配置与构建产物、MoonBit 布局、文档死链零容忍、文档正文只写一处。
- **门禁**：`bash scripts/gates.sh`（一键全量；**没有 push CI**，本地跑是唯一自动闸门）。
- **发布**：`bash scripts/publish.sh`（默认干跑）。凭据属本地私有，**发布不进 CI**。
- **问题与建议**：提交至仓库 [Issue](https://cnb.cool/tryandrun/moonbit_dev/fast_qr_moonbit/-/issues)。
- **Git 钩子（可选）**：`git config core.hooksPath .githooks`（属个人本地配置，仓库不代设）。

---

## License

本项目以 [Apache-2.0](LICENSE) 许可发布。

**第三方致谢**：本库是 [fast_qr v0.14.0](https://github.com/erwanvivien/fast_qr)（MIT 许可）的
MoonBit 移植，其容量/格式/多项式等常量表与算法语义源自该项目。依 MIT 许可要求保留其版权与许可声明：

> MIT License — Copyright (c) 2023 Erwan VIVIEN
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
