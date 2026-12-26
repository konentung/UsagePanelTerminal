/** 組合整個畫面：分頁列、可捲動的內容、按鍵說明。 */
import { formatTime } from "../shared/format.ts";
import type { ServiceId, UsageSnapshot } from "../shared/usage.ts";
import { bold, COLORS, fit, inverse, spread } from "./ansi.ts";
import { renderActivity } from "./tabs/activity.ts";
import { renderConsole } from "./tabs/console.ts";
import { renderOverview } from "./tabs/overview.ts";
import { renderProjects } from "./tabs/projects.ts";

export const TABS = ["總覽", "專案", "使用紀錄", "Console"] as const;
/** 分頁列、空行與按鍵說明占用的列數。 */
const CHROME_ROWS = 3;
const MIN_WIDTH = 50;
const MAX_WIDTH = 160;

export interface ViewState {
  tab: number;
  scroll: number;
  service: ServiceId;
  snapshot: UsageSnapshot | null;
  isRefreshing: boolean;
}

export interface Frame {
  lines: string[];
  maxScroll: number;
}

export function renderTab({ tab, service, snapshot }: ViewState, now: number, width: number): string[] {
  if (!snapshot) return ["", COLORS.muted(" 讀取用量中…")];
  if (tab === 1) return renderProjects(snapshot, now, width);
  if (tab === 2) return renderActivity(snapshot, service, width);
  if (tab === 3) return renderConsole(snapshot, now, width);
  return renderOverview(snapshot, now, width);
}

export function renderFrame(state: ViewState, now: number, columns: number, rows: number): Frame {
  if (columns < MIN_WIDTH) return { lines: [fit(`視窗太窄，請拉寬到 ${MIN_WIDTH} 欄以上`, columns)], maxScroll: 0 };
  const width = Math.min(columns, MAX_WIDTH);
  const visibleRows = Math.max(1, rows - CHROME_ROWS);
  const content = renderTab(state, now, width);
  const maxScroll = Math.max(0, content.length - visibleRows);
  const scroll = Math.min(state.scroll, maxScroll);
  const tabs = TABS.map((name, index) => {
    const label = ` ${index + 1} ${name} `;
    return index === state.tab ? inverse(bold(label).replace("\x1b[0m", "")) : COLORS.muted(label);
  }).join(" ");
  const updated = state.isRefreshing
    ? "更新中…"
    : state.snapshot ? `更新於 ${formatTime(state.snapshot.generatedAt)}` : "";
  const position = maxScroll > 0 ? `${scroll > 0 ? "▲" : " "}${scroll < maxScroll ? "▼ 還有內容" : ""}` : "";
  const visible = content.slice(scroll, scroll + visibleRows);
  return {
    lines: [
      spread(tabs, COLORS.muted(updated), width),
      "",
      ...visible,
      ...Array.from({ length: visibleRows - visible.length }, () => ""),
      spread(COLORS.muted("1–4 ←→ 分頁  ↑↓ 捲動  r 更新  q 離開"), COLORS.muted(position), width),
    ],
    maxScroll,
  };
}
