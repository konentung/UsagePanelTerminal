import { formatModel, formatPercent, formatShortDate, formatTokens, getNiceMax } from "../../shared/format.ts";
import type { ActivitySummary, DailyUsage, ModelTokens, ServiceId, UsageSnapshot } from "../../shared/usage.ts";
import { bold, COLORS, HEAT_COLORS } from "../ansi.ts";
import { drawColumns, drawLines } from "../charts.ts";
import { type Block, card, inline, row, table } from "../layout.ts";
import { activityStatus } from "./shared.ts";

const SERVICES: { id: ServiceId; name: string }[] = [
  { id: "claude", name: "Claude Code" },
  { id: "codex", name: "Codex" },
];
const WEEKDAY_ROWS = ["一", "二", "三", "四", "五", "六", "日"];
const VISIBLE_MODELS = 6;
const CHART_ROWS = 8;

function todayCard({ daily }: ActivitySummary): Block {
  const today = daily.at(-1);
  const sum = (days: DailyUsage[], id: ServiceId) => days.reduce((total, day) => total + day[id], 0);
  return card({
    title: "今日 Token",
    aside: "這台 Mac · 含快取",
    body: (width) =>
      inline(
        width,
        SERVICES.map(({ id, name }) => [
          bold(name),
          `${COLORS.blue(bold(formatTokens(today?.[id] ?? 0)))} ${COLORS.muted("今日")}`,
          COLORS.muted(`${(today?.requests[id] ?? 0).toLocaleString("zh-TW")} 次請求`),
          COLORS.muted(`7 天 ${formatTokens(sum(daily.slice(-7), id))}`),
          COLORS.muted(`30 天 ${formatTokens(sum(daily, id))}`),
        ]),
        22,
      ),
  });
}

interface DailyCardOptions {
  title: string;
  unit: string;
  daily: DailyUsage[];
  service: ServiceId;
  getValue: (day: DailyUsage) => number;
}

function dailyCard({ title, unit, daily, service, getValue }: DailyCardOptions): Block {
  const bars = daily.map((day) => ({ date: day.date, value: getValue(day) }));
  // 上限至少 4，避免刻度出現重複的整數。
  const max = Math.max(4, getNiceMax(Math.max(...bars.map((bar) => bar.value))));
  const peak = bars.reduce((best, bar) => (bar.value > best.value ? bar : best));
  const today = bars.at(-1)?.value ?? 0;
  return card({
    title: `${title}（${service === "claude" ? "Claude" : "Codex"}）`,
    aside: "c 切換服務",
    body: (width) => [
      ...drawColumns({ bars, max, width, rows: CHART_ROWS, formatTick: formatTokens }),
      COLORS.muted(`今天 ${formatTokens(today)} ${unit} · 最高 ${formatShortDate(peak.date)} ${formatTokens(peak.value)} ${unit}`),
    ],
  });
}

function mixCard(daily: DailyUsage[]): Block {
  const max = getNiceMax(Math.max(...daily.flatMap((day) => [day.claudeFreshInput, day.claudeOutput])));
  const toPoints = (getValue: (day: DailyUsage) => number) =>
    daily.map((day, index) => ({ x: index / (daily.length - 1), y: getValue(day) / max }));
  return card({
    title: "Claude 輸入與輸出",
    aside: "過去 30 天",
    body: (width) => [
      `${COLORS.blue("━━")} 新輸入   ${COLORS.orange("━━")} 輸出`,
      ...drawLines({
        series: [
          { points: toPoints((day) => day.claudeFreshInput), color: COLORS.blue },
          { points: toPoints((day) => day.claudeOutput), color: COLORS.orange },
        ],
        ticks: [max, max / 2, 0].map(formatTokens),
        width,
        rows: CHART_ROWS,
        labels: daily
          .map((day, index) => ({ ratio: index / (daily.length - 1), text: formatShortDate(day.date), index }))
          .filter(({ index }) => (daily.length - 1 - index) % 7 === 0),
      }),
      COLORS.muted("新輸入含寫入快取，不含重複讀取的快取。"),
    ],
  });
}

