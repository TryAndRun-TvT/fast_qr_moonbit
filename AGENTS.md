# AGENTS.md — AI 协作代理仓库指南

> 文件名对齐 MoonBit 官方 `moon new` 生成的 `AGENTS.md`（单一事实源，仓库不再提供小写名符号链接）。

> 本文件为在本仓库（MoonBit 项目 `fast_qr_moonbit`）工作的 AI 编码代理提供硬性约定。
> 请优先遵守；违反可能导致密钥泄露或构建破坏。

---

## 一、Git 安全（最高优先级）—— 避免密钥 / 私人配置入库

1. **API Key / Token / Secret 永不写入任何入库文件**
   - 不得写入源码常量、配置文件、文档示例。
   - 本仓库当前为纯本地库项目；若将来接入需在 CI 中部署的服务，
     密钥一律走平台 Secret 注入，**不得**写入 `.cnb.yml` 的 `vars` 或任何跟踪文件。
2. **永不提交本地 Secret / 私人配置**
   - `.env*` / `.dev.vars*` / `.gitignore` 中声明的本地文件，**禁止** `git add -f` 强制添加。
   - 本地/私人配置保持未提交状态（`git status` 显示 `M` 属预期，**切勿 `git add`**）。
3. **不得入库构建产物**
   - `_build/`、`*.wasm`、`*.js`、`*.mbti` 均已 gitignore。
   - `moon info` 会生成 `*.mbti`，属构建产物，禁止提交。
4. **提交前自查**
   - `git status` + `git diff`：确认暂存区无 Secret、私人配置、构建产物混入。

---

## 二、MoonBit 项目约定

### 1. 包与文件放置（方案 3 布局，对齐 core）

- **模块根只放元数据**（`moon.mod` / `README.md` / `docs/` 等）；库包统一放 `lib/`，
  实现细节藏 `lib/internal/`。
- **模块根唯一例外 = 空 `moon.pkg`**（README 文档测试宿主）：它是 README「示例即测试」落地的前提——
  `mbt check` 代码块由 `moon check`/`moon test` 当作文档测试运行，而模块根的 `.md` **只有归属到某个包才会被扫描**。
  **布局方向（2026-09-14 v4 回正）**：`README.md` 是**实体正文**，`README.mbt.md` 是指向它的**符号链接**
  （文档测试只认文件名恰为 `README.mbt.md` 的 markdown；而 `README.md` 若为符号链接，
  平台/blob/raw/不解析链接的宿主只会读到存根文本，落地页即劣化）。
  该包**不含任何实现、不导出 API**（`boundary` 仍由 `lib/` 承担），
  已用 `warnings = "-29"` 关掉「声明 `@lib` 但只在文档测试里使用」的 `unused_package` 告警。
  **不要把库代码放进根包。**
- 包按目录组织，每个目录一个 `moon.pkg`。
- 公共文件统一放 `lib/`，`.mbt` 文件名可任取、按职责命名（如 ecl/version/mode/mask/module/
  qr/qr_build/qr_builder/helpers/shape/svg）；MoonBit 同包共享命名空间，**不设「入口注释文件」**
  （公共 API 总览由 `README.md` + [代码事实基线与分层](docs/01-规格/01-代码事实基线与分层.md) §3 承载）。
- 测试文件放**所属包目录内**，分两类，**不可混用**：

  | 文件 | 运行位置 | 可访问范围 |
  |------|---------|-----------|
  | `*_test.mbt` | 包**外**（黑盒） | 仅 `pub` 导出的公共 API；用 `@lib` 别名引用本包（别名 = 目录名 `lib`，自动可用） |
  | `*_wbtest.mbt` | 包**内**（白盒） | 私有函数与内部实现，无需 `pub` 导出 |

- CLI 可执行包固定为 `cmd/main/`，其 `moon.pkg` 需写 `pkgtype(kind: "executable")`。
- 弃用代码统一放各目录的 `deprecated.mbt`。

#### 注释纪律（ISSUE #63 第 7 轮体检结论）

1. **文档注释必须紧跟声明**：`///|` 开块 → `///` 文档行 → **直接**接声明。
   **不要**在文档块与声明之间再插一个 `///|`——那会让文档**悬空**，
   `moon check`/`coverage`/`mutation` 都看不见，但 `moon doc` 会**静默丢弃**它
   （渲染出的条目说明为空）。空 `///|` 块（后无内容）一律删除。
