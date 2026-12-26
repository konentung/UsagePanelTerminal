/** 以點字與方塊字元畫圖；每個點字為 2×4 個點。 */
import { formatShortDate } from "../shared/format.ts";
import { bold, COLORS, type Color, fit, getWidth } from "./ansi.ts";

const DOT_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;
const EIGHTHS = ["", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

export interface Segment {
  /** 0–1 */
  share: number;
  color: Color;
}

/** 點字畫布；同一格只能有一種顏色，以點數最多者為準。 */
class DotCanvas {
  private readonly cells: { bits: number; votes: Map<Color, number> }[];

  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    this.cells = Array.from({ length: columns * rows }, () => ({ bits: 0, votes: new Map<Color, number>() }));
  }

  /** weight 較大的線在交錯處優先顯示。 */
  plot(x: number, y: number, color: Color, weight = 1): void {
    if (x < 0 || y < 0 || x >= this.columns * 2 || y >= this.rows * 4) return;
    const cell = this.cells[(y >> 2) * this.columns + (x >> 1)];
    if (!cell) return;
    cell.bits |= DOT_BITS[y & 3]![x & 1]!;
    cell.votes.set(color, (cell.votes.get(color) ?? 0) + weight);
  }

  toLines(): string[] {
    return Array.from({ length: this.rows }, (_, row) =>
      this.cells
        .slice(row * this.columns, (row + 1) * this.columns)
        .map(({ bits, votes }) => {
          if (bits === 0) return " ";
          const [color] = [...votes].reduce((best, vote) => (vote[1] > best[1] ? vote : best));
          return color(String.fromCharCode(0x2800 + bits));
        })
        .join(""),
    );
  }
}

function pickColor(segments: Segment[], ratio: number): Color {
  let end = 0;
  for (const { share, color } of segments) {
    end += share;
    if (ratio < end) return color;
  }
  return COLORS.track;
}

function drawArc(columns: number, rows: number, isHalf: boolean, segments: Segment[]): string[] {
  const canvas = new DotCanvas(columns, rows);
  const center = columns - 0.5;
  const outer = columns - 0.2;
  const thickness = Math.max(3.5, columns * 0.25);
  for (let y = 0; y < rows * 4; y++) {
    for (let x = 0; x < columns * 2; x++) {
      const [dx, dy] = [x - center, y - center];
      const radius = Math.hypot(dx, dy);
      if (radius > outer || radius < outer - thickness) continue;
      const ratio = isHalf
        ? 1 - Math.atan2(-dy, dx) / Math.PI
        : (Math.atan2(dx, -dy) / (2 * Math.PI) + 1) % 1;
      canvas.plot(x, y, pickColor(segments, ratio));
    }
  }
  return canvas.toLines();
}

