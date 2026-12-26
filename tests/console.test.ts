import { expect, test } from "bun:test";
import { ConsoleService, summarizeConsole } from "../src/services/ConsoleService.ts";

const NOW = Date.UTC(2026, 11, 25, 10);
const costRow = (date: string, model: string | null, amount: string) => ({
  starting_at: `${date}T00:00:00Z`,
  group: { model },
  cost: { amount },
});
const usageRow = (date: string, model: string, tokens: number, requests: number) => ({
  starting_at: `${date}T00:00:00Z`,
  group: { model },
  usage: { total_tokens: tokens, requests },
});

test("Console：美分換算成美元，並依月份、日期與模型加總", () => {
  const summary = summarizeConsole(
    {
      rows: [
        costRow("2026-11-25", "a", "900.000000"),
        costRow("2026-11-30", "a", "100.000000"),
        costRow("2026-12-01", "b", "250.500000"),
        costRow("2026-12-25", null, "10.000000"),
      ],
      refreshedAt: NOW - 1000,
    },
    { rows: [usageRow("2026-12-01", "b", 500, 3)], refreshedAt: NOW - 2000 },
    NOW,
  );
  expect(summary.monthCostUsd).toBeCloseTo(2.605);
  expect(summary.dataRefreshedAt).toBe(NOW - 2000);
  expect(summary.daily).toHaveLength(30);
  expect(summary.daily[0]?.date).toBe("2026-11-26");
  expect(summary.daily.at(-1)).toMatchObject({ date: "2026-12-25", costUsd: 0.1 });
  expect(summary.models.map(({ model, costUsd, requests }) => [model, costUsd, requests])).toEqual([
    ["b", 2.505, 3],
    ["a", 1, 0],
    [null, 0.1, 0],
  ]);
});

test("Console：費用格式不對時報錯，不當成 0 元", () => {
  const usage = { rows: [], refreshedAt: null };
  const cost = { rows: [{ ...costRow("2026-12-01", "a", "1"), cost: {} }], refreshedAt: null };
  expect(() => summarizeConsole(cost, usage, NOW)).toThrow("費用格式");
});

test("Console：沒有金鑰時說明設定方式，不發出請求", async () => {
  const service = new ConsoleService(null);
  await service.refresh();
  expect(service.error).toContain("ANTHROPIC_ADMIN_KEY");
  expect(service.summary).toBeNull();
});