2. **注释描述「现在」，不写「变更史」**：不写「S11 v4 删除了 X」「原 `a.mbt` 已合并」这类
   changelog——那是提交历史与文档的职责。属于**保留项**的是
   「对应参考 fast_qr v0.14.0 `src/xxx.rs`（roadmap 批次 BN）」这类**移植对照锚**（见 §五）。
3. **裸魔数要具名**：有语义的常量（如固定缓冲容量）用 `const` 命名并注明来源，
   不要在代码与注释里重复裸数字。
4. **改代码必须同步改注释**：函数改了行为而注释没改 = 制造「过期注释」。
   判定口径与逐文件注释含量见 [代码事实基线与分层](docs/01-规格/01-代码事实基线与分层.md) §1.2 / §1.3。
- 依赖方向无环：`lib` 可 import `lib/internal/*`，internal 永不反向 import `lib`（MoonBit 禁止 import 环）。

### 2. 依赖声明

- 跨包依赖在**使用方**的 `moon.pkg` 中声明（库包路径为 `.../lib`）：

  ```toml
  import {
    "TryAndRun-TvT/fast_qr_moonbit/lib" @lib,
  }
  ```

- **声明后必须使用**：若声明了 `@lib` 却未实际使用，会触发 `unused_package` 告警
  并导致 `moon check` 失败。骨架阶段若无 API 可调用，**不要提前声明**。

### 3. 后端与构建

- 模块声明 `supported_targets = "+wasm-gc +wasm"`（**`js` 已按项目决策移除**），
  默认 `preferred_target = "wasm-gc"`。
- **主推 `wasm-gc`**（实测体积更小 22%、宿主调用面三档更快），
  **`wasm`(WASI) 为并列支持的备选**（宿主面更宽：标准 `wasi_snapshot_preview1`，不要求 GC 提案）。
  两者语义逐点相同，成对数据与选型结论见 [性能与体积](docs/02-证据/03-性能与体积.md) §2/§3。
- 构建需显式指定包与后端：`moon build cmd/main --target wasm-gc --release`
  （模块根无包，构建需显式给包名）。
- **`native` 后端需系统 C 编译器**（`cc` / `gcc` / `clang`）。当前环境缺失，
  在修复前**不得**把 native 阶段写进 CI 必选流程。
- 代码块以 `///|` 分隔块风格组织，块间顺序无关。

### 4. 收尾检查

每次改动后执行：

```bash
export PATH="$HOME/.moon/bin:$PATH"
moon fmt && moon info && moon check --deny-warn && moon test
bash scripts/warn0073.sh   # 0073 全仓零命中（含负向自检）——见 docs/01-规格/03-项目结构与构建.md §1.5
# 后端回归（release，显式构建 lib 与 cmd/main；两个受支持后端都要过；js 已移除）
for t in wasm-gc wasm; do moon build lib --target $t --release; moon build cmd/main --target $t --release; moon test --target $t; done
```

> **README 也是被测试的代码**：`README.md` 的 `mbt check` 代码块是**文档测试**
> （经 `README.mbt.md` 符号链接被扫描），`moon check` / `moon test` 会真编译、真运行。
> 改公共 API 而不同步改 README 示例 → **`moon test` 直接变红**。这是刻意的：
> README 示例过去只能靠人工实测，现在由门禁兜底（见 [代码事实基线与分层](docs/01-规格/01-代码事实基线与分层.md) §3 与 [README 优化-冗余清理与最佳实践](docs/archive/04-元/README优化-冗余清理与最佳实践.md)（归档篇））。

> **push CI 已于 2026-09-14 移除**（每次推送重复全量构建+测试，资源收益不成比例）。
> 原 CI 阶段（fmt / check / warn0073 / test / docs-link-check / test-scale / build-and-run /
> diff-gate / publish-check）**脚本均在 `scripts/` 下**，改为本地/发布前按需执行：
>
> ```bash
> bash scripts/gates.sh                        # 一键全量门禁（等价于原 push 流水线）
> STAGES="check test" bash scripts/gates.sh    # 只跑指定阶段
> SKIP_SLOW=1        bash scripts/gates.sh    # 跳过 build-and-run
> bash scripts/publish.sh                     # 发布：默认干跑（--publish 才真发）
> ```
>
> 因此在推送前本地跑 `gates.sh`（或启用本地钩子）是**唯一**的自动质量闸门，不可省略。
> 可选启用本地钩子：
> `git config core.hooksPath .githooks`（属个人本地配置，仓库不代设）。

