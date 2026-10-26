// 零依赖 SVG 绘图原语：柱状 / 分组柱状 / 折线 / 堆叠条 + 文字与图例。
//
// 【为什么手写 SVG 而不是拉图表库】本仓库的分发面只有 `lib/` + `cmd/main`（`.moonignore`），
//   但门禁脚本仍应零依赖：一张图 = 一个自包含 `<svg>` 文件，任何 Markdown 渲染器都能直接显示，
//   且 diff 可读（矢量、不带 base64 位图）。图表由 `scripts/perf/charts.mjs` 生成、`--verify` 校验。

// 字体栈要能被 XML 属性安全承载：内层引号用单引号，避免 `font-family="…"Segoe UI"…"` 这类非法 XML。
export const FONT = "system-ui, -apple-system, 'Segoe UI', 'Noto Sans CJK SC', sans-serif";
export const C = {
  ink: '#1f2328',
  muted: '#59636e',
  grid: '#d8dee4',
  axis: '#8c959f',
  accent: '#0b6bcb',
  accentSoft: '#cfe3fa',
  other: '#8c959f',
  otherSoft: '#e6eaef',
  warn: '#bf8700',
};

/// 估算字符串像素宽度（CJK 全角按 1em、ASCII 按 0.56em）——图例排布用，避免用 `length` 猜宽度。
export const textWidth = (s, size = 10) =>
  [...String(s)].reduce((w, ch) => w + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.56) * size, 0);

export const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/// 数字缩写：完整小数 + 千分位，不做单位换算（换算会让人以为换了个量）。
export const fmt = (v, digits = 0) =>
  digits > 0 ? v.toFixed(digits) : Math.round(v).toLocaleString('en-US');

export function text(x, y, s, { size = 12, fill = C.ink, anchor = 'start', weight = 400, mono = false } = {}) {
  const family = mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : FONT;
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;
}

export function line(x1, y1, x2, y2, { stroke = C.grid, width = 1, dash = null } = {}) {
  const d = dash ? ` stroke-dasharray="${dash}"` : '';
  return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="${width}"${d}/>`;
}

export function rect(x, y, w, h, { fill = C.accent, rx = 2 } = {}) {
  return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(w, 0).toFixed(1)}" height="${Math.max(h, 0).toFixed(1)}" fill="${fill}" rx="${rx}"/>`;
}

/// 横向柱状图：标签在左、数值在右。用于「几个实现谁快谁慢」这类一眼排序的场景。
export function hbar({ width = 720, rows, max, unit, digits = 0, valueKey = 'v', barH = 26, gap = 14, labelW = 210 }) {
  const padTop = 8;
  const left = labelW + 12;
  const right = 110;
  const plotW = width - left - right;
  const height = padTop + rows.length * (barH + gap) + 28;
  const out = [];
  const m = max ?? Math.max(...rows.map((r) => Number(r[valueKey]) || 0));
  const x0 = left;
  const scale = (v) => (m > 0 ? (v / m) * plotW : 0);
  out.push(line(left - 6, padTop - 4, left - 6, height - gap + 4, { stroke: C.axis }));
  rows.forEach((r, i) => {
    const y = padTop + i * (barH + gap);
    const v = Number(r[valueKey]) || 0;
    const w = scale(v);
    out.push(text(left - 12, y + barH * 0.7, r.label, { anchor: 'end', fill: r.highlight ? C.ink : C.muted, weight: r.highlight ? 600 : 400 }));
    out.push(rect(x0, y, w, barH, { fill: r.highlight ? C.accent : C.other }));
    out.push(text(x0 + w + 8, y + barH * 0.7, `${fmt(v, digits)}${unit ? ' ' + unit : ''}`, { fill: r.highlight ? C.accent : C.ink, weight: r.highlight ? 600 : 400 }));
  });
  return { height, body: out.join('\n') };
}

