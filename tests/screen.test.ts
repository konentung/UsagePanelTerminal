import { expect, test } from "bun:test";
import { summarizeActivity } from "../src/services/activitySummary.ts";
import { summarizeConsole } from "../src/services/ConsoleService.ts";
import type { UsageSnapshot } from "../src/shared/usage.ts";
import { fit, getWidth } from "../src/tui/ansi.ts";
import { drawRing } from "../src/tui/charts.ts";
import { renderFrame, TABS, type ViewState } from "../src/tui/screen.ts";

const NOW = new Date(2026, 11, 25, 17, 45).getTime();
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function createSnapshot(hasData: boolean): UsageSnapshot {
  const weekStart = NOW - 2 * DAY_MS;
  const events = Array.from({ length: hasData ? 200 : 0 }, (_, index) => ({
    key: String(index),
    service: index % 3 ? ("claude" as const) : ("codex" as const),
    at: NOW - index * 3 * HOUR_MS,
    directory: `/p/一個名稱非常長的專案資料夾-${index % 7}`,
    sessionId: String(index % 9),
    model: `claude-opus-5-${index % 8}`,
    freshInput: 1e6 * index,
    output: 5e5,
    cacheRead: 1e8,
  }));
  const window = (id: string, label: string, usedPercent: number | null, durationMs: number) => ({
    id, label, usedPercent, durationMs, resetsAt: NOW + durationMs / 2, capturedAt: NOW - HOUR_MS,
  });
  const costRows = [{ starting_at: "2026-12-20T00:00:00Z", group: { model: "claude-opus-5-6" }, cost: { amount: "123456.7" } }];
  return {
    generatedAt: NOW,
    services: [
      {
        id: "claude", name: "Claude", plan: "max", error: null,
        windows: hasData
          ? [window("five_hour", "5 小時工作階段", 100, 5 * HOUR_MS), window("seven_day", "本週", 88, 7 * DAY_MS), window("model:Fable", "Fable", null, 7 * DAY_MS)]
          : [],
      },
      { id: "codex", name: "ChatGPT", plan: null, windows: [], error: "找不到 Codex CLI，無法讀取用量" },
    ],
    activity: summarizeActivity(events, (directory) => directory.slice(3), { claude: weekStart, codex: weekStart }, NOW),
    activityError: null,
    consoleUsage: summarizeConsole({ rows: hasData ? costRows : [], refreshedAt: null }, { rows: [], refreshedAt: null }, NOW),
    consoleError: hasData ? null : "連不上 Claude Console，稍後會自動重試",
  };
}

const createState = (tab: number, snapshot: UsageSnapshot | null): ViewState => ({
  tab, snapshot, scroll: 0, service: "claude", isRefreshing: false,
});

test("各分頁在任何寬度都不會超出視窗，且列數固定", () => {
  for (const snapshot of [createSnapshot(true), createSnapshot(false), null]) {
    for (let tab = 0; tab < TABS.length; tab++) {
      for (let columns = 20; columns <= 200; columns++) {
        const { lines } = renderFrame(createState(tab, snapshot), NOW, columns, 40);
        const widest = Math.max(...lines.map(getWidth));
        if (widest > columns) throw new Error(`分頁 ${tab}、寬度 ${columns}：畫到 ${widest} 欄`);
        if (columns >= 50) expect(lines).toHaveLength(40);
      }
    }
  }
});

test("捲動不會超過內容底部", () => {
  const state = createState(0, createSnapshot(true));
  const { maxScroll } = renderFrame(state, NOW, 80, 20);
  expect(maxScroll).toBeGreaterThan(0);
  const last = renderFrame({ ...state, scroll: maxScroll }, NOW, 80, 20).lines;
  expect(renderFrame({ ...state, scroll: 9999 }, NOW, 80, 20).lines).toEqual(last);
});

test("fit：中文以兩格計算，截斷後寬度不變", () => {
  expect(fit("用量", 6)).toBe("用量  ");
  expect(getWidth(fit("這是一段很長的文字", 8))).toBe(8);
});

test("圓環：比例越高，上色的格子越多", () => {
  const color = (text: string) => `\x1b[38;2;1;1;1m${text}\x1b[0m`;
  const count = (share: number) => drawRing([{ share, color }], "1%", "x").join("").split("38;2;1;1;1m").length;
  expect(count(0)).toBe(1);
  expect(count(0.25)).toBeLessThan(count(0.5));
  expect(count(0.5)).toBeLessThan(count(1));
});