- `moon fmt` 会就地格式化（含 `moon.mod` / `moon.pkg`），提交前务必执行。
- `moon info` 生成的 `*.mbti` 是包的对外接口快照：若 `.mbti` 无变化，
  说明改动未影响对外可见接口，通常属安全重构。

---

## 三、测试约定（S10 收口）

### 1. 三载体分工

| 载体 | 运行位置 | 可访问范围 | 用途 |
|------|---------|-----------|------|
| `*_test.mbt` | 包**外**（黑盒） | 仅 `pub` API | 锁公共契约 |
| `*_wbtest.mbt` | 包**内**（白盒） | 私有实现 | 锁实现细节 |
| 源码内联 `test {}` | 包内 | 私有 | 贴近实现的单行不变量（当前未使用） |

测试文件放**所属包目录内**；单测试文件 ≤800 行（`bash scripts/test-scale.sh` 校验），超长按主题拆分。

### 2. 七条铁律（详见 [测试分层与数字登记处](docs/02-证据/01-测试分层与数字登记处.md) §1 与
[证据链与变异检测](docs/02-证据/02-证据链与变异检测.md) §2）

1. **黄金值必须有脚本出处**：参考值一律由 `scripts/` 下生成器在**钉版参考**
   （fast_qr commit `53e8c99`）上产出，禁止手抄、禁止「跑一遍写下自己的输出」；
   可用 `bash scripts/gen-goldens.sh --verify` 校验未漂移。
2. **黑盒锁契约、白盒锁实现**：公共 API 语义变化必须先体现在 `*_test.mbt`。
3. **禁止 `actual == actual`**：断言两端不得来自同一段实现逻辑。
4. **每个断言可定位**：失败信息须能指出模块 + 函数 + 行/列/格 + 版本/ECL 等参数。
5. **负向优先于正向**：先证明「测试能红」（`bash scripts/test-audit.sh mutation`），再谈覆盖率；
   禁止把运行结果拼成断言字符串。
6. **真值集合而非用例数**：评审看「独立真值点数 / 参数叉积」，拒绝机械展开的重复断言。
7. **测试不得有破坏性副作用**：不写临时文件、不改全局状态、不依赖执行顺序。

### 3. 例行检查

```bash
bash scripts/test.sh          # moon test（黑盒 + 白盒）
bash scripts/test-scale.sh    # 单测试文件 ≤800 行护栏（进 gates）
bash scripts/docs-link-check.sh       # 文档互链死链检查（进 gates）
bash scripts/docs-ref-check.sh        # 章节引用门禁：`S<N>x §M` 与「[标签](X.md) §M」两种写法都要存在该节
bash scripts/docs-index.sh --verify   # 索引 §3 清单与实跑一致（生成物，勿手改）
bash scripts/docs-consistency.sh      # 文档一致性（状态/计数/版本/索引/规模）
bash scripts/docs-date-check.sh       # 状态头日期漂移**提示**（仅警告，永不阻断）
bash scripts/test-audit.sh mutation   # 变异检测：确认「实现被改坏时有测试变红」
bash scripts/test-audit.sh decode     # 第三方解码回读（jsqr；含 T3-d 54 组语料）
bash scripts/gen-goldens.sh --verify  # 黄金值未漂移（需 fast_qr 检出）
bash scripts/diff-gate.sh     # 与参考 wasm 逐位 sha256（无制品时显式 skipped）
bash scripts/coverage.sh              # 覆盖率报告（T5-a，仅报告）
bash scripts/coverage.sh --floor      # 覆盖率不下降门禁（T5-b）
bash scripts/toolchain-probe.sh       # 工具链版本 + **全部**告警（含默认关闭）+ 依赖图（只读/非阻断）
```

> 新增/修改一个模块的实现后，建议重跑 `test-audit.sh mutation`，确认该模块仍有有效测试。
>
> **工具链漂移（适配评估 §6-P4）**：每次 `moon upgrade`、或改动 `scripts/setup-moonbit.sh` 后，必跑
> `bash scripts/toolchain-probe.sh`——工具链升级会让**默认开启**的新告警直接砸红门禁，
> 而**默认关闭**的告警（如 `0073`/`0074`）平时看不见，只能靠 `--warn-list +a` 提前发现。
> 本仓**未钉版**（官方 CLI 只提供 `latest`/`nightly` 通道，具体版本 404），
> 故 `setup-moonbit.sh` 采用「装 `latest` + 版本断言」把漂移显式化；判定与处置见
> [项目结构与构建](docs/01-规格/03-项目结构与构建.md) §1.5（工具链升级适配清单）。

