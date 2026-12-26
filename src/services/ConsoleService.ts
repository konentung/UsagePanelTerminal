import { asNumber, asRecord, asString, type JsonRecord } from "../shared/parsing.ts";
import type { ConsoleDay, ConsoleModel, ConsoleSummary } from "../shared/usage.ts";

const BASE_URL = "https://api.anthropic.com/v1/organizations/analytics";
const HEADERS = { "anthropic-version": "2023-06-01", "anthropic-beta": "analytics-usage-cost-2026-08-24" };
const DAY_MS = 86_400_000;
/** API 單次查詢的上限，剛好涵蓋任何一個完整月份。 */
const RANGE_DAYS = 31;
const VISIBLE_DAYS = 30;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const READ_TIMEOUT_MS = 20_000;
/** 官方資料數小時才更新一次，不需要每分鐘查詢。 */
const MIN_INTERVAL_MS = 5 * 60_000;

export interface ConsoleReport {
  rows: JsonRecord[];
  refreshedAt: number | null;
}

const toDateKey = (timestamp: number) => new Date(timestamp).toISOString().slice(0, 10);

function getRangeStart(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS - (RANGE_DAYS - 1) * DAY_MS;
}

/** 合併費用與用量兩份報表；日期以 UTC 計，與 Console 相同。 */
export function summarizeConsole(cost: ConsoleReport, usage: ConsoleReport, now: number): ConsoleSummary {
  const start = getRangeStart(now);
  const days = new Map<string, ConsoleDay>();
  for (let index = 0; index < RANGE_DAYS; index++) {
    const date = toDateKey(start + index * DAY_MS);
    days.set(date, { date, costUsd: 0, tokens: 0, requests: 0 });
  }
  const visibleDates = new Set([...days.keys()].slice(-VISIBLE_DAYS));
  const models = new Map<string | null, ConsoleModel>();

  const add = (row: JsonRecord, amounts: Omit<ConsoleDay, "date">) => {
    const date = asString(row.starting_at)?.slice(0, 10) ?? "";
    const day = days.get(date);
    if (!day) throw new Error("Console 回傳的日期無法辨識");
    const name = asString(asRecord(row.group)?.model);
    const model = models.get(name) ?? { model: name, costUsd: 0, tokens: 0, requests: 0 };
    for (const target of visibleDates.has(date) ? [day, model] : [day]) {
      target.costUsd += amounts.costUsd;
      target.tokens += amounts.tokens;
      target.requests += amounts.requests;
    }
    if (visibleDates.has(date)) models.set(name, model);
  };

  for (const row of cost.rows) {
    const amount = asString(asRecord(row.cost)?.amount);
    const cents = amount === null ? Number.NaN : Number(amount);
    if (!Number.isFinite(cents)) throw new Error("Console 回傳的費用格式無法辨識");
    add(row, { costUsd: cents / 100, tokens: 0, requests: 0 });
  }
  for (const row of usage.rows) {
    const metrics = asRecord(row.usage);
    const tokens = asNumber(metrics?.total_tokens);
    if (tokens === null) throw new Error("Console 回傳的用量格式無法辨識");
    add(row, { costUsd: 0, tokens, requests: asNumber(metrics?.requests) ?? 0 });
  }

  const allDays = [...days.values()];
  const month = toDateKey(now).slice(0, 7);
  const refreshedAt = [cost.refreshedAt, usage.refreshedAt].filter((value) => value !== null);
  return {
    dataRefreshedAt: refreshedAt.length > 0 ? Math.min(...refreshedAt) : null,
    month,
    monthCostUsd: allDays.filter((day) => day.date.startsWith(month)).reduce((sum, day) => sum + day.costUsd, 0),
    daily: allDays.slice(-VISIBLE_DAYS),
    models: [...models.values()].sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens),
  };
}

function describeStatus(status: number): string {
  if (status === 401) return "Console 金鑰無效或已過期，請到 Admin keys 重新建立";
  if (status === 403) return "這把 Console 金鑰沒有讀取用量的權限";
  if (status === 429) return "Console 查詢太頻繁，稍後會自動重試";
  return `Console 暫時無法讀取（HTTP ${status}）`;
}

/** 讀取 Claude Console 的費用與用量；失敗時保留上次成功的資料。 */
export class ConsoleService {
  summary: ConsoleSummary | null = null;
  error: string | null = null;
  private loadedAt = 0;
  private pendingRefresh: Promise<void> | null = null;

  constructor(private readonly adminKey: string | null) {
    if (!adminKey) this.error = "尚未設定 Console 金鑰：在 .env 填入 ANTHROPIC_ADMIN_KEY 後重新啟動";
  }

  refresh(): Promise<void> {
    if (!this.adminKey || Date.now() - this.loadedAt < MIN_INTERVAL_MS) return Promise.resolve();
    this.pendingRefresh ??= this.load(this.adminKey).finally(() => {
      this.pendingRefresh = null;
    });
    return this.pendingRefresh;
  }

  private async load(adminKey: string): Promise<void> {
    const now = Date.now();
    try {
      const [cost, usage] = await Promise.all([
        this.readReport("cost", adminKey, now),
        this.readReport("usage", adminKey, now),
      ]);
      this.summary = summarizeConsole(cost, usage, now);
      this.error = null;
      this.loadedAt = now;
    } catch (error) {
      const isKnown = error instanceof Error && error.message.includes("Console");
      this.error = isKnown ? error.message : "連不上 Claude Console，稍後會自動重試";
    }
  }

  private async readReport(name: "cost" | "usage", adminKey: string, now: number): Promise<ConsoleReport> {
    const start = getRangeStart(now);
    const query = new URLSearchParams({
      starting_at: new Date(start).toISOString(),
      ending_at: new Date(start + RANGE_DAYS * DAY_MS).toISOString(),
      time_bucket_width: "1d",
      "group_by[]": "model",
      order_by: "time",
      limit: String(PAGE_SIZE),
    });
    const rows: JsonRecord[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const response = await fetch(`${BASE_URL}/${name}?${query}`, {
        headers: { ...HEADERS, "x-api-key": adminKey },
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(describeStatus(response.status));
      const body = asRecord(await response.json());
      if (!body || !Array.isArray(body.data)) throw new Error("Console 回傳的格式無法辨識");
      for (const entry of body.data) {
        const row = asRecord(entry);
        if (row) rows.push(row);
      }
      const nextPage = asString(body.next_page);
      if (!body.has_more || !nextPage) {
        const refreshedAt = Date.parse(asString(body.data_refreshed_at) ?? "");
        return { rows, refreshedAt: Number.isNaN(refreshedAt) ? null : refreshedAt };
      }
      query.set("page", nextPage);
    }
    throw new Error("Console 資料量超過可讀取的頁數");
  }
}