/// 分组柱状图（横向）：**一行 = 一个实现**，一行内三个分簇（每个版本点一簇）。
/// 这样「同一实现随版本怎么变」和「同一点谁更快」都能在同一行里读出来。
export function groupedHbar({ width = 720, groups, rows, unit, digits = 2, labelW = 210 }) {
  const padTop = 22;
  const bottom = 16;
  const left = labelW + 12;
  const right = 74;
  const plotW = width - left - right;
  const barH = 15;
  const innerGap = 4;
  const clusterGap = 12;
  const rowH = groups.length * (barH + innerGap) + clusterGap;
  const height = padTop + rows.length * rowH + bottom + 18;
  const max = Math.max(...rows.flatMap((r) => r.v));
  const scale = (v) => (max > 0 ? (v / max) * plotW : 0);
  const out = [];
  // 顶部列标签：每个版本点一簇，簇宽 = plotW / 组数
  const colW = plotW / groups.length;
  groups.forEach((g, gi) => {
    out.push(text(left + gi * colW + colW / 2, padTop - 8, g, { anchor: 'middle', fill: C.muted, weight: 600, size: 11 }));
  });
  out.push(line(left - 6, padTop - 2, left - 6, height - bottom + 2, { stroke: C.axis }));
  rows.forEach((r, ri) => {
    const ry = padTop + ri * rowH;
    r.v.forEach((v, gi) => {
      const x = left + gi * colW;
      const y = ry + gi * (barH + innerGap);
      const w = scale(v);
      out.push(rect(x, y, w, barH, { fill: r.highlight ? C.accent : gi === 0 ? C.other : C.otherSoft, rx: 2 }));
      out.push(text(x + w + 6, y + barH * 0.78, `${fmt(v, digits)}${unit === '×' ? '×' : ' ' + unit}`, { size: 10, fill: r.highlight ? C.accent : C.muted }));
    });
    out.push(text(left - 12, ry + barH * 0.9, r.label, { anchor: 'end', size: 11, fill: r.highlight ? C.ink : C.muted, weight: r.highlight ? 600 : 400 }));
  });
  return { height, body: out.join('\n') };
}

/// 堆叠条：一行 = 一个实现，段 = 环节。用于「成本花在哪」。
export function stackBar({ width = 720, rows, unit, digits = 0, labelW = 130, stageColors = null }) {
  const padTop = 26;
  const left = labelW + 12;
  const right = 90;
  const barH = 26;
  const gap = 16;
  const plotW = width - left - right;
  const totals = rows.map((r) => r.stages.reduce((a, s) => a + s.v, 0));
  const max = Math.max(...totals);
  const height = padTop + rows.length * (barH + gap) + 48;
  const scale = (v) => (max > 0 ? (v / max) * plotW : 0);
  const names = rows[0].stages.map((s) => s.name);
  const palette = stageColors ?? [C.accentSoft, '#9ec5f2', C.accent, '#7d8892'];
  const out = [];
  // 图例
  let lx = left;
  names.forEach((n, i) => {
    out.push(rect(lx, padTop - 18, 10, 10, { fill: palette[i % palette.length], rx: 1 }));
    out.push(text(lx + 14, padTop - 9, n, { size: 10, fill: C.muted }));
    lx += 18 + textWidth(n, 10) + 14;
  });
  out.push(line(left - 6, padTop - 4, left - 6, height - 26, { stroke: C.axis }));
  rows.forEach((r, i) => {
    const y = padTop + i * (barH + gap);
    out.push(text(left - 12, y + barH * 0.68, r.label, { anchor: 'end', size: 11, fill: r.highlight ? C.ink : C.muted, weight: r.highlight ? 600 : 400 }));
    let cx = left;
    r.stages.forEach((s, si) => {
      const w = scale(s.v);
      out.push(rect(cx, y, w, barH, { fill: palette[si % palette.length], rx: 0 }));
      cx += w;
    });
    out.push(text(cx + 8, y + barH * 0.68, `${fmt(totals[i], digits)} ${unit}`, { size: 11, fill: C.ink, weight: 600 }));
  });
  return { height, body: out.join('\n') };
}