### 4. 变异检测 / 黄金值的操作纪律（v4 补充，均为实跑踩坑）

- **跑变异检测前 `lib/` 必须干净**：脚本会就地改写并 `git checkout -- lib/` 还原，
  **未提交的改动会被一并清掉**。脚本自带校验，但人工 `git commit` 前请再 `git status -- lib/` 看一眼
  （本环境曾把「被变异状态」的源码误提交）。
- **`set -e` 与 `moon test`**：`moon test` 在有失败用例时返回非 0，`set -e` 下必须
  `out="$(moon test ... || true)"` 兜住，否则脚本会**静默退出**（表头打印后一行都没有）。
- **新增变异项必须首跑**：首跑出现 ❌ 是**正常且有价值**的（说明找到了真漏检），
  必须补测到 ✅ 再收口；不要因为「首跑就红」而删掉该变异项。
- **契约型行为要有显式用例**：并列取谁、越界回退到哪、优先级顺序——这类**语义契约**
  不能指望随机夹具撞上，须用「实跑搜出的输入」或穷举显式锁定（如 T2-d2 / T5-b）。
- **参考侧实算器**（`snapshot_gen_*.rs`）需在参考检出内编译，**Rust 侧需系统 C 编译器**；
  优先写成**自包含夹具**，避免依赖参考测试模块的可见性。

### 5. 小步提交纪律（v5 补充，实跑踩坑）

- **每完成一处有意义的改动就 `git commit`**，不要攒到最后统一提交。
  本环境曾出现「改完 `lib/` 后工作区在两次命令之间被还原」，导致修复丢失需重做。
- 这与 §三.4 的「变异检测会 `git checkout -- lib/`」是**两个不同陷阱**：
  前者是审计脚本的**预期行为**，后者是**环境态**——必须靠「小步提交」而不是「小心」来防。

### 6. 覆盖率与文档门禁（v5 新增）

- **T5-b 覆盖率「不下降」**：`bash scripts/coverage.sh --floor` 读取
  `docs/02-证据/01-测试分层与数字登记处.md` 的 `<!-- coverage-floor: lib_uncovered=N -->`
  （只按 `lib/**` 计，**不含 `cmd/*` 探针包**）。新增代码拉高未覆盖行时，
  要么补测（优先负向/契约用例），要么在报告里写明理由并更新该标记——**两条路都要评审可见**。
- **T6-c 文档死链**：`bash scripts/docs-link-check.sh` 检查受版本控制 Markdown 的
  **相对链接**（跳过外链/锚点，忽略代码块）。新增文档须同步更新 `README.md` 的文档索引，否则门禁红。

---

## 四、文档管理

> **2026-10-14 起，正文按目录域组织**：入口是 [docs/README.md](docs/README.md)，
> 正文分四个域——`docs/01-规格/`（代码事实、管线、构建）· `docs/02-证据/`（测试、性能、宿主 ABI）·
> `docs/03-过程/`（发布、移植）· `docs/04-元/`（门禁、历史决策、边界），共 12 篇，**每篇 ≤800 行**。
>
> 沿革：原 67 篇分散文档于 2026-10-10 被**合并**为单一 `项目汇总文档.md`（2,245 行），
> 2026-10-14 按 ISSUE #87 的指正**按域重新拆分**（单篇 2,245 行既超限、又把规格式正文与历史修订混在一处）。
> 那 67 篇原文 + 单一汇总文档（共 68 篇）于 2026-10-14 起**下沉到 `docs/archive/`**，
> 现行树 `docs/` 只留 12 篇可引用的正文——**「现行树里的每一篇都是口径」，没有例外**。

### 4.1 硬约定

- **按域分篇，不按「一次修订」分篇**：新增结论**优先写进已有篇**的对应小节；
  只有当确实出现一整类新的读者意图时，才在**该域内**加一篇（编号顺延），并在
  [docs/README.md](docs/README.md) §0 的读者路径里登记。旧库里有 22 篇是同一主题的连续修订，
  读者无法判断哪份是现行口径——**多份副本正是漂移的来源**。
