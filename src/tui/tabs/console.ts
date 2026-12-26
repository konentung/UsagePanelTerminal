import { formatAge, formatModel, formatMoment, formatShortDate, formatTokens, formatUsd, getNiceMax } from "../../shared/format.ts";
import type { ConsoleDay, ConsoleModel, ConsoleSummary, UsageSnapshot } from "../../shared/usage.ts";
import { bold, COLORS, spread, wrap } from "../ansi.ts";
import { drawColumns } from "../charts.ts";
import { type Block, card, row, table } from "../layout.ts";

const CHART_ROWS = 8;

function costCard(summary: ConsoleSummary, now: number): Block {
  const { daily, dataRefreshedAt } = summary;
  const sumCost = (days: number) => daily.slice(-days).reduce((sum, day) => sum + day.costUsd, 0);
  const requests = daily.reduce((sum, day) => sum + day.requests, 0);
  return card({
    title: "Console 費用",
    body: (width) => [
      `${COLORS.blue(bold(formatUsd(summary.monthCostUsd)))} ${COLORS.muted(`${Number(summary.month.slice(5))} 月至今`)}`,
      "",
      spread(COLORS.muted("近 7 天"), formatUsd(sumCost(7)), width),
      spread(COLORS.muted("近 30 天"), formatUsd(sumCost(30)), width),
      spread(COLORS.muted("近 30 天請求"), `${requests.toLocaleString("zh-TW")} 次`, width),
      "",
      COLORS.muted(
        dataRefreshedAt === null
          ? "官方尚無這段期間的資料"
          : `官方資料更新到 ${formatMoment(dataRefreshedAt, now)}（${formatAge(now - dataRefreshedAt)}）`,
      ),
    ],
  });
}

function modelsCard(models: ConsoleModel[]): Block {
  return card({
    title: "Console 各模型費用",
    aside: "過去 30 天",
    body: (width) =>
      models.length === 0
        ? [COLORS.muted("這段期間沒有用量")]
        : table(
            [
              { title: "模型", width: width - 36 },
              { title: "請求", width: 8, align: "right" },
              { title: "Token", width: 11, align: "right" },
              { title: "費用", width: 11, align: "right" },
            ],
            models.map(({ model, requests, tokens, costUsd }) => [
              model ? formatModel(model) : "非模型項目",
              requests.toLocaleString("zh-TW"),
              formatTokens(tokens),
              formatUsd(costUsd),
            ]),
          ),
  });
}

interface DailyCardOptions {
  title: string;
  daily: ConsoleDay[];
  /** 最低座標上限，避免數值很小時刻度文字重複。 */
  minMax: number;
  getValue: (day: ConsoleDay) => number;
  format: (value: number) => string;
}

function dailyCard({ title, daily, minMax, getValue, format }: DailyCardOptions): Block {
  const bars = daily.map((day) => ({ date: day.date, value: getValue(day) }));
  const max = Math.max(minMax, getNiceMax(Math.max(...bars.map((bar) => bar.value))));
  const peak = bars.reduce((best, bar) => (bar.value > best.value ? bar : best));
  return card({
    title,
    aside: "過去 30 天 · UTC 日期",
    body: (width) => [
      ...drawColumns({ bars, max, width, rows: CHART_ROWS, formatTick: format }),
      COLORS.muted(peak.value > 0 ? `最高 ${formatShortDate(peak.date)} ${format(peak.value)}` : "這段期間沒有用量"),
    ],
  });
}

export function renderConsole(snapshot: UsageSnapshot, now: number, width: number): string[] {
  const { consoleUsage, consoleError } = snapshot;
  const notice = consoleError ? wrap(consoleError, width - 2).map((line) => ` ${COLORS.yellow(line)}`) : [];
  if (!consoleUsage) return ["", ...(consoleError ? notice : [COLORS.muted(" 讀取 Console 用量中…")])];
  const { daily, models } = consoleUsage;
  return [
    ...notice,
    ...row(width, [costCard(consoleUsage, now), modelsCard(models)]),
    ...row(width, [
      dailyCard({ title: "Console 每日費用", daily, minMax: 0.04, getValue: (day) => day.costUsd, format: formatUsd }),
      dailyCard({ title: "Console 每日 Token", daily, minMax: 4, getValue: (day) => day.tokens, format: formatTokens }),
    ]),
  ];
}