function modelsCard(models: ModelTokens[]): Block {
  const total = models.reduce((sum, model) => sum + model.tokens, 0);
  const hidden = models.slice(VISIBLE_MODELS);
  return card({
    title: "模型用量",
    aside: "過去 30 天 · 含快取",
    body: (width) => [
      ...table(
        [
          { title: "模型", width: width - 22 },
          { title: "Token", width: 12, align: "right" },
          { title: "占比", width: 6, align: "right" },
        ],
        models.slice(0, VISIBLE_MODELS).map(({ service, model, tokens }) => [
          `${formatModel(model)} ${COLORS.muted(service === "claude" ? "Claude" : "Codex")}`,
          formatTokens(tokens),
          formatPercent((tokens / total) * 100),
        ]),
      ),
      ...(hidden.length > 0
        ? [COLORS.muted(`另有 ${hidden.length} 個模型，共 ${formatTokens(hidden.reduce((sum, { tokens }) => sum + tokens, 0))}`)]
        : []),
    ],
  });
}

/** 依非零值的四分位分級，避免單一尖峰把其他時段壓成同一色。 */
function createScale(values: number[]): (value: number) => number {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  const limits = [0.25, 0.5, 0.75].map((ratio) => sorted[Math.floor(sorted.length * ratio)] ?? 0);
  return (value) => (value === 0 ? 0 : 1 + limits.filter((limit) => value > limit).length);
}

function heatmapCard(heatmap: number[][]): Block {
  const getLevel = createScale(heatmap.flat());
  let peak = { day: 0, hour: 0, count: 0 };
  heatmap.forEach((counts, day) =>
    counts.forEach((count, hour) => {
      if (count > peak.count) peak = { day, hour, count };
    }),
  );
  const peakText =
    peak.count > 0
      ? `尖峰：週${WEEKDAY_ROWS[peak.day]} ${peak.hour}–${peak.hour + 1} 時，${peak.count.toLocaleString("zh-TW")} 次請求`
      : "還沒有紀錄";
  return card({
    title: "使用時段",
    aside: "過去 30 天 · Claude Code 與 Codex",
    body: (width) => {
      const cellWidth = Math.max(1, Math.min(4, Math.floor((width - 3) / 24)));
      // 夠寬時留一格間隔，讓每個小時分得開。
      const filled = cellWidth >= 3 ? cellWidth - 1 : cellWidth;
      const drawCell = (count: number) =>
        (HEAT_COLORS[getLevel(count)] ?? COLORS.track)("▆".repeat(filled)) + " ".repeat(cellWidth - filled);
      return [
        ...heatmap.map((counts, day) => `${COLORS.muted(WEEKDAY_ROWS[day] ?? "")} ${counts.map(drawCell).join("")}`),
        `   ${COLORS.muted([0, 6, 12, 18].map((hour) => `${hour} 時`.padEnd(cellWidth * 6 - 1)).join(""))}`,
        COLORS.muted(peakText),
        `${COLORS.muted("少")} ${HEAT_COLORS.map((color) => color("▆▆")).join(" ")} ${COLORS.muted("多")}`,
      ];
    },
  });
}

export function renderActivity(snapshot: UsageSnapshot, service: ServiceId, width: number): string[] {
  const { activity } = snapshot;
  if (!activity) return activityStatus(snapshot);
  const { daily } = activity;
  return [
    ...row(width, [todayCard(activity), modelsCard(activity.models)]),
    ...row(width, [
      dailyCard({ title: "每日請求數", unit: "次", daily, service, getValue: (day) => day.requests[service] }),
      dailyCard({ title: "每日 Token", unit: "Token", daily, service, getValue: (day) => day[service] }),
    ]),
    ...row(width, [mixCard(daily), heatmapCard(activity.heatmap)]),
  ];
}
