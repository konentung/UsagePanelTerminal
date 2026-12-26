import { formatAge, formatDuration, formatMoment, formatPercent, WEEKDAYS } from "../../shared/format.ts";
import { getCurrentPercent, getPace } from "../../shared/pace.ts";
import type { ActivitySummary, ServiceUsage, UsageSnapshot, UsageWindow } from "../../shared/usage.ts";
import { bold, COLORS, type Color, spread, wrap } from "../ansi.ts";
import { drawBar, drawGauge, drawLines, drawRing } from "../charts.ts";
import { beside, type Block, card, inline, row } from "../layout.ts";
import { activityStatus, findWeek } from "./shared.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const STALE_AFTER_MS = 10 * 60_000;
const WARNING_PERCENT = 80;
/** 用量比時間進度多出這麼多百分點才提醒，避免一開始就誤報。 */
const AHEAD_MARGIN = 5;
const RING_CELL_WIDTH = 36;
const CHART_ROWS = 10;

const isModelWindow = (usage: UsageWindow) => usage.id.startsWith("model:");
const getUsageColor = (percent: number | null): Color => (percent !== null && percent >= 100 ? COLORS.red : COLORS.blue);

function drawQuota(usage: UsageWindow, now: number): string[] {
  const percent = getCurrentPercent(usage, now);
  const notes = [bold(usage.label)];
  if (percent !== null && percent >= 100) notes.push(COLORS.red("已用完"));
  else if (percent !== null) {
    if (percent >= WARNING_PERCENT) notes.push(COLORS.yellow("快用完了"));
    notes.push(`剩餘 ${formatPercent(100 - percent)}`);
  }
  if (usage.resetsAt !== null && usage.resetsAt <= now) notes.push(COLORS.muted("已重設，等待新資料"));
  else if (usage.resetsAt !== null) {
    notes.push(COLORS.muted(`${formatMoment(usage.resetsAt, now)} 重設`));
    notes.push(COLORS.muted(`還有 ${formatDuration(usage.resetsAt - now)}`));
  }
  const ring = drawRing([{ share: (percent ?? 0) / 100, color: getUsageColor(percent) }], formatPercent(percent), "已使用");
  return beside(ring, notes);
}

function quotaCard(service: ServiceUsage, now: number): Block {
  const windows = service.windows.filter((usage) => !isModelWindow(usage));
  const name = service.id === "codex" ? `${service.name}（Codex 額度）` : service.name;
  return card({
    title: name,
    aside: service.plan ?? "",
    body: (width) => {
      const lines = inline(width, windows.map((usage) => drawQuota(usage, now)), RING_CELL_WIDTH);
      if (service.error) lines.unshift(COLORS.red(`${service.error}${windows.length > 0 ? "，以下是上次的資料" : ""}`));
      if (windows.length > 0) {
        const age = Math.max(0, now - Math.min(...windows.map((usage) => usage.capturedAt)));
        lines.push(COLORS.muted(`資料時間：${formatAge(age)}${age > STALE_AFTER_MS ? "，可能不是最新" : ""}`));
      }
      return lines;
    },
  });
}

function drawDetail(usage: UsageWindow, now: number, width: number): string[] {
  const percent = getCurrentPercent(usage, now);
  const pace = getPace(usage, now);
  const elapsedPercent = pace ? pace.elapsedRatio * 100 : null;
  const isAhead = percent !== null && elapsedPercent !== null && percent > elapsedPercent + AHEAD_MARGIN;
  const status = percent !== null && percent >= 100 ? COLORS.red(" 已用完") : isAhead ? COLORS.yellow(" 用量超前時間") : "";
  const details: string[] = [];
  if (pace && usage.durationMs !== null) {
    const days = usage.durationMs / DAY_MS;
    details.push(
      usage.durationMs >= DAY_MS
        ? `第 ${Math.min(days, Math.floor(pace.elapsedMs / DAY_MS) + 1)} 天（共 ${days} 天）`
        : `已過 ${formatDuration(pace.elapsedMs)}（共 ${usage.durationMs / HOUR_MS} 小時）`,
    );
  }
  if (usage.resetsAt !== null) details.push(`${formatMoment(usage.resetsAt, now)} 重設`);
  const label = isModelWindow(usage) ? `${usage.label} 每週上限` : usage.label;
  return [
    spread(bold(label) + status, bold(formatPercent(percent)), width),
    drawBar(percent, width, getUsageColor(percent), elapsedPercent),
    COLORS.muted(details.join(" · ")),
  ];
}

