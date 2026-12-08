import { h, s } from '../render/svg';
import { ramp, textOn } from '../render/color';
import type { CellValue } from '../data/types';
import { compareValues, isColumnRefString, valueKey } from '../data/types';
import type { FieldSpec, QueryField, QueryRow } from '../data/query';
import type { Theme } from '../theme/theme';
import type { IconOptions } from './format';
import { defineVisual } from './registry';
import { emptyState, identityOf } from './common';
import type { RenderContext } from './types';
import { safeColor, safeUrl } from '../utils';

export interface ConditionalRule {
  op: '>' | '>=' | '<' | '<=' | '=' | '<>' | 'between';
  value: number;
  value2?: number;
  color?: string;
  background?: string;
  icon?: string;
}

export interface DataBarOptions {
  /** Bar fill color for positive values (default: theme accent / data color). */
  color?: string;
  /** Bar fill color for negative values (default: theme.bad). */
  negativeColor?: string;
  /** Whether to align around a zero axis when negative values exist (default: true). */
  axis?: boolean;
  /** Zero axis line color (default: theme.axis). */
  axisColor?: string;
  /** Fixed scale minimum. */
  min?: number;
  /** Fixed scale maximum. */
  max?: number;
  /** When true, hides the numeric text and only shows the visual bar. */
  barOnly?: boolean;
  /** Bar fill opacity (0–1, default 0.28). */
  opacity?: number;
}

export interface LinkOptions {
  /** Target url or template. Defaults to cell value if not provided. */
  url?: string;
  /** Whether to open in a new browser tab/window (default: true). */
  openInNewTab?: boolean;
  /** Display label instead of raw URL text. */
  text?: string;
  /** Show an external link icon (default: true). */
  icon?: boolean;
}

export interface ImageOptions {
  /** Maximum image width in pixels. */
  width?: number;
  /** Maximum image height in pixels (default: 28). */
  height?: number;
  /** Object-fit css style (default: 'contain'). */
  fit?: 'contain' | 'cover' | 'fill' | 'none';
  /** Alternative text description. */
  alt?: string;
}

export interface ConditionalFormat {
  dataBars?: boolean | DataBarOptions;
  /** Colour scale on cell background: `true` uses the theme sequential ramp. */
  background?: boolean | { min?: string; mid?: string; max?: string; minValue?: number; midValue?: number; maxValue?: number };
  /** Colour scale on cell text/font: `true` uses the theme sequential ramp. */
  fontColor?: boolean | { min?: string; mid?: string; max?: string; minValue?: number; midValue?: number; maxValue?: number };
  rules?: ConditionalRule[];
  /** ▲ ▼ ● icons by sign, or advanced icon indicator options & rules. */
  icons?: boolean | IconOptions;
  /** Render cell value as an interactive hyperlink. */
  link?: boolean | LinkOptions;
  /** Render cell value (image URL) as an inline image. */
  image?: boolean | ImageOptions;
}

export interface TableSortCriterion {
  col: number;
  dir: 'asc' | 'desc';
}

export interface TableTotalsOptions {
  show?: boolean;
  /** Label for the totals row (default: 'Total'). */
  label?: string;
  /** Position of the totals row (default: 'bottom'). */
  position?: 'top' | 'bottom';
  /** Text color for the totals row. */
  fontColor?: string;
  /** Background color for the totals row. */
  background?: string;
  /** Bold font weight for the totals row (default: true). */
  bold?: boolean;
}

export interface MatrixSubtotalsOptions {
  show?: boolean;
  /** Label prefix or text for subtotals (default: 'Total'). */
  label?: string;
  /** Text color for subtotals. */
  fontColor?: string;
  /** Background color for subtotals. */
  background?: string;
  /** Bold font weight for subtotals (default: true). */
  bold?: boolean;
}

export interface TableGridlinesOptions {
  horizontal?: boolean;
  vertical?: boolean;
  color?: string;
  width?: number;
}

export interface TableFormat {
  totals?: boolean | TableTotalsOptions;
  rowBanding?: boolean;
  wrap?: boolean;
  density?: 'compact' | 'normal' | 'comfortable';
  conditional?: Record<string, ConditionalFormat>;
  /** In-cell sparkline configurations per measure column name. */
  sparklines?: Record<string, SparklineOptions>;
  /** Pixel width per column name. */
  columnWidths?: Record<string, number>;
  pageSize?: number;
  /** Render only the rows in view (default: automatic above 500 rows, off when wrapping). */
  virtualize?: boolean;
  /** Number of leading columns pinned (sticky) to the left during horizontal scrolling. */
  freezeColumns?: number;
  /** Explicit column names or field refs to pin to the left. */
  pinnedColumns?: string[];
  /** Explicit column ordering by column name or field ref. */
  columnOrder?: string[];
  /** Show an interactive in-table search input. */
  search?: boolean;
  /** Alternate row background color. */
  alternateRowColor?: string;
  /** Table header background color. */
  headerBackground?: string;
  /** Table header font color. */
  headerFontColor?: string;
  /** Custom horizontal and vertical gridlines. */
  gridlines?: TableGridlinesOptions;
}

/** Row count above which tables window their rows. */
const VIRTUAL_MIN = 500;
/** Rows rendered beyond each edge of the viewport while windowing. */
const OVERSCAN = 12;
const raf = (cb: () => void): void => void (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 16));

/** Render only the rows in view of `scroller`: spacer rows stand in for everything outside the viewport. */
function windowRows(scroller: HTMLElement, tbody: HTMLElement, count: number, colspan: number, rowEl: (i: number) => HTMLElement): void {
  let rowH = 0;
  const spacer = (height: number) => {
    const tr = h('tr', { class: 'pbi-spacer', 'aria-hidden': 'true' });
    const td = h('td', { colspan });
    td.style.height = `${height}px`;
    tr.append(td);
    return tr;
  };
  let range = '';
  const update = () => {
    const est = rowH || 28;
    const view = scroller.clientHeight || est * 40;
    let first = Math.max(0, Math.floor(scroller.scrollTop / est) - OVERSCAN);
    // keep zebra banding stable: with a top spacer the first data row must have an odd index
    if (first > 0 && first % 2 === 0) first--;
    const last = Math.min(count, first + Math.ceil(view / est) + OVERSCAN * 2);
    if (`${first}:${last}` === range) return;
    range = `${first}:${last}`;
    const els: HTMLElement[] = [];
    if (first > 0) els.push(spacer(first * est));
    for (let ri = first; ri < last; ri++) els.push(rowEl(ri));
    if (last < count) els.push(spacer((count - last) * est));
    tbody.replaceChildren(...els);
    if (!rowH) {
      const measured = (els.find((e) => !e.classList.contains('pbi-spacer')) as HTMLElement | undefined)?.offsetHeight ?? 0;
      if (measured) {
        rowH = measured;
        range = '';
        update();
      }
    }
  };
  update();
  let pending = false;
  scroller.addEventListener('scroll', () => {
    if (pending) return;
    pending = true;
    raf(() => {
      pending = false;
      update();
    });
  });
  // measure real row heights once attached
  raf(() => {
    range = '';
    update();
  });
}

