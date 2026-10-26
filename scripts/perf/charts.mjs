#!/usr/bin/env node
// 性能图表生成器：把 scripts/perf/data.mjs 的数值画成自包含 SVG，落到 docs/assets/。
//
// 【产出物是**派生物**，不是手写资产】每个 `perf-*.svg` 都能由本脚本逐字节重建：
//   bash scripts/perf-charts.sh --write    # 重画（改完 data.mjs 就跑这条）
//   bash scripts/perf-charts.sh            # 校验（进 gates：产物与数据源不一致即红）
// 纪律与 `docs-index.sh`（索引生成物）一致：**手改 SVG 会被门禁打回**。
//
// 用法: node scripts/perf/charts.mjs [--write|--verify|--print]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATCH, META, SERIES, TIER, VALUES } from './data.mjs';
import { svgDoc, hbar, groupedHbar, stackBar, lineChart, C, text } from './svg.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = path.join(ROOT, 'docs/assets');
const W = 720;

const TIER_LABEL = {
  [TIER.MEASURED]: `L1 本轮实跑（批次 ${BATCH}）`,
  [TIER.REPRO]: 'L2 钉版脚本可复跑（本轮容器缺工具链，未重测）',
  [TIER.PAPER]: 'L3 历史单次记录（来源：性能与体积篇，未在本轮重测）',
};

/// 渲染一个系列 → SVG 文本。未知 kind 直接抛错（宁可炸也不出一张空图）。
export function render(series) {
  const v = VALUES[series.id];
  if (!v) throw new Error(`数据源缺 ${series.id}：先补 scripts/perf/data.mjs 的 VALUES`);
  let chart;
  switch (series.kind) {
    case 'bar': {
      const r = hbar({ width: W, rows: v, unit: series.unit, digits: series.digits, labelW: 210 });
      chart = { height: r.height, body: r.body };
      break;
    }
    case 'grouped': {
      const r = groupedHbar({ width: W, groups: v.groups, rows: v.rows, unit: series.unit, digits: series.digits });
      chart = { height: r.height, body: r.body };
      break;
    }
    case 'stack': {
      const r = stackBar({ width: W, rows: v.map((x) => ({ ...x, stages: x.stages.map((s) => ({ ...s, v: s.v / 1000 })) })), unit: 'ms', digits: series.digits, labelW: 120 });
      chart = { height: r.height, body: r.body };
      break;
    }
    case 'line': {
      const r = lineChart({ width: W, groups: v.groups, rows: v.rows, unit: series.unit, digits: series.digits, baseline: v.baseline });
      chart = { height: r.height, body: r.body };
      break;
    }
    default:
      throw new Error(`未知图表类型 ${series.kind}（${series.id}）`);
  }
  const foot = `数据源 scripts/perf/data.mjs · ${TIER_LABEL[series.tier]} · 复跑 ${series.source}`;
  return svgDoc({ width: W, bodyHeight: chart.height, title: series.title, note: series.note, foot, body: chart.body });
}

/// 一张「总览卡」：把批次元信息与采信层写死进图，防止读者把跨环境的绝对值相除。
export function renderMetaCard() {
  const rows = [
    ['采样批次', META.batch],
    ['工具链 / 宿主', `moon ${META.moon} · node ${META.node}`],
    ['统计口径', `R=${META.reps} 取中位（R=1 离散随表报出）`],
    ['基准输入', `${META.input}（${META.input.length} B）· ECL ${META.ecl} · 强制 V03/V10/V40 · mask 自动择优`],
    ['铁律', '只读同一次 run 内的成对比值；绝对毫秒绑定宿主，跨环境不可相除'],
  ];
  const out = [];
  let y = 4;
  for (const [k, val] of rows) {
    out.push(text(0, y + 10, k, { size: 11, fill: C.muted, weight: 600 }));
    out.push(text(96, y + 10, val, { size: 11, fill: C.ink }));
    y += 18;
  }
  return svgDoc({ width: W, bodyHeight: y + 6, title: '性能口径速览（图表共用）', note: '每张图的图注都标了它的采信层：L1 实跑 / L2 可复跑 / L3 历史记录。', foot: '数据源 scripts/perf/data.mjs（META）', body: out.join('\n') });
}

function build() {
  const files = new Map();
  for (const s of SERIES) files.set(`${s.id}.svg`, render(s));
  files.set('perf-meta.svg', renderMetaCard());
  return files;
}

function main() {
  const mode = process.argv[2] || '--verify';
  const files = build();
  if (mode === '--print') {
    for (const [name, svg] of files) console.log(`\n<!-- ${name} -->\n${svg}`);
    return 0;
  }
  if (mode === '--write') {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const [name, svg] of files) fs.writeFileSync(path.join(OUT_DIR, name), svg);
    console.log(`  已写入 ${files.size} 张图 → docs/assets/（由 scripts/perf/data.mjs 派生，勿手改）`);
    return 0;
  }
  if (mode === '--verify') {
    let bad = 0;
    for (const [name, svg] of files) {
      const f = path.join(OUT_DIR, name);
      if (!fs.existsSync(f)) {
        console.log(`  ❌ 缺图：docs/assets/${name}（bash scripts/perf-charts.sh --write）`);
        bad++;
        continue;
      }
      if (fs.readFileSync(f, 'utf8') !== svg) {
        console.log(`  ❌ 漂移：docs/assets/${name} 与 scripts/perf/data.mjs 不一致`);
        bad++;
      }
    }
    console.log(bad ? `  COUNT=${bad}` : `  ✅ ${files.size} 张性能图表与数据源一致`);
    return bad ? 1 : 0;
  }
  console.error(`用法: node scripts/perf/charts.mjs [--write|--verify|--print]`);
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