- **过时不删，下沉归档**：判为过时的文档用 `git mv` 移到 `docs/archive/<原域目录>/`，
  状态头写 `归档`。**不要**在现行树里留「禁止引用」的空壳——那种存根 2026-10-10 留了 68 篇，
  结果索引 85% 的行都在说「别引用我」，读者反而找不到该读的那 12 篇。
- **单篇 ≤800 行，没有豁免**：`docs-consistency.sh` ④ 校验。超限就按主题**同域拆篇**；
  `<!-- summary-allow-long -->` 豁免已于 2026-10-14 撤销（它曾让单篇长到 2,245 行），
  携带该标记的一律判红。
- **不要新建域首页**：`docs/**` 除 `docs/README.md`（入口）外**不得**出现 `README.md`；
  域的介绍写在入口的读者路径表与各篇状态头的 `索引：` 字段里。
- **死链零容忍**：相对链接必须可达（`bash scripts/docs-link-check.sh`）。
- **章节引用必须存在**：`S<N>x §M` 与 `[标签](X.md) §M` 两种写法都须在被引篇目找到该编号标题
  （`bash scripts/docs-ref-check.sh`）。
- **README 正文改 `README.md`，不要改 `README.mbt.md`**：后者是符号链接。
  `README.md` 里的 `mbt check` 示例会被 `moon test` 真编译真运行。
- **改公共 API 必须同步 README 示例与
  [代码事实基线与分层](docs/01-规格/01-代码事实基线与分层.md) §3**：否则 `moon test` 变红（文档测试即门禁）。
- **不要在 README 里写会被写死的计数**（用例数 / 文件数 / 链接条数）：它们随实现漂移。
  需要数字时指向**登记处**（见 §4.2）或实跑命令。
- **发布状态不写死具体版本号**：写「已发布」+ 指向 mooncakes 版本页。
- **纯本地 / 私人配置调整**：只改代码/配置，**不生成、不更新项目文档**。

### 4.2 数字单点化与防漂移

**易变计数与版本号只允许写在各处「登记处」，其余地方一律写「见登记处」，不得复制数字。**

| 数字 | 唯一登记处 | 门禁 |
|------|-----------|------|
| **性能/体积数字**（图表与正文引用） | `scripts/perf/data.mjs`（含批次、采信层 L1/L2/L3） | `perf-charts.sh`（图 = 数据源的派生物） |
| 测试用例计数 | `docs/02-证据/01-测试分层与数字登记处.md` 的 `<!-- test-count: N -->` | `docs-consistency.sh` ② 与 `moon test` 实跑比对 |
| 覆盖率地板 | `docs/02-证据/01-测试分层与数字登记处.md` 的 `<!-- coverage-floor: lib_uncovered=N -->` | `coverage.sh --floor` |
| 版本号 | `moon.mod` 的 `version`（README **不得**写死「发布状态为 X.Y.Z」） | `docs-consistency.sh` ②b |
| 索引篇数与行数 | `scripts/docs-index.sh`（生成物；`--write` 更新、`--verify` 校验，**禁止手改**） | `docs-index.sh --verify` |

**漂移门禁**（均接入 `scripts/gates.sh`）：

- `bash scripts/docs-consistency.sh`——八项断言：
  ① 状态字段（值域 `现行｜历史｜已失效｜归档`；`归档` 只许出现在 `docs/archive/**`；`历史` 须带 `并入：`；头部须有 `日期：` 与 `索引：`）·
  ② 计数漂移 · ②b 版本漂移 · ③ 索引正向（含**摘要区按名链接**）· ③b 索引反查 ·
  ③d 索引链接内容（标签非空、锚点非占位）· ③c 无子目录 `README.md` · ④ 文档规模；
  另有 ⑤ 日期漂移**提示**（非阻断）。
- `bash scripts/docs-ref-check.sh`——**章节引用门禁**。判据（扫描面与被引篇目均**排除 `docs/archive/**`**）：
  ① 被引篇目集合用 `git ls-files docs`（**整目录递归**），不用 `docs/*.md`（会漏子目录，导致映射整体为空＝假绿）；
  ② 路径式还须检查外层目录级写法（漏写 `01-规格/` 等前缀即悬空）；
  ③ `已失效` 篇**不得**当「已删篇」跳过——它指「前提不成立」，**不等于文件不存在**，仍可被 § 引用。
  ④ 节号是**篇内序号**：篇内 `§1` / `§1.2` 来自该篇 H2/H3 标题；跨篇引用写成
  「`[标签](相对路径.md) §N`」，门禁会回查被引篇确有该编号标题（**拆分/挪节后必须同步改引用**）。