/// 折线图：横轴为离散点（V03/V10/V40），纵轴为比值；`baseline` 画 1.0 参考线。
export function lineChart({ width = 720, groups, rows, unit, digits = 3, baseline = null, yMin = null, yMax = null }) {
  const padTop = 34;
  const padBottom = 30;
  const left = 56;
  const right = 150;
  const plotW = width - left - right;
  const height = 222;
  const plotH = height - padTop - padBottom;
  const all = rows.flatMap((r) => r.v).concat(baseline === null ? [] : [baseline]);
  const lo = yMin ?? Math.min(...all) * 0.9;
  const hi = yMax ?? Math.max(...all) * 1.06;
  const yScale = (v) => padTop + plotH - ((v - lo) / (hi - lo)) * plotH;
  const xScale = (i) => left + (groups.length === 1 ? plotW / 2 : (i / (groups.length - 1)) * plotW);
  const out = [];
  // y 轴网格 4 档
  for (let k = 0; k <= 4; k++) {
    const v = lo + ((hi - lo) * k) / 4;
    const y = yScale(v);
    out.push(line(left, y, left + plotW, y, { stroke: C.grid }));
    out.push(text(left - 8, y + 4, v.toFixed(2), { size: 10, fill: C.muted, anchor: 'end' }));
  }
  if (baseline !== null) {
    const y = yScale(baseline);
    out.push(line(left, y, left + plotW, y, { stroke: C.accent, width: 1.5, dash: '5 4' }));
    out.push(text(left + plotW + 6, y + 4, `= ${baseline.toFixed(1)}`, { size: 10, fill: C.accent }));
  }
  // X 轴标签贴着绘图区下沿排（不贴整张图的底边：底部还要放两行图注）。
  groups.forEach((g, i) => out.push(text(xScale(i), padTop + plotH + 16, g, { anchor: 'middle', size: 11, fill: C.muted, weight: 600 })));
  rows.forEach((r, ri) => {
    const color = r.highlight ? C.accent : ri === 0 ? C.other : '#b08800';
    const pts = r.v.map((v, i) => [xScale(i), yScale(v)]);
    out.push(`<polyline points="${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2"/>`);
    pts.forEach(([x, y], i) => {
      out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${color}"/>`);
      out.push(text(x, y - 8, `${fmt(r.v[i], digits)}${unit === '×' ? '×' : ''}`, { anchor: 'middle', size: 10, fill: color }));
    });
    // 系列标签放右端（right 预留了宽度，不越界）
    const last = pts[pts.length - 1];
    out.push(text(left + 2, padTop - 18, r.label, { size: 10, fill: color, weight: r.highlight ? 600 : 400 }));
  });
  return { height, body: out.join('\n') };
}

/// 组装完整 SVG：图题 + 图体 + 图注（来源命令、采信层、读法）。
export function svgDoc({ width = 720, bodyHeight, title, note, foot, body }) {
  // 总高 = 标题 40 + 图体 + 图注 44；图注固定在 bodyHeight 之后，绝不与图元重叠。
  const height = 40 + bodyHeight + (note || foot ? 52 : 8);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}" shape-rendering="crispEdges">
<title>${esc(title)}</title>
<rect width="${width}" height="${height}" fill="#ffffff"/>
<text x="0" y="14" font-family="${FONT}" font-size="13" font-weight="600" fill="${C.ink}">${esc(title)}</text>
<g transform="translate(0,40)">
${body}
</g>
${note ? `<text x="0" y="${height - 26}" font-family="${FONT}" font-size="11" fill="${C.muted}">${esc(note)}</text>` : ''}
${foot ? `<text x="0" y="${height - 10}" font-family="${FONT}" font-size="10" fill="${C.muted}">${esc(foot)}</text>` : ''}
</svg>
`;
}
