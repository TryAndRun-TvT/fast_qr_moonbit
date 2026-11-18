// 性能数字的**单一事实源**：图表、README、docs 性能篇里出现的每个数都从这里取。
//
// 【为什么要这个文件】同一批数字此前散落在 README、docs/02-证据/03-性能与体积.md 与各脚本输出里，
//   改一处忘一处就漂移（历史上已发生过：同篇两套值、跨篇口径互串）。故按「数字单点化」纪律：
//   **正文只写「参见数据源」与人读的定性结论，定量值一律由本文件 + scripts/perf/charts.mjs 产出**。
//
// 【每个数字必须可复核】三层采信顺序，任何一层缺证据就不许写进图表：
//   L1 实测：本轮在容器内真跑各基准脚本的 `--json`（产物与产物哈希随数据一起落盘）；
//   L2 复现：有 `source`（钉版脚本/提交）且脚本当前可跑，但本轮容器缺工具链→ 标 `repro`；
//   L3 纸质：只有历史上一次运行的记录（无本轮产物）→ 标 `paper`。
//
// 【禁止】手改数字来「让图好看」：改数就是改 `samples/<batch>/run.json` 或降级并写明理由。
//
// 用法：被 scripts/perf/charts.mjs 读取（`import { BATCH, SERIES } from './data.mjs'`）。
//   抽样脚本：scripts/perf-sample.sh（真跑各基准 → samples/<batch>/run.json）

/// 当前采纳的采样批次（唯一「现行」批次；历史批次留在 BATCH_HISTORY.md 可对照，但不进图表）。
export const BATCH = 's2026-11-19';

/// 采样批次元信息：工具链、宿主、轮次。**绝对毫秒只在这套环境内可比**。
export const META = {
  batch: BATCH,
  date: '2026-11-19',
  moon: '0.1.20261117',      // 新工具链（0.1.20261023 → 0.1.20261117，含 fmt 迁移）
  node: 'v24.22.2',
  reps: 9,                   // R=9 取中位（2026-11-19 生态横向全量重测，R=15 待专项）
  input: 'https://example.com/',  // 20 B
  ecl: 'H',
  host: 'Node 直调 wasm-gc（moonrun 宿主已退役，docs/02-证据/03-性能与体积.md §1 口径纪律）',
  pins: {                    // 生态横向的钉版（本轮全为各库最新版）
    moonqr: '0.2.1',
    qrc: '0.1.3',
    moonqrcode: '0.2.0',
    moonbitqrcode: '0.1.0',
  },
};

/// 数据分层（见文件头）：L1 本轮实跑 / L2 钉版脚本可复跑 / L3 历史单次记录。
export const TIER = { MEASURED: 'L1', REPRO: 'L2', PAPER: 'L3' };

/// 读数形态（docs/02-证据/03-性能与体积.md §1「读数形态纪律」）：
///   **同轮对拍**才允许进对外报告 / L1 登记 / A/B 验收；**单侧**只许开发自测。
///   各口径的对拍对象——层② ↔ fast_qr-wasm32（同一 Node 进程，gc-compare.mjs）；
///   生态横向 ↔ mooncakes 各库（同一 Node 进程交替调用）；
///   层① / 宿主调用面 / 后端 A/B 为单侧口径（自身整程或自身两后端，无跨库比值）。
/// 总编排：bash scripts/bench-suite.sh（一条命令同轮跑全口径）。
export const PAIRED = {
  'bench-layer2': 'fast_qr-wasm32（同进程同尺）',
  'bench-ecosystem': 'mooncakes 各库（同进程交替）',
};