- `bash scripts/docs-index.sh --verify`——索引 §3 清单与实跑一致（生成物，禁止手改）。

**门禁纪律**：

- 新增/修改断言必须**负向 + 正向双跑**——注入错误**必红**（负向），且**现状必绿**（正向回归）。
  只跑负向会漏检「判据本身写错」（如 basename 子串匹配、深度 glob 漏层）。
- **判据不得用子串 / glob 近似**：链接判定用**归一化路径精确相等**；文件枚举用 `git ls-files <目录>`。
- **门禁输出不得静默**：取不到实跑数字（如 `moon` 不在 PATH）必须 **fail**，
  且报错要指向**真实原因**（计数解析失败），不要指向看似可信的替罪羊（工具链缺失）。

### 4.3 归档区（`docs/archive/`，`状态 = 归档`）

过时文档的归宿是**归档区**，不是「现行树里挂着但叫你别引用」的空壳：

- **归什么**：被替换、被拆分、结论已并入现行篇的旧篇；史料性质的过程记录（逐版性能复测、
  清理落地、体检报告）——它们回答「当初为什么这样定」，但**不是现在该怎么做**。
- **怎么归**：`git mv docs/<域>/X.md docs/archive/<域>/X.md`（保留原路径层级，便于旧引用可达），
  状态头改成
  `> **状态**：归档　｜　日期：YYYY-MM-DD　｜　索引：[docs/README.md](回到 docs/README.md 的相对路径) §2（归档区）`，
  正文压成一段导读：**这篇讲什么 / 为什么在这里 / 现行篇在哪 / 未删节原文怎么读**。
- **归档纪律**：归档内容**一律不作口径引用**。现行篇里缺结论，是该补现行篇的信号，不是去引归档。
- **门禁口径**：归档区不参与索引覆盖（③）、文档规模（④）、章节引用（A/B）；
  反向断言「归档篇被链进 `docs/README.md`」判红（索引只登现行正文）。
  归档区仍参与 ① 状态字段与死链检查（**可达性不能破**——它是「旧引用落点」的全部意义）。
- **不要新增归档**去替代「写清楚」：归档是历史，不是垃圾桶。

### 4.4 链接纪律

| 链接方位 | 形态 | 兜底门禁 |
|----------|------|---------|
| `README.md` → `docs/**` / `AGENTS.md`（**归档外**） | **仓库绝对链接** | `publish-check.sh` ⑤ |
| `docs/**` 内部互链（仓库内导航面） | **相对链接**（归档篇按目录深度用 `./` / `../`） | `docs-link-check.sh` |
| 图片资产 `docs/assets/**` | README 用 `/-/git/raw/main/...` 绝对直链；docs 内用 `../assets/...` 相对链接 | `publish-check.sh` ⑤（含 HTML `src`）· `docs-link-check.sh` |
| 性能图 `docs/assets/perf-*.svg` | **派生物**：由 `scripts/perf/data.mjs` 经 `bash scripts/perf-charts.sh --write` 生成，**禁止手改 SVG** | `perf-charts.sh`（篡改自检 + 漂移校验，进 `gates`） |
| 锚点 `#fragment` | 仅保留在相对链接或渲染面绝对链接 | 人工 |

**为什么 README 必须用绝对链接**：发布归档（`.moonignore`）**排除** `/docs/` 与 `/AGENTS.md`，
故 README 中指向它们的**相对链接**会在 mooncakes 落地页被重写为
`assets.mooncakes.io/source/.../docs/...` 而 **404**。
归档**内**目标（`README.md` / `LICENSE` / `cmd/main/**`）则保留相对链接。

---

## 五、参考

- 项目文档索引：[docs/README.md](docs/README.md)（**按域导航 + 读者路径 + 全量清单**）→
  [README.md](README.md)「文档索引」表（落地页入口；`README.mbt.md` 为其符号链接）。
- MoonBit 技能库：<https://github.com/moonbitlang/skills>
- MoonBit 构建系统：<https://docs.moonbitlang.com/zh-cn/latest/toolchain/moon/tutorial.html>
