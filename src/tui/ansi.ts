/** 終端機文字工具：顏色、寬度計算、補齊與截斷。 */
const RESET = "\x1b[0m";
const TOKEN_PATTERN = /\x1b\[[0-9;]*m|[^\x1b]/gu;

type Paint = (text: string) => string;

function createColor(hex: string): Paint {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)).join(";");
  return (text) => `\x1b[38;2;${channels}m${text}${RESET}`;
}

/** 色碼與網頁版相同；灰色改用深淺背景都看得清楚的中間值。 */
export const COLORS = {
  blue: createColor("#257de0"),
  orange: createColor("#f47230"),
  green: createColor("#00b894"),
  yellow: createColor("#f2a600"),
  red: createColor("#e04a4a"),
  gray: createColor("#9aa0ab"),
  muted: createColor("#8b93a3"),
  track: createColor("#4a505c"),
} as const;

export type Color = Paint;

export const HEAT_COLORS: Color[] = [
  COLORS.track,
  createColor("#1c4a80"),
  createColor("#2666b5"),
  createColor("#4a97ec"),
  createColor("#a5cffb"),
];

const PROJECT_COLORS: Color[] = [COLORS.blue, COLORS.orange, COLORS.green, COLORS.yellow];

/** 專案顏色依順序固定，最後一項「其他」用灰色。 */
export function getProjectColor(index: number, count: number): Color {
  return (index === count - 1 ? undefined : PROJECT_COLORS[index]) ?? COLORS.gray;
}

export const bold: Paint = (text) => `\x1b[1m${text}${RESET}`;
export const inverse: Paint = (text) => `\x1b[7m${text}${RESET}`;

export function getWidth(text: string): number {
  return Bun.stringWidth(text);
}

/** 截斷或補空白到剛好的寬度；中文字占兩格。 */
export function fit(text: string, width: number, align: "left" | "right" = "left"): string {
  const size = getWidth(text);
  if (size <= width) {
    const space = " ".repeat(width - size);
    return align === "left" ? text + space : space + text;
  }
  let result = "";
  let used = 0;
  for (const [token] of text.matchAll(TOKEN_PATTERN)) {
    const tokenWidth = token.startsWith("\x1b") ? 0 : getWidth(token);
    if (used + tokenWidth > width - 1) break;
    result += token;
    used += tokenWidth;
  }
  return `${result}…${RESET}${" ".repeat(Math.max(0, width - used - 1))}`;
}

/** 左右兩端對齊；放不下時先截斷左邊。 */
export function spread(left: string, right: string, width: number): string {
  const rightWidth = getWidth(right);
  if (rightWidth === 0 || rightWidth + 2 > width) return fit(left, width);
  return `${fit(left, width - rightWidth - 1)} ${right}`;
}

/** 依寬度換行，供說明文字使用。 */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const character of text) {
    if (line && getWidth(line + character) > width) {
      lines.push(line);
      line = "";
    }
    line += character;
  }
  return line ? [...lines, line] : lines;
}
