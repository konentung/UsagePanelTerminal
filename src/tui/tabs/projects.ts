import { formatPercent, parseDateKey, WEEKDAYS } from "../../shared/format.ts";
import { getCurrentPercent } from "../../shared/pace.ts";
import type { ProjectDay, ProjectShare, ServiceId, UsageSnapshot } from "../../shared/usage.ts";
import { bold, COLORS, fit, getProjectColor, spread, wrap } from "../ansi.ts";
import { drawBar, drawRing, drawStack } from "../charts.ts";
import { type Block, card, row, table } from "../layout.ts";
import { activityStatus, findWeek } from "./shared.ts";

const SERVICE_NAMES: Record<ServiceId, string> = { claude: "Claude Code", codex: "Codex" };
const RING_COLUMNS = 20;
const CHART_ROWS = 12;
const PERCENT_WIDTH = 5;

function donutCard(projects: ProjectShare[], weekPercent: number | null): Block {
  return card({
    title: "專案占比",
    aside: "推估",
    body: (width) => {
      const segments = projects.map((project, index) => ({
        share: project.claudeShare,
        color: getProjectColor(index, projects.length),
      }));
      const indent = " ".repeat(Math.max(0, Math.floor((width - RING_COLUMNS) / 2)));
      return [
        COLORS.muted("Claude 本週用量由哪些專案用掉"),
        ...drawRing(segments, formatPercent(weekPercent), "本週已用", RING_COLUMNS).map((line) => indent + line),
        ...projects.map((project, index) =>
          spread(
            `${getProjectColor(index, projects.length)("■")} ${project.name}`,
            bold(formatPercent(project.claudeShare * 100)),
            width,
          ),
        ),
      ];
    },
  });
}

function daysCard(days: ProjectDay[], projects: ProjectShare[], weekPercent: number | null): Block {
  return card({
    title: "每日用量（依專案）",
    aside: "推估",
    body: (width) => {
      const bars = days.map((day) => {
        const segments = day.claudeShares.map((share, index) => ({
          value: share * (weekPercent ?? 0),
          color: getProjectColor(index, projects.length),
        }));
        return { ...day, segments, total: segments.reduce((sum, { value }) => sum + value, 0) };
      });
      const max = Math.max(1, ...bars.map((bar) => bar.total));
      const step = Math.max(PERCENT_WIDTH, Math.floor(width / Math.max(1, bars.length)));
      const barWidth = step - 2;
      const columns = bars.map((bar) => {
        const lines = drawStack(bar.segments, max, CHART_ROWS, barWidth);
        // 數值放在長條正上方。
        const height = bar.total > 0 ? Math.ceil(Math.max(1, Math.round((bar.total / max) * CHART_ROWS * 2)) / 2) : 0;
        const label = fit(COLORS.muted(formatPercent(bar.isCurrentWeek ? bar.total : null)), barWidth);
        const cells = [" ".repeat(barWidth), ...lines];
        cells[CHART_ROWS - height] = label;
        const weekday = WEEKDAYS[parseDateKey(bar.date).getDay()] ?? "";
        return [...cells, fit(bar.isCurrentWeek ? bold(weekday) : COLORS.muted(weekday), barWidth)];
      });
      return [
        COLORS.muted("近 7 天 · Claude · 占每週上限"),
        ...Array.from({ length: CHART_ROWS + 2 }, (_, line) => columns.map((cells) => `${cells[line]}  `).join("")),
        ...wrap("粗體為本週；重設前的用量無法換算，不列入。", width).map(COLORS.muted),
      ];
    },
  });
}

function tableCard(projects: ProjectShare[], claudePercent: number | null, codexPercent: number | null): Block {
  return card({
    title: "專案用量分析",
    aside: "推估",
    body: (width) => {
      const isNarrow = width < 90;
      const [toolWidth, sessionWidth] = [isNarrow ? 0 : 19, 8];
      const rest = width - sessionWidth - (isNarrow ? 6 : toolWidth + 8);
      const shareWidth = Math.max(8, Math.floor(rest * 0.3));
      const drawShare = (share: number, weekPercent: number | null) => {
        const percent = weekPercent === null ? null : share * weekPercent;
        const barWidth = shareWidth - PERCENT_WIDTH;
        return `${drawBar(percent, barWidth, COLORS.blue)}${fit(formatPercent(percent), PERCENT_WIDTH, "right")}`;
      };
      const columns = [
        { title: "專案", width: Math.max(8, rest - shareWidth * 2) },
        { title: "使用工具", width: toolWidth },
        { title: "工作階段", width: sessionWidth, align: "right" as const },
        { title: "Claude 本週", width: shareWidth },
        { title: "ChatGPT 本週", width: shareWidth },
      ];
      const rows = projects.map((project, index) => [
        `${getProjectColor(index, projects.length)("■")} ${project.name}`,
        COLORS.muted(project.services.map((service) => SERVICE_NAMES[service]).join("、") || "—"),
        String(project.sessions),
        drawShare(project.claudeShare, claudePercent),
        drawShare(project.codexShare, codexPercent),
      ]);
      const total = [
        bold("合計"),
        "",
        bold(String(projects.reduce((sum, project) => sum + project.sessions, 0))),
        fit(bold(formatPercent(claudePercent)), shareWidth, "right"),
        fit(bold(formatPercent(codexPercent)), shareWidth, "right"),
      ];
      const isVisible = (_: unknown, index: number) => !isNarrow || index !== 1;
      const [head = "", ...lines] = table(
        columns.filter(isVisible),
        [...rows, total].map((cells) => cells.filter(isVisible)),
      );
      return [head, ...lines.slice(0, -1), COLORS.track("─".repeat(width)), lines.at(-1) ?? ""];
    },
  });
}

export function renderProjects(snapshot: UsageSnapshot, now: number, width: number): string[] {
  const { activity } = snapshot;
  if (!activity) return activityStatus(snapshot);
  const getPercent = (id: ServiceId) => {
    const week = findWeek(snapshot.services.find((service) => service.id === id)?.windows ?? []);
    return week && getCurrentPercent(week, now);
  };
  const claudePercent = getPercent("claude");
  const notice = "這一頁都是推估：以官方的本週總百分比，依這台電腦的 Token 紀錄分配到各專案。網頁對話與其他裝置的用量無法分開計算。";
  return [
    ...wrap(notice, width - 2).map((line) => ` ${COLORS.muted(line)}`),
    ...row(
      width,
      [donutCard(activity.projects, claudePercent), daysCard(activity.projectDays, activity.projects, claudePercent)],
      [1, 2],
    ),
    ...tableCard(activity.projects, claudePercent, getPercent("codex"))(width),
  ];
}
