/** 卡片與欄位排版。 */
import { bold, COLORS, fit, getWidth } from "./ansi.ts";

const WIDE_WIDTH = 100;
const GAP = 1;

export type Block = (width: number) => string[];

interface CardOptions {
  title: string;
  aside?: string;
  body: (width: number) => string[];
}

const frame = (line: string, width: number) => `${COLORS.track("│")} ${fit(line, width - 4)} ${COLORS.track("│")}`;

export function card({ title, aside = "", body }: CardOptions): Block {
  return (width) => {
    const inner = width - 4;
    const heading = fit(bold(title), Math.min(getWidth(title), inner - 2));
    const canShowAside = aside !== "" && getWidth(heading) + getWidth(aside) + 4 <= inner;
    const tail = canShowAside ? ` ${COLORS.muted(aside)} ${COLORS.track("─╮")}` : COLORS.track("─╮");
    const line = COLORS.track("─".repeat(Math.max(0, width - getWidth(heading) - getWidth(tail) - 4)));
    return [
      `${COLORS.track("╭─")} ${heading} ${line}${tail}`,
      ...body(inner).map((text) => frame(text, width)),
      COLORS.track(`╰${"─".repeat(width - 2)}╯`),
    ];
  };
}

/** 寬螢幕並排並補成同高，窄螢幕改為上下排列。 */
export function row(width: number, blocks: Block[], weights = blocks.map(() => 1)): string[] {
  if (width < WIDE_WIDTH || blocks.length === 1) return blocks.flatMap((block) => block(width));
  const available = width - GAP * (blocks.length - 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const widths = weights.map((weight) => Math.floor((available * weight) / totalWeight));
  widths[widths.length - 1]! += available - widths.reduce((sum, value) => sum + value, 0);
  const columns = blocks.map((block, index) => block(widths[index]!));
  const height = Math.max(...columns.map((lines) => lines.length));
  const stretched = columns.map((lines, index) => [
    ...lines.slice(0, -1),
    ...Array.from({ length: height - lines.length }, () => frame("", widths[index]!)),
    ...lines.slice(-1),
  ]);
  return Array.from({ length: height }, (_, line) => stretched.map((lines) => lines[line]).join(" ".repeat(GAP)));
}

/** 卡片內的小區塊並排（例如兩個圓環），放不下就上下排列。 */
export function inline(width: number, groups: string[][], minWidth: number): string[] {
  const cellWidth = Math.floor(width / Math.max(1, groups.length));
  if (cellWidth < minWidth) return groups.flat();
  const height = Math.max(0, ...groups.map((lines) => lines.length));
  return Array.from({ length: height }, (_, line) => groups.map((lines) => fit(lines[line] ?? "", cellWidth)).join(""));
}

/** 把說明文字放在圖形右側並垂直置中。 */
export function beside(figure: string[], notes: string[]): string[] {
  const top = Math.max(0, Math.floor((figure.length - notes.length) / 2));
  return figure.map((line, index) => `${line}  ${notes[index - top] ?? ""}`);
}

export interface TableColumn {
  title: string;
  width: number;
  align?: "left" | "right";
}

export function table(columns: TableColumn[], rows: string[][]): string[] {
  const draw = (cells: string[]) =>
    columns.map(({ width, align }, index) => fit(cells[index] ?? "", width, align)).join("  ");
  return [COLORS.muted(draw(columns.map(({ title }) => title))), ...rows.map(draw)];
}