function autoFitColumnWidth(th: HTMLElement): number {
  let maxLen = (th.textContent || '').trim().length;
  let maxScrollW = th.scrollWidth || 0;
  const table = th.closest('table');
  if (table) {
    const ci = (th as HTMLTableCellElement).cellIndex;
    if (ci >= 0) {
      const rows = table.querySelectorAll('tbody tr');
      const sampleSize = Math.min(rows.length, 100);
      for (let i = 0; i < sampleSize; i++) {
        const cell = rows[i]?.children[ci] as HTMLElement | undefined;
        if (cell) {
          const len = (cell.textContent || '').trim().length;
          if (len > maxLen) maxLen = len;
          if (cell.scrollWidth && cell.scrollWidth > maxScrollW) maxScrollW = cell.scrollWidth;
        }
      }
    }
  }
  const estFromText = Math.round(maxLen * 8.5 + 32);
  const estFromScroll = maxScrollW > 0 ? Math.round(maxScrollW + 24) : 0;
  const target = Math.max(estFromText, estFromScroll);
  return Math.max(50, Math.min(600, target));
}

function attachColResizer(
  th: HTMLElement,
  colKey: string,
  initialWidth: number | undefined,
  currentWidths: Record<string, number>,
  ctx: RenderContext,
): void {
  if (initialWidth) {
    th.style.width = `${initialWidth}px`;
    th.style.minWidth = `${initialWidth}px`;
  }
  const resizer = h('span', { class: 'pbi-col-resizer', 'aria-hidden': 'true' });
  resizer.addEventListener('click', (e) => e.stopPropagation());
  resizer.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const autoWidth = autoFitColumnWidth(th);
    th.style.width = `${autoWidth}px`;
    th.style.minWidth = `${autoWidth}px`;
    const hostWidths = ((ctx.host.state as { columnWidths?: Record<string, number> })?.columnWidths) ?? currentWidths;
    const updated = { ...hostWidths, [colKey]: autoWidth };
    ctx.host.setState({ columnWidths: updated });
    ctx.host.emit('columnResize', { column: colKey, width: autoWidth, widths: updated });
  });
  resizer.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width || initialWidth || 120;
    let currentWidth = startWidth;

    const onPointerMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      currentWidth = Math.max(30, Math.round(startWidth + delta));
      th.style.width = `${currentWidth}px`;
      th.style.minWidth = `${currentWidth}px`;
    };

    const onPointerUp = () => {
      window.removeEventListener('pointermove', onPointerMove as EventListener);
      window.removeEventListener('pointerup', onPointerUp as EventListener);
      const hostWidths = ((ctx.host.state as { columnWidths?: Record<string, number> })?.columnWidths) ?? currentWidths;
      const updated = { ...hostWidths, [colKey]: currentWidth };
      ctx.host.setState({ columnWidths: updated });
      ctx.host.emit('columnResize', { column: colKey, width: currentWidth, widths: updated });
    };

    window.addEventListener('pointermove', onPointerMove as EventListener);
    window.addEventListener('pointerup', onPointerUp as EventListener);
  });
  th.append(resizer);
}

function isGroupField(f: FieldSpec): boolean {
  if (typeof f === 'string') return isColumnRefString(f);
  return !!f.field && isColumnRefString(f.field) && !f.aggregation && !f.expression;
}

function ruleMatch(r: ConditionalRule, v: number): boolean {
  switch (r.op) {
    case '>':
      return v > r.value;
    case '>=':
      return v >= r.value;
    case '<':
      return v < r.value;
    case '<=':
      return v <= r.value;
    case '=':
      return v === r.value;
    case '<>':
      return v !== r.value;
    case 'between':
      return v >= r.value && v <= (r.value2 ?? r.value);
  }
}

export interface SparklineOptions {
  type?: 'line' | 'column' | 'area' | 'winloss';
  color?: string;
  negativeColor?: string;
  width?: number;
  height?: number;
  /** Whether to draw dots/markers: true for all points, 'endpoints' for first & last, 'minmax' for extremes. */
  markers?: boolean | 'endpoints' | 'minmax';
  /** Marker dot radius in pixels (default 2). */
  dotRadius?: number;
  /** Area fill opacity (0–1, default 0.18 for type: 'area'). */
  areaOpacity?: number;
  /** Explicit numeric values or historical trend series. */
  values?: number[];
}

function renderMarkers(
  svg: SVGSVGElement,
  values: number[],
  pts: [number, number][],
  opts: SparklineOptions,
  color: string,
  negColor: string,
  dotR: number
): void {
  if (!opts.markers || !values.length) return;
  const n = values.length;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const minIdx = values.indexOf(min);
  const maxIdx = values.lastIndexOf(max);

  pts.forEach(([cx, cy], i) => {
    let show = false;
    let dotColor = color;
    if (opts.markers === true) {
      show = true;
    } else if (opts.markers === 'endpoints') {
      show = i === 0 || i === n - 1;
    } else if (opts.markers === 'minmax') {
      if (i === maxIdx) {
        show = true;
        dotColor = color;
      } else if (i === minIdx) {
        show = true;
        dotColor = negColor;
      }
    }
    if (show) {
      svg.append(s('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: String(dotR),
        fill: dotColor,
        class: 'pbi-sparkline-dot',
      }));
    }
  });
}

