import { expect, test } from "bun:test";
import { mergeWindows, parseStatuslineUsage, parseUsageText } from "../src/services/ClaudeProvider.ts";
import { CodexProvider, parseCodexUsage } from "../src/services/CodexProvider.ts";
import type { UsageProvider } from "../src/services/UsageProvider.ts";
import { UsageService } from "../src/services/UsageService.ts";
import type { UsageWindow } from "../src/shared/usage.ts";
import { getPace } from "../src/shared/pace.ts";

const NOW = new Date(2026, 11, 25, 17, 45).getTime();
const NOW_SECONDS = NOW / 1000;
const HOUR_MS = 3_600_000;

test("Claude /usage：解析工作階段、每週與個別模型上限", () => {
  const windows = parseUsageText(
    [
      "Current session: 36% used · 3h 45m of 5h · resets Dec 25 at 7pm (Asia/Taipei)",
      "Current week (all models): 43% used · day 2 of 7 · resets Dec 31 at 3:30am (Asia/Taipei)",
      "Current week (Fable): 74% used · resets Jan 1 at 12am (Asia/Taipei)",
      "Last 24h · 1265 requests",
    ].join("\n"),
    NOW,
  );
  expect(windows.map(({ id, usedPercent }) => [id, usedPercent])).toEqual([
    ["five_hour", 36],
    ["seven_day", 43],
    ["model:Fable", 74],
  ]);
  expect(windows.map(({ resetsAt }) => resetsAt)).toEqual([
    new Date(2026, 11, 25, 19).getTime(),
    new Date(2026, 11, 31, 3, 30).getTime(),
    new Date(2027, 0, 1).getTime(),
  ]);
});

test("Claude /usage：重置時間也接受逗號格式", () => {
  const windows = parseUsageText(
    [
      "Current session: 12% used · 2h 6m of 5h · resets Dec 25, 10pm (Etc/GMT-8)",
      "Current week (all models): 53% used · day 3 of 7 · resets Dec 31, 3:30am (Etc/GMT-8)",
    ].join("\n"),
    NOW,
  );
  expect(windows.map(({ resetsAt }) => resetsAt)).toEqual([
    new Date(2026, 11, 25, 22).getTime(),
    new Date(2026, 11, 31, 3, 30).getTime(),
  ]);
});

test("Claude 合併來源：取較新的一筆，重置時間已過則不沿用百分比", () => {
  const entry = (used: number, resetsAt: number, capturedAt: number) => ({
    used_percentage: used,
    resets_at: resetsAt,
    captured_at: capturedAt,
  });
  const older = parseStatuslineUsage({
    five_hour: entry(90, NOW_SECONDS - 1, NOW_SECONDS - 100),
    seven_day: entry(40, NOW_SECONDS + 100, NOW_SECONDS - 100),
  });
  const newer = parseStatuslineUsage({ seven_day: entry(41, NOW_SECONDS + 100, NOW_SECONDS) });
  expect(mergeWindows([newer, older], NOW).map(({ id, usedPercent }) => [id, usedPercent])).toEqual([
    ["seven_day", 41],
    ["five_hour", null],
  ]);
});

test("Codex：解析用量，缺少資料時不當成 0%", () => {
  const reading = parseCodexUsage(
    {
      rateLimits: {
        planType: "plus",
        primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: NOW_SECONDS },
        secondary: { usedPercent: 100, windowDurationMins: 10_080, resetsAt: NOW_SECONDS },
      },
    },
    NOW,
  );
  expect(reading.plan).toBe("plus");
  expect(reading.windows.map(({ label, usedPercent }) => [label, usedPercent])).toEqual([["5 小時", 0], ["每週", 100]]);
  expect(() => parseCodexUsage({ rateLimits: { primary: null } }, NOW)).toThrow("沒有回傳用量");
});

test("Codex CLI 不存在時回報原因", async () => {
  expect(new CodexProvider("/nonexistent/codex").read()).rejects.toThrow("找不到 Codex CLI");
});

test("失敗的服務保留上次資料，且不影響其他服務", async () => {
  let shouldFail = false;
  const windows = [{ id: "w", label: "每週", usedPercent: 10, resetsAt: null, durationMs: null, capturedAt: NOW }];
  const flaky: UsageProvider = {
    id: "claude",
    name: "Flaky",
    read: async () => {
      if (shouldFail) throw new Error("壞了");
      return { plan: "plus", windows };
    },
  };
  const stable: UsageProvider = { id: "codex", name: "Stable", read: async () => ({ plan: null, windows }) };
  const service = new UsageService([flaky, stable]);
  await service.refresh();
  shouldFail = true;
  const [failed, healthy] = (await service.refresh()).services;
  expect(failed).toMatchObject({ error: "壞了", plan: "plus", windows });
  expect(healthy?.error).toBeNull();
});

test("用量預測：判斷會不會在重置前用完", () => {
  const usage = (usedPercent: number): UsageWindow => ({
    id: "five_hour",
    label: "5 小時",
    usedPercent,
    resetsAt: NOW + 4 * HOUR_MS,
    durationMs: 5 * HOUR_MS,
    capturedAt: NOW,
  });
  expect(getPace(usage(50), NOW)?.exhaustsAt).toBe(NOW + HOUR_MS);
  expect(getPace(usage(10), NOW)).toMatchObject({ projectedPercent: 50, exhaustsAt: null });
  expect(getPace(usage(0), NOW)).toMatchObject({ projectedPercent: 0, exhaustsAt: null });
});