/** 圓環，中央放數值與說明；columns 需為偶數。 */
export function drawRing(segments: Segment[], value: string, label: string, columns = 16): string[] {
  const rows = columns / 2;
  const lines = drawArc(columns, rows, false, segments);
  const cells = (line: string) => line.match(/\x1b\[[0-9;]*m[^\x1b]\x1b\[0m| /g) ?? [];
  const place = (row: number, text: string, styled: string) => {
    const start = Math.floor((columns - getWidth(text)) / 2);
    const parts = cells(lines[row] ?? "");
    lines[row] = parts.slice(0, start).join("") + styled + parts.slice(start + getWidth(text)).join("");
  };
  place(rows / 2 - 1, value, bold(value));
  place(rows / 2, label, COLORS.muted(label));
  return lines;
}

/** 半圓儀表。 */
export function drawGauge(percent: number | null, color: Color): string[] {
  return drawArc(16, 4, true, [{ share: Math.min(1, (percent ?? 0) / 100), color }]);
}

/** 橫條；marker 是 0–100 的時間進度刻度。 */
export function drawBar(percent: number | null, width: number, color: Color, marker: number | null = null): string {
  const value = Math.min(100, Math.max(0, percent ?? 0));
  const filled = value > 0 ? Math.max(1, Math.round((value / 100) * width)) : 0;
  const position = marker === null ? -1 : Math.min(width - 1, Math.floor((marker / 100) * width));
  return Array.from({ length: width }, (_, index) =>
    index === position ? bold("┃") : index < filled ? color("━") : COLORS.track("━"),
  ).join("");
}

interface Axis {
  ticks: string[];
  rows: number;
}

/** 在圖的左側加上刻度，刻度平均分布在各列。 */
function withAxis(lines: string[], { ticks, rows }: Axis, axisWidth: number): string[] {
  const labels = new Map(ticks.map((tick, index) => [Math.round((index * (rows - 1)) / (ticks.length - 1)), tick]));
  return lines.map((line, index) => `${COLORS.muted(fit(labels.get(index) ?? "", axisWidth, "right"))} ${COLORS.track("┤")}${line}`);
}

function getAxisWidth(ticks: string[]): number {
  return Math.max(...ticks.map(getWidth));
}

/** 把日期標籤放在對應欄位下方，重疊的略過。 */
function drawLabels(labels: { at: number; text: string }[], width: number): string {
  let line = "";
  for (const { at, text } of labels) {
    const start = Math.min(Math.round(at), width - getWidth(text));
    if (start < getWidth(line) + (line ? 1 : 0)) continue;
    line = fit(line, start) + text;
  }
  return line;
}

function drawDates(dates: string[], step: number, indent: number, width: number): string {
  // 從今天往回每 7 天標一次，讓最右側一定有日期。
  const labels = dates
    .map((date, index) => ({ at: index * step, text: formatShortDate(date), index }))
    .filter(({ index }) => (dates.length - 1 - index) % 7 === 0);
  return " ".repeat(indent) + COLORS.muted(drawLabels(labels, width));
}

interface ColumnChartOptions {
  bars: { date: string; value: number }[];
  max: number;
  width: number;
  rows: number;
  formatTick: (value: number) => string;
}

/** 每日長條圖。 */
export function drawColumns({ bars, max, width, rows, formatTick }: ColumnChartOptions): string[] {
  const ticks = [max, max / 2, 0].map(formatTick);
  const axisWidth = getAxisWidth(ticks);
  const plotWidth = width - axisWidth - 2;
  const step = Math.max(1, Math.floor(plotWidth / bars.length));
  const barWidth = Math.max(1, step - 1);
  // 太窄時只留最近幾天，不讓長條超出卡片。
  const visible = bars.slice(-Math.max(1, Math.floor(plotWidth / step)));
  const lines = Array.from({ length: rows }, (_, row) =>
    visible
      .map(({ value }) => {
        const height = value > 0 ? Math.max(1, Math.round((value / max) * rows * 8)) : 0;
        const level = Math.min(8, Math.max(0, height - (rows - 1 - row) * 8));
        return COLORS.blue((EIGHTHS[level] || " ").repeat(barWidth)) + " ".repeat(step - barWidth);
      })
      .join(""),
  );
  return [
    ...withAxis(lines, { ticks, rows }, axisWidth),
    drawDates(visible.map(({ date }) => date), step, axisWidth + 2, plotWidth),
  ];
}

export interface Series {
  /** x、y 皆為 0–1，y 向上。 */
  points: { x: number; y: number }[];
  color: Color;
  isDashed?: boolean;
}

interface LineChartOptions {
  series: Series[];
  ticks: string[];
  width: number;
  rows: number;
  labels: { ratio: number; text: string }[];
}

/** 折線圖；後面的線優先顯示。 */
export function drawLines({ series, ticks, width, rows, labels }: LineChartOptions): string[] {
  const axisWidth = getAxisWidth(ticks);
  const plotWidth = Math.max(10, width - axisWidth - 2);
  const canvas = new DotCanvas(plotWidth, rows);
  const [maxX, maxY] = [plotWidth * 2 - 1, rows * 4 - 1];
  series.forEach(({ points, color, isDashed }, order) => {
    for (let index = 1; index < points.length; index++) {
      const [from, to] = [points[index - 1]!, points[index]!];
      const [x1, y1, x2, y2] = [from.x * maxX, (1 - from.y) * maxY, to.x * maxX, (1 - to.y) * maxY];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))));
      for (let step = 0; step <= steps; step++) {
        const x = Math.round(x1 + ((x2 - x1) * step) / steps);
        if (isDashed && x % 6 >= 3) continue;
        canvas.plot(x, Math.round(y1 + ((y2 - y1) * step) / steps), color, 10 ** order);
      }
    }
  });
  return [
    ...withAxis(canvas.toLines(), { ticks, rows }, axisWidth),
    " ".repeat(axisWidth + 2) +
      COLORS.muted(drawLabels(labels.map(({ ratio, text }) => ({ at: ratio * plotWidth, text })), plotWidth)),
  ];
}

/** 一根堆疊長條，回傳由上到下的字串；每格以上下半塊表示兩段。 */
export function drawStack(segments: { value: number; color: Color }[], max: number, rows: number, width: number): string[] {
  const units = rows * 2;
  const total = segments.reduce((sum, { value }) => sum + value, 0);
  const height = total > 0 ? Math.max(1, Math.round((total / max) * units)) : 0;
  const colors = Array.from({ length: height }, (_, unit) => {
    let end = 0;
    const target = ((unit + 0.5) / height) * total;
    return segments.find(({ value }) => (end += value) > target)?.color ?? segments.at(-1)!.color;
  });
  return Array.from({ length: rows }, (_, row) => {
    const lower = colors[(rows - 1 - row) * 2];
    const upper = colors[(rows - 1 - row) * 2 + 1];
    if (!lower) return " ".repeat(width);
    if (!upper) return lower("▄".repeat(width));
    if (lower === upper) return lower("█".repeat(width));
    // 上半塊用前景色，下半塊把另一個顏色轉成背景色。
    const background = lower("").replace("\x1b[38;", "\x1b[48;").replace("\x1b[0m", "");
    return background + upper("▀".repeat(width));
  });
}
