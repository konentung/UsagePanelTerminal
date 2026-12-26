import type { ActivitySummary, DailyUsage, ModelTokens, ProjectDay, ServiceId } from "../shared/usage.ts";
import { OTHER_PROJECT } from "./ProjectResolver.ts";
import type { TokenEvent } from "./tokenLogs.ts";

export type WeekStarts = Record<ServiceId, number>;

const HOUR_MS = 3_600_000;
const DAILY_COUNT = 30;
const PROJECT_DAY_COUNT = 7;
const TOP_PROJECT_COUNT = 4;

interface ProjectTotals {
  weights: Record<ServiceId, number>;
  sessions: Set<string>;
}

/**
 * 官方沒有公布額度的計算方式，這裡以各類 token 的相對價格近似：
 * 輸出為輸入的 5 倍，讀取快取為 0.1 倍。只用來估算占比。
 */
function getWeight(event: TokenEvent): number {
  return event.freshInput + event.output * 5 + event.cacheRead * 0.1;
}

function toDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function listRecentDates(now: number, count: number): string[] {
  const today = new Date(now);
  return Array.from({ length: count }, (_, index) =>
    toDateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1 - index)).getTime()),
  );
}

function divide(value: number, total: number): number {
  return total > 0 ? value / total : 0;
}

export function summarizeActivity(
  events: TokenEvent[],
  resolveProject: (directory: string) => string,
  weekStarts: WeekStarts,
  now: number,
): ActivitySummary {
  const daily = new Map<string, DailyUsage>(
    listRecentDates(now, DAILY_COUNT).map((date) => [
      date,
      { date, claude: 0, codex: 0, claudeFreshInput: 0, claudeOutput: 0, requests: { claude: 0, codex: 0 } },
    ]),
  );
  const models = new Map<string, ModelTokens>();
  const heatmap = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const totals = new Map<string, ProjectTotals>();
  const claudeByDay = new Map<string, Map<string, number>>();
  const curveHours = new Array<number>(Math.max(1, Math.ceil((now - weekStarts.claude) / HOUR_MS))).fill(0);
  const weekWeight: Record<ServiceId, number> = { claude: 0, codex: 0 };

  for (const event of events) {
    const date = toDateKey(event.at);
    const day = daily.get(date);
    if (!day) continue;
    const tokens = event.freshInput + event.output + event.cacheRead;
    const weight = getWeight(event);
    const project = resolveProject(event.directory);

    day[event.service] += tokens;
    day.requests[event.service] += 1;
    if (event.service === "claude") {
      day.claudeFreshInput += event.freshInput;
      day.claudeOutput += event.output;
    }

    const modelKey = `${event.service}:${event.model}`;
    const model = models.get(modelKey) ?? { service: event.service, model: event.model, tokens: 0 };
    model.tokens += tokens;
    models.set(modelKey, model);

    const localTime = new Date(event.at);
    const heatRow = heatmap[(localTime.getDay() + 6) % 7];
    if (heatRow) heatRow[localTime.getHours()] = (heatRow[localTime.getHours()] ?? 0) + 1;

    if (event.at < weekStarts[event.service]) continue;
    weekWeight[event.service] += weight;
    const total = totals.get(project) ?? { weights: { claude: 0, codex: 0 }, sessions: new Set<string>() };
    total.weights[event.service] += weight;
    total.sessions.add(`${event.service}:${event.sessionId}`);
    totals.set(project, total);
    if (event.service === "claude") {
      const hour = Math.min(curveHours.length - 1, Math.floor((event.at - weekStarts.claude) / HOUR_MS));
      curveHours[hour] = (curveHours[hour] ?? 0) + weight;
      // 換算比例只適用本週，重設前的用量不能一起算。
      const projectWeights = claudeByDay.get(date) ?? new Map<string, number>();
      projectWeights.set(project, (projectWeights.get(project) ?? 0) + weight);
      claudeByDay.set(date, projectWeights);
    }
  }

  const getShares = (total: ProjectTotals) => ({
    claudeShare: divide(total.weights.claude, weekWeight.claude),
    codexShare: divide(total.weights.codex, weekWeight.codex),
  });
  const ranked = [...totals]
    .filter(([name]) => name !== OTHER_PROJECT)
    .sort(([, a], [, b]) => {
      const [first, second] = [getShares(a), getShares(b)];
      return second.claudeShare + second.codexShare - (first.claudeShare + first.codexShare);
    })
    .slice(0, TOP_PROJECT_COUNT);
  const topNames = new Set(ranked.map(([name]) => name));
  const other: ProjectTotals = { weights: { claude: 0, codex: 0 }, sessions: new Set() };
  for (const [name, total] of totals) {
    if (topNames.has(name)) continue;
    other.weights.claude += total.weights.claude;
    other.weights.codex += total.weights.codex;
    for (const session of total.sessions) other.sessions.add(session);
  }
  const projects = [...ranked, [OTHER_PROJECT, other] as const].map(([name, total]) => ({
    name,
    services: (["claude", "codex"] as const).filter((service) => total.weights[service] > 0),
    sessions: total.sessions.size,
    ...getShares(total),
  }));

  const projectDays = listRecentDates(now, PROJECT_DAY_COUNT).map((date): ProjectDay => {
    const weights = claudeByDay.get(date) ?? new Map<string, number>();
    const named = ranked.map(([name]) => weights.get(name) ?? 0);
    const dayTotal = [...weights.values()].reduce((sum, value) => sum + value, 0);
    const rest = dayTotal - named.reduce((sum, value) => sum + value, 0);
    return {
      date,
      isCurrentWeek: date >= toDateKey(weekStarts.claude),
      claudeShares: [...named, Math.max(0, rest)].map((value) => divide(value, weekWeight.claude)),
    };
  });

  let accumulated = 0;
  const weekCurve = [{ at: weekStarts.claude, share: 0 }];
  curveHours.forEach((weight, hour) => {
    accumulated += weight;
    weekCurve.push({
      at: Math.min(now, weekStarts.claude + (hour + 1) * HOUR_MS),
      share: divide(accumulated, weekWeight.claude),
    });
  });

  return {
    scannedAt: now,
    daily: [...daily.values()],
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    heatmap,
    projects,
    projectDays,
    weekCurve,
  };
}