function detailCard(windows: UsageWindow[], now: number): Block {
  return card({
    title: "Claude 用量細項",
    aside: "┃ 時間進度",
    body: (width) =>
      windows.length === 0
        ? [COLORS.muted("目前沒有 Claude 用量資料")]
        : windows.flatMap((usage, index) => [...(index > 0 ? [""] : []), ...drawDetail(usage, now, width)]),
  });
}

function drawForecast(usage: UsageWindow, now: number): string[] {
  const pace = getPace(usage, now);
  const percent = getCurrentPercent(usage, now);
  const projected = pace?.projectedPercent ?? null;
  const isOver = projected !== null && projected > 100;
  let details = ["剛重設，資料還不夠估計"];
  if (percent !== null && percent >= 100) details = ["額度已經用完"];
  else if (pace?.exhaustsAt && usage.resetsAt !== null) {
    details = [`約 ${formatMoment(pace.exhaustsAt, now)} 用完`, `比重設早 ${formatDuration(usage.resetsAt - pace.exhaustsAt)}`];
  } else if (projected !== null) details = ["可以撐到重設"];
  return beside(drawGauge(projected, isOver ? COLORS.red : COLORS.blue), [
    bold(usage.label),
    `${(isOver ? COLORS.red : bold)(formatPercent(projected))} ${COLORS.muted("預估重設時")}`,
    ...details.map(COLORS.muted),
  ]);
}

function forecastCard(windows: UsageWindow[], now: number): Block {
  return card({
    title: "Claude 用量預測",
    aside: "依平均速度估計",
    body: () =>
      windows.length === 0
        ? [COLORS.muted("目前沒有 Claude 用量資料")]
        : windows.flatMap((usage, index) => [...(index > 0 ? [""] : []), ...drawForecast(usage, now)]),
  });
}

function trendCard(week: UsageWindow | null, curve: ActivitySummary["weekCurve"], now: number): Block {
  return card({
    title: "Claude 本週走勢",
    aside: "推估",
    body: (width) => {
      const pace = week && getPace(week, now);
      const percent = week && getCurrentPercent(week, now);
      const durationMs = week?.durationMs ?? null;
      if (!pace || percent === null || durationMs === null) return [COLORS.muted("等待本週用量資料")];
      const { startsAt, exhaustsAt, projectedPercent } = pace;
      const toX = (at: number) => Math.min(1, Math.max(0, (at - startsAt) / durationMs));
      const current = { x: toX(now), y: percent / 100 };
      const forecast = {
        x: exhaustsAt ? toX(exhaustsAt) : 1,
        y: Math.min(100, projectedPercent ?? percent) / 100,
      };
      const used = [...curve.map(({ at, share }) => ({ x: toX(at), y: (share * percent) / 100 })), current];
      const summary = exhaustsAt
        ? `照目前速度，約 ${formatMoment(exhaustsAt, now)} 用完本週額度。`
        : `照目前速度，重設時約用到 ${formatPercent(projectedPercent)}。`;
      const dayCount = Math.round(durationMs / DAY_MS);
      return [
        `${COLORS.blue("━━")} 累積用量   ${COLORS.orange("╍╍")} 預估   ${COLORS.gray("╍╍")} 平均步調   現在 ${bold(formatPercent(percent))}`,
        ...drawLines({
          series: [
            { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], color: COLORS.gray, isDashed: true },
            { points: [current, forecast], color: COLORS.orange, isDashed: true },
            { points: used, color: COLORS.blue },
          ],
          ticks: ["100%", "50%", "0"],
          width,
          rows: CHART_ROWS,
          labels: Array.from({ length: dayCount }, (_, index) => ({
            ratio: index / dayCount,
            text: `週${WEEKDAYS[new Date(startsAt + index * DAY_MS).getDay()]}`,
          })),
        }),
        ...wrap(`${summary}曲線形狀由本機紀錄推估，終點為官方數字。`, width).map(COLORS.muted),
      ];
    },
  });
}

export function renderOverview(snapshot: UsageSnapshot, now: number, width: number): string[] {
  const claude = snapshot.services.find((service) => service.id === "claude");
  const windows = claude?.windows ?? [];
  return [
    ...row(width, snapshot.services.map((service) => quotaCard(service, now))),
    ...row(width, [detailCard(windows, now), forecastCard(windows.filter((usage) => !isModelWindow(usage)), now)], [3, 2]),
    ...(snapshot.activity
      ? trendCard(findWeek(windows), snapshot.activity.weekCurve, now)(width)
      : activityStatus(snapshot)),
  ];
}