/// 每个系列的**原始数值**。结构与 docs/02-证据/03-性能与体积.md 的表格一一对应
/// （同一批数字，别再各写一遍）。单位见 SERIES.unit；`null` = 该点不可比（不做假插值）。
export const VALUES = {
  // 出处：批次 s2026-11-19 本轮实跑（bash scripts/bench-ecosystem.sh --json，
  //   R=9 取中位、Node 直调 wasm-gc 同进程口径；钉版见 META.pins，经 registry index
  //   核实全为各库最新版）。注意：本轮 wasm(WASI) 后端除 qrc 外全部计时失败（见
  //   docs/02-证据/03-性能与体积.md §4.3 异常注记），本系列只登记 wasm-gc 侧。
  'perf-ecosystem-v40': [
    { label: 'allenli178/moon-qrcode', v: 6.2148, note: '0.2.0（DP 最优分段）；小矩阵专精' },
    { label: 'our-lib（本仓库）', v: 3.1543, highlight: true },
    { label: 'naoto24kawa/moonqr', v: 17.8052, note: '0.2.1' },
  ],
  'perf-ecosystem-scale': {
    groups: ['V03H', 'V10H', 'V40H'],
    rows: [
      { label: 'allenli178/moon-qrcode', v: [0.73, 1.77, 1.97], note: '小矩阵快、大矩阵慢' },
      { label: 'naoto24kawa/moonqr', v: [3.24, 6.12, 5.65] },
    ],
  },
  'perf-ecosystem-stages': [
    // 累计阶段（µs）→ 增量；历史批次 s2026-10-26 的分账（本轮未重测，见 BATCH_HISTORY.md）
    {
      label: 'our-lib',
      highlight: true,
      stages: [
        { name: '编码 + RS 交织', v: 154.7 },
        { name: '建矩阵 + 放置', v: 94.4 },
        { name: '8 轮掩码评分', v: 3277.6 },
        { name: '装配容器', v: 390.8 },
      ],
    },
    {
      label: 'moon-qrcode',
      stages: [
        { name: '编码 + RS 交织', v: 154.7 },
        { name: '建矩阵 + 放置', v: 94.4 },
        { name: '8 轮掩码评分', v: 6869.7 },
        { name: '装配容器', v: 0 },
      ],
    },
  ],
  'perf-backend-size': [
    { label: 'wasm-gc（主推）', v: 29678, highlight: true },
    { label: 'wasm(WASI)（备选）', v: 37928 },
  ],
  'perf-backend-host': {
    groups: ['V03H', 'V10H', 'V40H'],
    rows: [{ label: 'wasm-gc / wasm(WASI)', v: [0.885, 0.764, 0.68] }],
    baseline: 1.0,
  },
  'perf-vs-fastqr': [
    { label: 'V03H（29×29）', v: 2.2 },
    { label: 'V10H（57×57）', v: 1.5 },
    { label: 'V40H（177×177）', v: 1.0 },
  ],
};

/// 图表系列。每个系列 = 一张 SVG + 一段「怎么读」。
/// 字段：id（文件名）/ title（图题）/ kind（bar|grouped|line|stack，决定画法）/ unit / digits（标注小数位）
///      source（复跑命令）/ tier（采信层）/ note（读法，≤2 行，写进图注）
export const SERIES = [
  {
    id: 'perf-ecosystem-v40',
    title: '同语言生态：V40H 单次生成耗时（wasm-gc）',
    kind: 'bar',
    unit: 'ms/次',
    digits: 2,
    source: 'bash scripts/bench-ecosystem.sh',
    tier: TIER.MEASURED,
    note: '强制版本组（moon-qrcode 为 0.2.0 钉版）。V40H 是最大矩阵（177×177），生态内相差 5.7×。',
  },
  {
    id: 'perf-ecosystem-scale',
    title: '同语言生态：三个版本点的相对倍率（本仓库 = 1.0）',
    kind: 'grouped',
    unit: '×',
    digits: 2,
    source: 'bash scripts/bench-ecosystem.sh',
    tier: TIER.MEASURED,
    note: '> 1 = 比本仓库慢。小矩阵专精的实现（0.72×）随版本翻上去，单点排名不可外推。',
  },
  {
    id: 'perf-ecosystem-stages',
    title: '成本花在哪：本仓库 vs moon-qrcode（V40H 分阶段，累计 → 增量）',
    kind: 'stack',
    unit: 'ms/次',
    digits: 2,
    source: 'bash scripts/bench-ecosystem-probe.sh',
    tier: TIER.PAPER,
    note: '8 轮掩码择优占本仓库 84%。它才是唯一值得继续优化的一层。',
  },
  {
    id: 'perf-backend-size',
    title: '双后端体积：库口径（cmd/qr-min，-Oz）',
    kind: 'bar',
    unit: 'B',
    digits: 0,
    source: 'bash scripts/bench-backend-ab.sh',
    tier: TIER.PAPER,
    note: 'wasm-gc 省 22%。差值大头是运行时地板（263 B vs 2,106 B），不是 QR 业务代码。',
  },
  {
    id: 'perf-backend-host',
    title: '双后端宿主调用面：gc/wasi 单次调用比（< 1 = wasm-gc 更快）',
    kind: 'line',
    unit: '×',
    digits: 3,
    source: 'bash scripts/bench-backend-ab.sh（第二节）',
    tier: TIER.PAPER,
    note: '这是宿主嵌入库的真实形态（一次实例化 + 反复带参调用），选型以它为准。',
  },
  {
    id: 'perf-vs-fastqr',
    title: 'vs fast_qr（Rust 参考实现）：单次 build 慢多少倍',
    kind: 'bar',
    unit: '×',
    digits: 2,
    source: 'bash scripts/bench-host.sh',
    tier: TIER.PAPER,
    note: '差距随版本收窄——成本集中在大矩阵的 8 轮掩码择优，那里本库效率相对最高。',
  },
];