export function renderSparkline(values: number[], opts: SparklineOptions = {}): SVGSVGElement {
  const w = opts.width ?? 60;
  const h = opts.height ?? 16;
  const color = opts.color ?? 'currentColor';
  const negColor = opts.negativeColor ?? '#e74c3c';
  const dotR = opts.dotRadius ?? 2;
  const pad = 2;

  const svg = s('svg', {
    width: w,
    height: h,
    class: `pbi-sparkline pbi-sparkline-${opts.type ?? 'line'}`,
    role: 'img',
  });

  if (!values.length) return svg;

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const scaleY = (v: number) => h - pad - ((v - min) / span) * (h - pad * 2);
  const scaleX = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (w - pad * 2);

  if (opts.type === 'column') {
    const colW = Math.max(1.5, (w - pad * 2) / values.length - 1);
    const zeroY = min < 0 && max > 0 ? scaleY(0) : min >= 0 ? h - pad : pad;
    values.forEach((v, i) => {
      const y = scaleY(v);
      const isNeg = v < 0;
      const top = Math.min(y, zeroY);
      const barH = Math.max(1, Math.abs(y - zeroY));
      svg.append(s('rect', {
        x: scaleX(i) - colW / 2,
        y: top,
        width: colW,
        height: barH,
        fill: isNeg ? negColor : color,
      }));
    });
  } else if (opts.type === 'winloss') {
    const colW = Math.max(1.5, (w - pad * 2) / values.length - 1);
    const midY = h / 2;
    const barH = Math.max(1, (h - pad * 2) / 2 - 1);
    values.forEach((v, i) => {
      const isWin = v > 0;
      const isLoss = v < 0;
      const x = scaleX(i) - colW / 2;
      if (isWin) {
        svg.append(s('rect', { x, y: pad, width: colW, height: barH, fill: color }));
      } else if (isLoss) {
        svg.append(s('rect', { x, y: midY + 1, width: colW, height: barH, fill: negColor }));
      } else {
        svg.append(s('rect', { x, y: midY - 0.5, width: colW, height: 1, fill: color, opacity: '0.4' }));
      }
    });
  } else if (opts.type === 'area') {
    const pts: [number, number][] = values.map((v, i) => [scaleX(i), scaleY(v)]);
    const baselineY = min < 0 && max > 0 ? scaleY(0) : h - pad;
    const pathD = `M ${pts[0][0]},${baselineY} ` +
      pts.map(([x, y]) => `L ${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
      ` L ${pts[pts.length - 1][0]},${baselineY} Z`;
    const areaOp = opts.areaOpacity ?? 0.18;
    svg.append(s('path', { d: pathD, fill: color, opacity: String(areaOp) }));

    const linePts = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    svg.append(s('polyline', {
      points: linePts,
      fill: 'none',
      stroke: color,
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }));
    renderMarkers(svg, values, pts, opts, color, negColor, dotR);
  } else {
    const pts: [number, number][] = values.map((v, i) => [scaleX(i), scaleY(v)]);
    const linePts = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    svg.append(s('polyline', {
      points: linePts,
      fill: 'none',
      stroke: color,
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }));
    renderMarkers(svg, values, pts, opts, color, negColor, dotR);
  }
  return svg;
}

function renderIconIndicator(v: number, opts: IconOptions, t: Theme): { el: HTMLElement; align: 'left' | 'right' | 'iconOnly' } | null {
  const align = opts.align ?? 'left';
  if (opts.rules?.length) {
    for (const r of opts.rules) {
      if (ruleMatch(r as ConditionalRule, v)) {
        const iconChar = r.icon ?? (v > 0 ? '▲' : v < 0 ? '▼' : '●');
        const color = r.color;
        const el = h('i', { class: 'pbi-cf-icon', style: color ? `color:${color};` : undefined }, iconChar + ' ');
        return { el, align };
      }
    }
  }
  const set = opts.set ?? 'kpi-shapes';
  let iconChar = '●';
  let cls = 'is-flat';
  let customColor: string | undefined;
  if (set === 'arrows') {
    iconChar = v > 0 ? '▲' : v < 0 ? '▼' : '▶';
    cls = v > 0 ? 'is-good' : v < 0 ? 'is-bad' : 'is-flat';
  } else if (set === 'flags') {
    iconChar = '⚑';
    cls = v > 0 ? 'is-good' : v < 0 ? 'is-bad' : 'is-flat';
  } else if (set === 'stars') {
    iconChar = v > 0 ? '★' : '☆';
    cls = v > 0 ? 'is-good' : 'is-flat';
  } else if (set === 'traffic-lights') {
    iconChar = '●';
    cls = v > 0 ? 'is-good' : v < 0 ? 'is-bad' : 'is-warning';
    customColor = v > 0 ? t.good : v < 0 ? t.bad : t.warning;
  } else {
    // 'kpi-shapes':
    iconChar = v > 0 ? '●' : v < 0 ? '◆' : '▲';
    cls = v > 0 ? 'is-good' : v < 0 ? 'is-bad' : 'is-warning';
    customColor = v > 0 ? t.good : v < 0 ? t.bad : t.warning;
  }
  const el = h('i', { class: `pbi-cf-icon ${cls}`, style: customColor ? `color:${customColor};` : undefined }, iconChar + ' ');
  return { el, align };
}

/** Apply conditional formatting to a value cell. */
export function decorateCell(
  ctx: RenderContext,
  td: HTMLElement,
  cf: ConditionalFormat | undefined,
  v: CellValue,
  stats: { min: number; max: number },
  text: string,
  sparkline?: SparklineOptions & { values: number[] }
): void {
  const span = h('span', { class: 'pbi-cell-text' }, text);
  if (sparkline?.values.length) span.prepend(renderSparkline(sparkline.values, sparkline));

  if (cf?.image && (typeof v === 'string' || v !== null)) {
    const imgCfg = typeof cf.image === 'object' ? cf.image : {};
    const src = safeUrl(typeof v === 'string' ? v : String(v ?? ''), { allowDataImage: true });
    if (src) {
      const imgEl = h('img', {
        class: 'pbi-table-img',
        src,
        alt: imgCfg.alt ?? text,
        style: `max-height:${imgCfg.height ?? 28}px;${imgCfg.width ? `max-width:${imgCfg.width}px;` : ''}object-fit:${imgCfg.fit ?? 'contain'};`,
      }) as HTMLImageElement;
      imgEl.addEventListener('error', () => {
        imgEl.replaceWith(span);
      });
      td.append(imgEl);
      return;
    }
  }

  if (cf?.link) {
    const linkCfg = typeof cf.link === 'object' ? cf.link : {};
    const url = safeUrl(linkCfg.url ?? (typeof v === 'string' ? v : String(v ?? '')));
    if (url) {
      const linkText = linkCfg.text ?? text;
      const a = h('a', {
        class: 'pbi-table-link',
        href: url,
        target: linkCfg.openInNewTab !== false ? '_blank' : '_self',
        rel: 'noopener noreferrer',
      }, linkText);
      if (linkCfg.icon !== false) {
        a.append(h('span', { class: 'pbi-link-icon', 'aria-hidden': 'true', style: 'margin-left:4px;font-size:10px;' }, ' ↗'));
      }
      span.replaceChildren(a);
    }
  }

  if (!cf || typeof v !== 'number') {
    td.append(span);
    return;
  }
  const t = ctx.theme;
  if (cf.background) {
    const minVal = typeof cf.background === 'object' && cf.background.minValue !== undefined ? cf.background.minValue : stats.min;
    const maxVal = typeof cf.background === 'object' && cf.background.maxValue !== undefined ? cf.background.maxValue : stats.max;
    const midVal = typeof cf.background === 'object' ? cf.background.midValue : undefined;
    const stops = typeof cf.background === 'object'
      ? [cf.background.min ?? t.sequential[0], ...(cf.background.mid ? [cf.background.mid] : []), cf.background.max ?? t.sequential[t.sequential.length - 2]]
      : [t.sequential[0], t.sequential[Math.floor(t.sequential.length * 0.7)]];
    let tt: number;
    if (maxVal === minVal) {
      tt = 1;
    } else if (midVal !== undefined && midVal > minVal && midVal < maxVal) {
      if (v <= midVal) {
        tt = 0.5 * Math.max(0, (v - minVal) / (midVal - minVal));
      } else {
        tt = 0.5 + 0.5 * Math.min(1, (v - midVal) / (maxVal - midVal));
      }
    } else {
      tt = Math.max(0, Math.min(1, (v - minVal) / (maxVal - minVal)));
    }
    const bg = ramp(stops, tt);
    td.style.background = bg;
    td.style.color = textOn(bg, t.foreground);
  }
  if (cf.fontColor) {
    const minVal = typeof cf.fontColor === 'object' && cf.fontColor.minValue !== undefined ? cf.fontColor.minValue : stats.min;
    const maxVal = typeof cf.fontColor === 'object' && cf.fontColor.maxValue !== undefined ? cf.fontColor.maxValue : stats.max;
    const midVal = typeof cf.fontColor === 'object' ? cf.fontColor.midValue : undefined;
    const stops = typeof cf.fontColor === 'object'
      ? [cf.fontColor.min ?? t.bad, ...(cf.fontColor.mid ? [cf.fontColor.mid] : []), cf.fontColor.max ?? t.good]
      : [t.bad, t.good];
    let tt: number;
    if (maxVal === minVal) {
      tt = 1;
    } else if (midVal !== undefined && midVal > minVal && midVal < maxVal) {
      if (v <= midVal) {
        tt = 0.5 * Math.max(0, (v - minVal) / (midVal - minVal));
      } else {
        tt = 0.5 + 0.5 * Math.min(1, (v - minVal) / (maxVal - midVal));
      }
    } else {
      tt = Math.max(0, Math.min(1, (v - minVal) / (maxVal - minVal)));
    }
    td.style.color = ramp(stops, tt);
  }
  for (const r of cf.rules ?? [])
    if (ruleMatch(r, v)) {
      if (r.color) td.style.color = r.color;
      if (r.background) td.style.background = r.background;
      if (r.icon) span.prepend(h('i', { class: 'pbi-cf-icon' }, r.icon + ' '));
    }
  if (cf.icons) {
    if (typeof cf.icons === 'object') {
      const res = renderIconIndicator(v, cf.icons, t);
      if (res) {
        if (res.align === 'iconOnly') {
          span.replaceChildren(res.el);
        } else if (res.align === 'right') {
          span.append(h('span', { class: 'pbi-cf-spacer' }, ' '), res.el);
        } else {
          span.prepend(res.el);
        }
      }
    } else {
      span.prepend(h('i', { class: `pbi-cf-icon ${v > 0 ? 'is-good' : v < 0 ? 'is-bad' : 'is-flat'}` }, v > 0 ? '▲ ' : v < 0 ? '▼ ' : '● '));
    }
  }

  if (cf.dataBars) {
    const db = typeof cf.dataBars === 'object' ? cf.dataBars : {};
    const color = safeColor(db.color) || safeColor(ctx.format.colors.default) || safeColor(t.dataColors[0]) || '#2a78d6';
    const neg = safeColor(db.negativeColor) || safeColor(t.bad) || '#d64545';
    const opacity = db.opacity ?? 0.28;
    const showAxis = db.axis !== false;
    const minVal = db.min ?? stats.min;
    const maxVal = db.max ?? stats.max;

    td.classList.add('pbi-databar-cell');

    if (showAxis && minVal < 0 && maxVal > 0) {
      // Bi-directional zero-axis alignment
      const range = maxVal - minVal;
      const zeroPct = (Math.abs(minVal) / range) * 100;

      // Axis marker
      const axisLine = h('i', {
        class: 'pbi-databar-axis',
        style: `left:${zeroPct.toFixed(1)}%;background:${safeColor(db.axisColor) ?? safeColor(t.axis) ?? '#999'}`,
      });
      td.append(axisLine);

      if (v >= 0) {
        const wPct = Math.min(100 - zeroPct, (v / range) * 100);
        td.append(h('i', {
          class: 'pbi-databar is-positive',
          style: `left:${zeroPct.toFixed(1)}%;right:auto;width:${wPct.toFixed(1)}%;background:${color};opacity:${opacity}`,
        }));
      } else {
        const wPct = Math.min(zeroPct, (Math.abs(v) / range) * 100);
        const leftPct = zeroPct - wPct;
        td.append(h('i', {
          class: 'pbi-databar is-negative',
          style: `left:${leftPct.toFixed(1)}%;right:auto;width:${wPct.toFixed(1)}%;background:${neg};opacity:${opacity}`,
        }));
      }
    } else {
      // Unidirectional bar
      const span0 = Math.max(Math.abs(minVal), Math.abs(maxVal)) || 1;
      const pct = Math.min(100, (Math.abs(v) / span0) * 100);
      const isNeg = v < 0;
      td.append(h('i', {
        class: `pbi-databar ${isNeg ? 'is-negative' : 'is-positive'}`,
        style: `width:${pct.toFixed(1)}%;background:${isNeg ? neg : color};opacity:${opacity}`,
      }));
    }

    if (db.barOnly) {
      span.style.visibility = 'hidden';
      span.style.width = '0';
    }
  }

  td.append(span);
}

function columnStats(rows: QueryRow[], vi: number): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const r of rows) {
    const v = r.values[vi];
    if (typeof v === 'number') {
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
  }
  return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0 };
}

export const table = /* @__PURE__ */ defineVisual({
  type: 'table',
  displayName: 'Table',
  category: 'table',
  roles: [{ name: 'columns', displayName: 'Columns', kind: 'any', multiple: true, required: true }],
  defaultSort: 'key',
  buildQuery(b, base) {
    const fields = b.fields('columns');
    const tf = (b.spec.format?.table ?? {}) as TableFormat;
    return {
      ...base,
      groupBy: fields.filter(isGroupField).map((f) => (typeof f === 'string' ? f : f.field!)),
      values: fields.filter((f) => !isGroupField(f)),
      totals: typeof tf.totals === 'object' ? tf.totals.show !== false : (tf.totals ?? true),
    };
  },
  render(ctx) {
    const fields = ctx.fields('columns');
    const tf = (ctx.format.table ?? {}) as TableFormat;
    const { data } = ctx;
    if (!data.rows.length) return emptyState(ctx);
    // column order follows the field well, mixing groups and values
    let gi = 0;
    let vi = 0;
    let cols = fields.map((f) => (isGroupField(f) ? { kind: 'group' as const, i: gi++, field: data.groups[gi - 1] } : { kind: 'value' as const, i: vi++, field: data.values[vi - 1] }));
    const state = ctx.host.state as { sortCol?: number; sortDir?: 'asc' | 'desc'; sorts?: TableSortCriterion[]; _shown?: number; columnOrder?: string[]; _search?: string; _searchFocused?: boolean; columnWidths?: Record<string, number> };
    const order = state.columnOrder ?? tf.columnOrder;
    if (order && order.length) {
      const orderMap = new Map(order.map((name, idx) => [name, idx]));
      cols.sort((a, b) => {
        const ia = orderMap.get(a.field.name) ?? (a.field.ref ? orderMap.get(a.field.ref) : undefined) ?? 999;
        const ib = orderMap.get(b.field.name) ?? (b.field.ref ? orderMap.get(b.field.ref) : undefined) ?? 999;
        return ia - ib;
      });
    }
    const sortList: TableSortCriterion[] = state.sorts && state.sorts.length
      ? state.sorts
      : state.sortCol !== undefined && cols[state.sortCol]
      ? [{ col: state.sortCol, dir: state.sortDir ?? 'asc' }]
      : [];
    let rows = data.rows.slice();
    const totalRowCount = rows.length;
    const query = String(state._search ?? '').trim().toLowerCase();
    if (query) {
      rows = rows.filter((r) =>
        cols.some((c) => {
          const v = c.kind === 'group' ? r.keys[c.i] : r.values[c.i];
          const text = ctx.fmt(c.field, v);
          return text.toLowerCase().includes(query);
        }),
      );
    }
    if (sortList.length) {
      rows.sort((a, b) => {
        for (const sc of sortList) {
          const c = cols[sc.col];
          if (!c) continue;
          const x = c.kind === 'group' ? a.keys[c.i] : a.values[c.i];
          const y = c.kind === 'group' ? b.keys[c.i] : b.values[c.i];
          if (x === null && y === null) continue;
          if (x === null) return 1;
          if (y === null) return -1;
          const cmp = compareValues(x, y) * (sc.dir === 'desc' ? -1 : 1);
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
    }
    const pageSize = tf.pageSize ?? 200;
    const shown = Math.min(rows.length, state._shown ?? pageSize);
    const stats = cols.map((c) => {
      if (c.kind === 'value') return columnStats(data.rows, c.i);
      const nums = data.rows.map((r) => r.keys[c.i]).filter((x): x is number => typeof x === 'number');
      return nums.length ? { min: Math.min(...nums), max: Math.max(...nums) } : { min: 0, max: 0 };
    });
    const groupFields = data.groups as QueryField[];

    const activeWidths: Record<string, number> = { ...(tf.columnWidths ?? {}), ...(state.columnWidths ?? {}) };
    const pinnedCount = tf.freezeColumns ?? 0;
    const pinnedSet = new Set(tf.pinnedColumns ?? []);
    const isPinnedCol = (ci: number, name: string, ref?: string) => ci < pinnedCount || pinnedSet.has(name) || (!!ref && pinnedSet.has(ref));
    let accLeft = 0;
    const pinOffsets: (number | null)[] = [];
    let lastPinnedIdx = -1;
    cols.forEach((c, ci) => {
      if (isPinnedCol(ci, c.field.name, c.field.ref)) {
        pinOffsets[ci] = accLeft;
        lastPinnedIdx = ci;
        const w = activeWidths[c.field.name] ?? (c.field.ref ? activeWidths[c.field.ref] : undefined) ?? 120;
        accLeft += w;
      } else {
        pinOffsets[ci] = null;
      }
    });

    const tableEl = h('table', { class: `pbi-table pbi-density-${tf.density ?? 'normal'}${tf.rowBanding === false ? '' : ' pbi-banded'}${tf.wrap ? ' pbi-wrap' : ''}` });
    const thead = h('thead');
    const hr = h('tr');
    cols.forEach((c, ci) => {
      const sortIdx = sortList.findIndex((s) => s.col === ci);
      const sortCrit = sortIdx >= 0 ? sortList[sortIdx] : undefined;
      const sorted = Boolean(sortCrit);
      const sortDir = sortCrit?.dir;
      const arrow = sorted ? (sortDir === 'desc' ? ' ↓' : ' ↑') : '';
      const rankBadge = sorted && sortList.length > 1 ? h('span', { class: 'pbi-sort-rank' }, String(sortIdx + 1)) : '';
      const sortSpan = sorted ? h('span', { class: 'pbi-sort' }, arrow, rankBadge) : '';
      const th = h('th', { class: c.kind === 'value' ? 'is-num' : '', scope: 'col', 'aria-sort': sorted ? (sortDir === 'desc' ? 'descending' : 'ascending') : undefined, tabindex: 0 }, c.field.name, sortSpan);
      if (tf.headerBackground) th.style.backgroundColor = tf.headerBackground;
      if (tf.headerFontColor) th.style.color = tf.headerFontColor;
      if (tf.gridlines?.vertical) {
        th.style.borderRight = `${tf.gridlines.width ?? 1}px solid ${tf.gridlines.color ?? 'var(--pbi-axis)'}`;
      }
      const colKey = (c.field.ref && activeWidths[c.field.ref] !== undefined) ? c.field.ref : c.field.name;
      const w = activeWidths[c.field.name] ?? (c.field.ref ? activeWidths[c.field.ref] : undefined);
      attachColResizer(th, colKey, w, activeWidths, ctx);
      const pinLeft = pinOffsets[ci];
      if (pinLeft !== null && pinLeft !== undefined) {
        th.style.position = 'sticky';
        th.style.left = `${pinLeft}px`;
        th.style.zIndex = '3';
        th.style.background = 'var(--pbi-surface)';
        th.classList.add('pbi-col-pinned');
        if (ci === lastPinnedIdx) th.classList.add('pbi-col-pinned-edge');
      }
      const toggle = (shift = false) => {
        if (shift) {
          let nextSorts = sortList.map((s) => ({ ...s }));
          const idx = nextSorts.findIndex((s) => s.col === ci);
          if (idx >= 0) {
            if (nextSorts[idx].dir === 'asc') nextSorts[idx].dir = 'desc';
            else nextSorts.splice(idx, 1);
          } else {
            nextSorts.push({ col: ci, dir: c.kind === 'value' ? 'desc' : 'asc' });
          }
          ctx.host.setState({ sortCol: nextSorts[0]?.col, sortDir: nextSorts[0]?.dir, sorts: nextSorts });
        } else {
          let nextDir: 'asc' | 'desc' | undefined;
          if (sortCrit && sortList.length === 1) {
            if (c.kind === 'value') {
              nextDir = sortDir === 'desc' ? 'asc' : undefined;
            } else {
              nextDir = sortDir === 'asc' ? 'desc' : undefined;
            }
          } else {
            nextDir = c.kind === 'value' ? 'desc' : 'asc';
          }
          delete (ctx.host.state as Record<string, unknown>).sorts;
          ctx.host.setState({ sortCol: nextDir !== undefined ? ci : undefined, sortDir: nextDir });
        }
      };
      th.addEventListener('click', (e) => toggle(e.shiftKey));
      th.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(e.shiftKey)));
      th.draggable = true;
      th.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', String(ci));
        th.classList.add('is-dragging');
      });
      th.addEventListener('dragend', () => th.classList.remove('is-dragging'));
      th.addEventListener('dragover', (e) => {
        e.preventDefault();
        th.classList.add('is-drag-over');
      });
      th.addEventListener('dragleave', () => th.classList.remove('is-drag-over'));
      th.addEventListener('drop', (e) => {
        e.preventDefault();
        th.classList.remove('is-drag-over');
        const fromIdx = Number(e.dataTransfer?.getData('text/plain'));
        if (Number.isFinite(fromIdx) && fromIdx !== ci && cols[fromIdx]) {
          const newCols = [...cols];
          const [moved] = newCols.splice(fromIdx, 1);
          newCols.splice(ci, 0, moved);
          const newOrder = newCols.map((x) => x.field.name);
          ctx.host.setState({ columnOrder: newOrder });
        }
      });
      hr.append(th);
    });
    thead.append(hr);
    tableEl.append(thead);

    const tbody = h('tbody');
    const rowEl = (ri: number): HTMLElement => {
      const r = rows[ri];
      const identity = groupFields.length ? identityOf(groupFields, r.keys) : null;
      const sel = identity ? ctx.host.isSelected(identity) : null;
      const tr = h('tr', { class: sel === false ? 'is-dim' : sel ? 'is-selected' : '' });
      if (tf.alternateRowColor && ri % 2 === 1) {
        tr.style.backgroundColor = tf.alternateRowColor;
      }
      cols.forEach((c, ci) => {
        const v = c.kind === 'group' ? r.keys[c.i] : r.values[c.i];
        const td = h('td', { class: c.kind === 'value' ? 'is-num' : '' });
        if (tf.gridlines) {
          if (tf.gridlines.vertical) {
            td.style.borderRight = `${tf.gridlines.width ?? 1}px solid ${tf.gridlines.color ?? 'var(--pbi-grid)'}`;
          }
          if (tf.gridlines.horizontal === false) {
            td.style.borderBottom = 'none';
          } else if (tf.gridlines.color || tf.gridlines.width) {
            td.style.borderBottom = `${tf.gridlines.width ?? 1}px solid ${tf.gridlines.color ?? 'var(--pbi-grid)'}`;
          }
        }
        // a calculation item in this row may bring its own format (e.g. YoY % as a percentage)
        const rf = c.kind === 'value' ? r.formats?.[c.i] : undefined;
        const text = ctx.fmt(rf ? { ...c.field, format: rf } : c.field, v);
        const cf = tf.conditional?.[c.field.name] ?? tf.conditional?.[c.field.ref];
        const sl = tf.sparklines?.[c.field.name] ?? tf.sparklines?.[c.field.ref];
        const sparkOpts = sl && typeof v === 'number' ? { ...sl, values: sl.values ?? [v * 0.85, v * 0.95, v * 1.05, v] } : undefined;
        if (cf || sparkOpts) {
          decorateCell(ctx, td, cf, v, stats[ci], text, sparkOpts);
        } else if (c.kind === 'value') {
          decorateCell(ctx, td, undefined, v, stats[ci], text, undefined);
        } else {
          td.textContent = text;
        }
        const pinLeft = pinOffsets[ci];
        if (pinLeft !== null && pinLeft !== undefined) {
          td.style.position = 'sticky';
          td.style.left = `${pinLeft}px`;
          td.style.zIndex = '1';
          if (!td.style.background) td.style.background = 'var(--pbi-surface)';
          td.classList.add('pbi-col-pinned');
          if (ci === lastPinnedIdx) td.classList.add('pbi-col-pinned-edge');
        }
        tr.append(td);
      });
      if (identity) {
        tr.classList.add('pbi-row-select');
        tr.addEventListener('click', (e) => {
          e.stopPropagation();
          ctx.host.select(identity, { multi: e.ctrlKey || e.metaKey });
          ctx.host.emit('dataPointClick', { keys: r.keys, identity, event: e });
        });
        tr.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          ctx.host.contextMenu(e, identity);
        });
      }
      return tr;
    };
    const renderRows = (from: number, to: number) => {
      for (let ri = from; ri < to; ri++) tbody.append(rowEl(ri));
    };
    const virtual = tf.virtualize ?? (rows.length > VIRTUAL_MIN && !tf.wrap);
    if (!virtual) renderRows(0, shown);
    tableEl.append(tbody);

    const totalsCfg = typeof tf.totals === 'object' ? tf.totals : null;
    const showTotals = tf.totals !== false && (totalsCfg ? totalsCfg.show !== false : true);
    if (data.totals && showTotals) {
      const isTop = totalsCfg?.position === 'top';
      const tr = h('tr', { class: `pbi-total-row${isTop ? ' pbi-total-row-top' : ''}` });
      if (totalsCfg?.background) tr.style.backgroundColor = totalsCfg.background;
      if (totalsCfg?.fontColor) tr.style.color = totalsCfg.fontColor;
      if (totalsCfg?.bold !== false) tr.style.fontWeight = 'bold';
      const totalLabel = totalsCfg?.label ?? 'Total';
      cols.forEach((c, ci) => {
        const td = h('td', { class: c.kind === 'value' ? 'is-num' : '' }, c.kind === 'value' ? ctx.fmt(c.field, data.totals![c.i]) : ci === 0 ? totalLabel : '');
        if (totalsCfg?.fontColor) td.style.color = totalsCfg.fontColor;
        if (totalsCfg?.background) td.style.backgroundColor = totalsCfg.background;
        tr.append(td);
      });
      if (isTop) {
        thead.append(tr);
      } else {
        const tfoot = h('tfoot', {}, tr);
        tableEl.append(tfoot);
      }
    }
    const scroller = h('div', { class: 'pbi-table-scroll' }, tableEl);
    let container: HTMLElement = scroller;
    if (tf.search) {
      const searchBox = h('div', { class: 'pbi-table-search' });
      const searchInput = h('input', {
        type: 'search',
        class: 'pbi-table-search-input',
        placeholder: 'Search table...',
        'aria-label': 'Search table',
        value: state._search ?? '',
      }) as HTMLInputElement;
      searchInput.addEventListener('input', () => {
        ctx.host.setState({ _search: searchInput.value, _searchFocused: true });
      });
      searchInput.addEventListener('blur', () => {
        (ctx.host.state as Record<string, unknown>)._searchFocused = false;
      });
      const matchCount = h(
        'span',
        { class: 'pbi-table-search-count' },
        query ? `${rows.length} of ${totalRowCount}` : `${totalRowCount} rows`,
      );
      searchBox.append(searchInput, matchCount);
      container = h('div', { class: 'pbi-table-wrap' }, searchBox, scroller);
      if (state._searchFocused) {
        requestAnimationFrame(() => {
          if (document.contains(searchInput)) {
            searchInput.focus();
            const len = searchInput.value.length;
            searchInput.setSelectionRange(len, len);
          }
        });
      }
    }
    if (virtual) {
      windowRows(scroller, tbody, rows.length, cols.length, rowEl);
      ctx.root.replaceChildren(container);
      return;
    }
    // incremental rendering: append the next page when scrolled near the bottom
    let rendered = shown;
    scroller.addEventListener('scroll', () => {
      if (rendered >= rows.length) return;
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 80) {
        const next = Math.min(rows.length, rendered + pageSize);
        renderRows(rendered, next);
        rendered = next;
      }
    });
    ctx.root.replaceChildren(container);
  },
});

// ----------------------------------------------------------------- matrix

export interface MatrixFormat {
  subtotals?: boolean | MatrixSubtotalsOptions;
  grandTotals?: boolean | TableTotalsOptions;
  columnTotals?: boolean;
  expandAll?: boolean;
  stepped?: boolean;
  conditional?: Record<string, ConditionalFormat>;
  sparklines?: Record<string, SparklineOptions>;
  /** Render only the rows in view (default: automatic above 500 visible rows; subtotal rows count). */
  virtualize?: boolean;
  /** Show an interactive in-matrix search input. */
  search?: boolean;
  /** Pixel width per column name. */
  columnWidths?: Record<string, number>;
  /** Alternate row background color. */
  alternateRowColor?: string;
  /** Matrix header background color. */
  headerBackground?: string;
  /** Matrix header font color. */
  headerFontColor?: string;
  /** Custom horizontal and vertical gridlines. */
  gridlines?: TableGridlinesOptions;
}

export const matrix = /* @__PURE__ */ defineVisual({
  type: 'matrix',
  displayName: 'Matrix',
  category: 'table',
  roles: [
    { name: 'rows', displayName: 'Rows', kind: 'grouping', multiple: true },
    { name: 'columns', displayName: 'Columns', kind: 'grouping' },
    { name: 'values', displayName: 'Values', kind: 'measure', multiple: true, required: true },
  ],
  defaultSort: 'key',
  buildQuery(_b, base) {
    return { ...base, totals: true };
  },
  render(ctx) {
    const mf = (ctx.format.matrix ?? {}) as MatrixFormat;
    const rowRole = ctx.role('rows');
    const colRole = ctx.role('columns');
    const valRole = ctx.role('values');
    const { data, model } = ctx;
    if (!valRole.indices.length) return emptyState(ctx, 'Add values');
    const rowFields = rowRole.indices.map((i) => data.groups[i]);
    const colField = colRole.indices.length ? data.groups[colRole.indices[0]] : undefined;
    const valueFields = valRole.indices.map((i) => data.values[i]);
    const valueSpecs = ctx.fields('values');
    const filters = data.baseFilters as never[];
    const colKeys: CellValue[] = colField ? [...new Map(data.rows.map((r) => [valueKey(r.keys[colRole.indices[0]]), r.keys[colRole.indices[0]]])).values()] : [];
    if (colField) {
      const order = new Map<unknown, number>();
      model.table(colField.column!.table).distinct(colField.column!.column).forEach((v, i) => order.set(valueKey(v), i));
      colKeys.sort((a, b) => (order.get(valueKey(a)) ?? 0) - (order.get(valueKey(b)) ?? 0));
    }

    // query each level of the row hierarchy (subtotals are real measure evaluations, not sums)
    type LevelData = Map<string, CellValue[]>; // key: JSON(rowPath + colKey) → values
    const levelCache: LevelData[] = [];
    // calculation-item formats per cell (same keys as levelCache, across levels)
    const cellFormats = new Map<string, (string | undefined)[]>();
    const keyOf = (path: CellValue[], col?: CellValue) => JSON.stringify([...path.map(valueKey), col === undefined ? '__total__' : valueKey(col)]);
    const childrenOf = new Map<string, CellValue[][]>();
    for (let lvl = 0; lvl <= rowFields.length; lvl++) {
      const m: LevelData = new Map();
      const groupRefs = rowFields.slice(0, lvl).map((f) => f.ref);
      const run = (withCol: boolean) => {
        const q = model.query({ groupBy: withCol && colField ? [...groupRefs, colField.ref] : groupRefs, values: valueSpecs, filters });
        for (const r of q.rows) {
          const path = r.keys.slice(0, lvl);
          const ck = keyOf(path, withCol && colField ? r.keys[lvl] : undefined);
          m.set(ck, r.values);
          const fmts = r.formats ?? (q.values.some((v, k) => v.format !== valueFields[k]?.format) ? q.values.map((v) => v.format) : undefined);
          if (fmts) cellFormats.set(`${lvl}|${ck}`, fmts);
          if (!withCol && lvl > 0) {
            const parent = JSON.stringify(path.slice(0, -1).map(valueKey));
            const list = childrenOf.get(parent) ?? [];
            if (!list.some((p) => valueKey(p[p.length - 1]) === valueKey(path[path.length - 1]))) list.push(path);
            childrenOf.set(parent, list);
          }
        }
        if (!groupRefs.length && !withCol) m.set(keyOf([], undefined), q.rows[0]?.values ?? valueFields.map(() => null));
      };
      run(false);
      if (colField) run(true);
      levelCache.push(m);
    }

    const state = ctx.host.state as { expanded?: string[]; _search?: string; _searchFocused?: boolean; columnWidths?: Record<string, number> };
    const activeWidths: Record<string, number> = { ...(mf.columnWidths ?? {}), ...(state.columnWidths ?? {}) };
    const expanded = new Set(state.expanded ?? []);
    const isExpanded = (pk: string) => (mf.expandAll ? !expanded.has(`!${pk}`) : expanded.has(pk));

    const tableEl = h('table', { class: 'pbi-table pbi-matrix pbi-banded' });
    const thead = h('thead');
    const valuePerCol = valueFields.length;
    const isStepped = mf.stepped !== false;
    if (colField) {
      const tr = h('tr');
      if (isStepped) {
        const title = rowFields.map((f) => f.name).join(' / ') || '';
        const th = h('th', { rowspan: valuePerCol > 1 ? 2 : 1, scope: 'col' }, title);
        const w = activeWidths[title] ?? rowFields.map((f) => activeWidths[f.name] ?? (f.ref ? activeWidths[f.ref] : undefined)).find((v) => v !== undefined);
        attachColResizer(th, title || 'Rows', w, activeWidths, ctx);
        tr.append(th);
      } else {
        for (const rf of rowFields) {
          const th = h('th', { rowspan: valuePerCol > 1 ? 2 : 1, scope: 'col' }, rf.name);
          const w = activeWidths[rf.name] ?? (rf.ref ? activeWidths[rf.ref] : undefined);
          attachColResizer(th, rf.name, w, activeWidths, ctx);
          tr.append(th);
        }
      }
      for (const ck of colKeys) {
        const keyStr = String(ck);
        const th = h('th', { colspan: valuePerCol, class: 'is-num pbi-col-group', scope: 'colgroup' }, ctx.fmt(colField, ck));
        attachColResizer(th, keyStr, activeWidths[keyStr], activeWidths, ctx);
        tr.append(th);
      }
      if (mf.columnTotals !== false) {
        const th = h('th', { colspan: valuePerCol, class: 'is-num pbi-col-group', scope: 'colgroup' }, 'Total');
        attachColResizer(th, 'Total', activeWidths['Total'], activeWidths, ctx);
        tr.append(th);
      }
      thead.append(tr);
      if (valuePerCol > 1) {
        const tr2 = h('tr');
        const groups = colKeys.length + (mf.columnTotals !== false ? 1 : 0);
        for (let i = 0; i < groups; i++) {
          for (const vf of valueFields) {
            const th = h('th', { class: 'is-num', scope: 'col' }, vf.name);
            const w = activeWidths[vf.name] ?? (vf.ref ? activeWidths[vf.ref] : undefined);
            attachColResizer(th, vf.name, w, activeWidths, ctx);
            tr2.append(th);
          }
        }
        thead.append(tr2);
      }
    } else {
      const tr = h('tr');
      if (isStepped) {
        const title = rowFields.map((f) => f.name).join(' / ');
        const th = h('th', { scope: 'col' }, title);
        const w = activeWidths[title] ?? rowFields.map((f) => activeWidths[f.name] ?? (f.ref ? activeWidths[f.ref] : undefined)).find((v) => v !== undefined);
        attachColResizer(th, title || 'Rows', w, activeWidths, ctx);
        tr.append(th);
      } else {
        for (const rf of rowFields) {
          const th = h('th', { scope: 'col' }, rf.name);
          const w = activeWidths[rf.name] ?? (rf.ref ? activeWidths[rf.ref] : undefined);
          attachColResizer(th, rf.name, w, activeWidths, ctx);
          tr.append(th);
        }
      }
      for (const vf of valueFields) {
        const th = h('th', { class: 'is-num', scope: 'col' }, vf.name);
        const w = activeWidths[vf.name] ?? (vf.ref ? activeWidths[vf.ref] : undefined);
        attachColResizer(th, vf.name, w, activeWidths, ctx);
        tr.append(th);
      }
      thead.append(tr);
    }
    if (mf.headerBackground || mf.headerFontColor || mf.gridlines?.vertical) {
      for (const th of thead.querySelectorAll('th')) {
        if (mf.headerBackground) th.style.backgroundColor = mf.headerBackground;
        if (mf.headerFontColor) th.style.color = mf.headerFontColor;
        if (mf.gridlines?.vertical) {
          th.style.borderRight = `${mf.gridlines.width ?? 1}px solid ${mf.gridlines.color ?? 'var(--pbi-axis)'}`;
        }
      }
    }
    tableEl.append(thead);
    const tbody = h('tbody');
    const stats = valueFields.map((_, i) => {
      let min = Infinity;
      let max = -Infinity;
      for (const v of levelCache[rowFields.length].values()) if (typeof v[i] === 'number') (min = Math.min(min, v[i] as number)), (max = Math.max(max, v[i] as number));
      return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 0 };
    });

    const cells = (tr: HTMLElement, lvl: number, path: CellValue[]) => {
      const m = levelCache[lvl];
      const emit = (key: string) => {
        const vals = m.get(key);
        const fmts = cellFormats.get(`${lvl}|${key}`);
        valueFields.forEach((vf, i) => {
          const td = h('td', { class: 'is-num' });
          const v = vals?.[i] ?? null;
          const sl = mf.sparklines?.[vf.name];
          const sparkOpts = sl && typeof v === 'number' ? { ...sl, values: sl.values ?? [v * 0.85, v * 0.95, v * 1.05, v] } : undefined;
          decorateCell(ctx, td, lvl === rowFields.length ? mf.conditional?.[vf.name] : undefined, v, stats[i], ctx.fmt(fmts?.[i] ? { ...vf, format: fmts[i] } : vf, v), sparkOpts);
          tr.append(td);
        });
      };
      if (colField) {
        for (const ck of colKeys) emit(keyOf(path, ck));
        if (mf.columnTotals !== false) emit(keyOf(path));
      } else emit(keyOf(path));
    };

    // the visible rows, depth first: a parent row (carrying its subtotals) then its children when expanded
    const visible: { lvl: number; path: CellValue[]; pk: string }[] = [];
    const walk = (lvl: number, path: CellValue[]) => {
      const pk = JSON.stringify(path.map(valueKey));
      visible.push({ lvl, path, pk });
      if (lvl < rowFields.length && isExpanded(pk)) for (const p of childrenOf.get(pk) ?? []) walk(lvl + 1, p);
    };
    if (rowFields.length) for (const p of childrenOf.get(JSON.stringify([])) ?? []) walk(1, p);
    const totalRowCount = visible.length;
    let displayRows = visible;
    const query = String(state._search ?? '').trim().toLowerCase();
    if (query) {
      displayRows = visible.filter((item) => {
        const labels = item.path.map((val, idx) => ctx.fmt(rowFields[idx], val).toLowerCase());
        return labels.some((l) => l.includes(query));
      });
    }
    const rowEl = (i: number): HTMLElement => {
      const { lvl, path, pk } = displayRows[i];
      const hasKids = lvl < rowFields.length;
      const open = hasKids && isExpanded(pk);
      const tr = h('tr', { class: `pbi-level-${lvl}${hasKids ? ' has-children' : ''}` });
      if (mf.alternateRowColor && i % 2 === 1) {
        tr.style.backgroundColor = mf.alternateRowColor;
      }
      const label = ctx.fmt(rowFields[lvl - 1], path[path.length - 1]) || '(Blank)';
      const expanderBtn = hasKids
        ? (() => {
            const btn = h('button', { class: 'pbi-expander', type: 'button', 'aria-expanded': String(open), 'aria-label': `${open ? 'Collapse' : 'Expand'} ${label}` }, open ? '−' : '+');
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const next = new Set(expanded);
              const k = mf.expandAll ? `!${pk}` : pk;
              if (next.has(k)) next.delete(k);
              else next.add(k);
              ctx.host.setState({ expanded: [...next] });
            });
            return btn;
          })()
        : null;

      if (isStepped) {
        const th = h('th', { scope: 'row', style: `padding-left:${8 + (lvl - 1) * 16}px` });
        if (expanderBtn) th.append(expanderBtn);
        th.append(h('span', {}, label));
        tr.append(th);
      } else {
        for (let j = 0; j < rowFields.length; j++) {
          if (j < lvl - 1) {
            tr.append(h('td', { class: 'pbi-indent' }));
          } else if (j === lvl - 1) {
            const th = h('th', { scope: 'row' });
            if (expanderBtn) th.append(expanderBtn);
            th.append(h('span', {}, label));
            tr.append(th);
          } else {
            const subCfg = typeof mf.subtotals === 'object' ? mf.subtotals : null;
            const subCell = h('td', { class: 'pbi-subtotal-cell' }, subCfg?.label ?? 'Total');
            if (subCfg?.fontColor) subCell.style.color = subCfg.fontColor;
            if (subCfg?.background) subCell.style.backgroundColor = subCfg.background;
            if (subCfg?.bold !== false) subCell.style.fontWeight = 'bold';
            tr.append(subCell);
          }
        }
      }
      cells(tr, lvl, path);
      const identity = identityOf(rowFields.slice(0, lvl), path);
      const sel = ctx.host.isSelected(identity);
      if (sel === false) tr.classList.add('is-dim');
      tr.addEventListener('click', (e) => {
        e.stopPropagation();
        ctx.host.select(identity, { multi: e.ctrlKey || e.metaKey });
      });
      tr.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.host.contextMenu(e, identity);
      });
      if (mf.gridlines) {
        for (const cell of tr.children as HTMLCollectionOf<HTMLElement>) {
          if (mf.gridlines.vertical) {
            cell.style.borderRight = `${mf.gridlines.width ?? 1}px solid ${mf.gridlines.color ?? 'var(--pbi-grid)'}`;
          }
          if (mf.gridlines.horizontal === false) {
            cell.style.borderBottom = 'none';
          } else if (mf.gridlines.color || mf.gridlines.width) {
            cell.style.borderBottom = `${mf.gridlines.width ?? 1}px solid ${mf.gridlines.color ?? 'var(--pbi-grid)'}`;
          }
        }
      }
      return tr;
    };
    const virtual = mf.virtualize ?? displayRows.length > VIRTUAL_MIN;
    if (!virtual) for (let i = 0; i < displayRows.length; i++) tbody.append(rowEl(i));
    tableEl.append(tbody);

    const grandCfg = typeof mf.grandTotals === 'object' ? mf.grandTotals : null;
    const showGrand = mf.grandTotals !== false && (grandCfg ? grandCfg.show !== false : true);
    if (showGrand) {
      const isTop = grandCfg?.position === 'top';
      const tr = h('tr', { class: `pbi-matrix-grand-total${isTop ? ' pbi-total-row-top' : ''}` });
      if (grandCfg?.background) tr.style.backgroundColor = grandCfg.background;
      if (grandCfg?.fontColor) tr.style.color = grandCfg.fontColor;
      if (grandCfg?.bold !== false) tr.style.fontWeight = 'bold';
      const grandLabel = grandCfg?.label ?? 'Total';
      const grandTh = h('th', { scope: 'row', colspan: isStepped ? 1 : rowFields.length }, grandLabel);
      if (grandCfg?.fontColor) grandTh.style.color = grandCfg.fontColor;
      if (grandCfg?.background) grandTh.style.backgroundColor = grandCfg.background;
      tr.append(grandTh);
      cells(tr, 0, []);
      if (isTop) thead.append(tr);
      else {
        const tfoot = h('tfoot', {}, tr);
        tableEl.append(tfoot);
      }
    }
    // expanding or collapsing re-renders: keep the reader where they were
    const prevTop = (ctx.root.querySelector('.pbi-table-scroll') as HTMLElement | null)?.scrollTop ?? 0;
    const scroller = h('div', { class: 'pbi-table-scroll' }, tableEl);
    const colspan = (isStepped ? 1 : rowFields.length) + valueFields.length * (colField ? colKeys.length + (mf.columnTotals !== false ? 1 : 0) : 1);
    if (virtual) windowRows(scroller, tbody, displayRows.length, colspan, rowEl);

    let container: HTMLElement = scroller;
    if (mf.search) {
      const searchBox = h('div', { class: 'pbi-table-search' });
      const searchInput = h('input', {
        type: 'search',
        class: 'pbi-table-search-input',
        placeholder: 'Search matrix...',
        'aria-label': 'Search matrix',
        value: state._search ?? '',
      }) as HTMLInputElement;
      searchInput.addEventListener('input', () => {
        ctx.host.setState({ _search: searchInput.value, _searchFocused: true });
      });
      searchInput.addEventListener('blur', () => {
        (ctx.host.state as Record<string, unknown>)._searchFocused = false;
      });
      const matchCount = h(
        'span',
        { class: 'pbi-table-search-count' },
        query ? `${displayRows.length} of ${totalRowCount}` : `${totalRowCount} rows`,
      );
      searchBox.append(searchInput, matchCount);
      container = h('div', { class: 'pbi-table-wrap' }, searchBox, scroller);
      if (state._searchFocused) {
        requestAnimationFrame(() => {
          if (document.contains(searchInput)) {
            searchInput.focus();
            const len = searchInput.value.length;
            searchInput.setSelectionRange(len, len);
          }
        });
      }
    }
    ctx.root.replaceChildren(container);
    if (prevTop) {
      scroller.scrollTop = prevTop;
      if (virtual) scroller.dispatchEvent(new Event('scroll'));
    }
  },
});
