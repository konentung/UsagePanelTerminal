import { homedir } from "node:os";
import { join } from "node:path";
import { asNumber, asRecord, asString, clampPercent } from "../shared/parsing.ts";
import type { UsageWindow } from "../shared/usage.ts";
import type { ProviderReading, UsageProvider } from "./UsageProvider.ts";

const DEFAULT_USAGE_FILE = join(homedir(), ".claude", "usage-panel", "claude.json");
const CLI_TIMEOUT_MS = 20_000;
/** CLI 會向官方查詢，間隔拉長以免被限流；每分鐘的變化由 statusline 檔案補上。 */
const CLI_INTERVAL_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const FIVE_HOURS_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;
const STATUSLINE_WINDOWS = [
  { id: "five_hour", label: "5 小時工作階段", durationMs: FIVE_HOURS_MS },
  { id: "seven_day", label: "本週", durationMs: WEEK_MS },
] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 解析 statusline.sh 寫出的檔案。 */
export function parseStatuslineUsage(raw: unknown): UsageWindow[] {
  const root = asRecord(raw);
  const windows: UsageWindow[] = [];
  for (const definition of STATUSLINE_WINDOWS) {
    const entry = asRecord(root?.[definition.id]);
    const usedPercent = asNumber(entry?.used_percentage);
    const capturedAt = asNumber(entry?.captured_at);
    if (usedPercent === null || capturedAt === null) continue;
    const resetsAt = asNumber(entry?.resets_at);
    windows.push({
      ...definition,
      usedPercent: clampPercent(usedPercent),
      resetsAt: resetsAt === null ? null : resetsAt * 1000,
      capturedAt: capturedAt * 1000,
    });
  }
  return windows;
}

/** 解析「resets Dec 31 at 3am」或「resets Dec 31, 3am」；CLI 使用本機時區且不含年份。 */
function parseResetTime(line: string, now: number): number | null {
  const match = /resets ([A-Z][a-z]{2}) (\d{1,2})(?: at|,) (\d{1,2})(?::(\d{2}))?(am|pm)/.exec(line);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1] ?? "");
  if (month < 0) return null;
  const hour = (Number(match[3]) % 12) + (match[5] === "pm" ? 12 : 0);
  const toTime = (year: number) => new Date(year, month, Number(match[2]), hour, Number(match[4] ?? 0)).getTime();
  const year = new Date(now).getFullYear();
  const isPastYearEnd = toTime(year) < now - 30 * 24 * HOUR_MS;
  return toTime(isPastYearEnd ? year + 1 : year);
}

/** 解析 `claude -p "/usage"` 的文字，包含個別模型的每週上限。 */
export function parseUsageText(text: string, now: number): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const line of text.split("\n")) {
    const match = /^Current (session|week)(?: \(([^)]+)\))?: (\d+(?:\.\d+)?)% used/.exec(line.trim());
    if (!match) continue;
    const isSession = match[1] === "session";
    const model = !isSession && match[2] && match[2] !== "all models" ? match[2] : null;
    windows.push({
      id: isSession ? "five_hour" : model ? `model:${model}` : "seven_day",
      label: isSession ? "5 小時工作階段" : (model ?? "本週"),
      usedPercent: clampPercent(Number(match[3])),
      resetsAt: parseResetTime(line, now),
      durationMs: isSession ? FIVE_HOURS_MS : WEEK_MS,
      capturedAt: now,
    });
  }
  return windows;
}

/** 同一區間取較新的一筆；重置時間已過的百分比視為無效。 */
export function mergeWindows(sources: UsageWindow[][], now: number): UsageWindow[] {
  const merged = new Map<string, UsageWindow>();
  for (const usage of sources.flat()) {
    const current = merged.get(usage.id);
    if (!current || usage.capturedAt > current.capturedAt) merged.set(usage.id, usage);
  }
  return [...merged.values()].map((usage) =>
    usage.resetsAt !== null && usage.resetsAt <= now ? { ...usage, usedPercent: null } : usage,
  );
}

async function runClaude(args: string[]): Promise<unknown> {
  const child = Bun.spawn([process.env.CLAUDE_BIN ?? "claude", ...args], {
    cwd: homedir(),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: CLI_TIMEOUT_MS,
  });
  return JSON.parse(await new Response(child.stdout).text());
}

export class ClaudeProvider implements UsageProvider {
  readonly id = "claude" as const;
  readonly name = "Claude";
  private plan: string | null = null;
  private cliWindows: UsageWindow[] = [];
  private lastCliReadAt = 0;

  constructor(private readonly usageFile = process.env.CLAUDE_USAGE_FILE ?? DEFAULT_USAGE_FILE) {}

  async read(): Promise<ProviderReading> {
    const [fileWindows] = await Promise.all([this.readStatuslineFile(), this.refreshFromCli()]);
    const windows = mergeWindows([fileWindows, this.cliWindows], Date.now());
    if (windows.length === 0) throw new Error("讀不到 Claude 用量，請確認 Claude Code 已登入");
    return { plan: this.plan, windows };
  }

  private async readStatuslineFile(): Promise<UsageWindow[]> {
    try {
      return parseStatuslineUsage(await Bun.file(this.usageFile).json());
    } catch {
      return [];
    }
  }

  /** `/usage` 是本機指令，不會呼叫模型；不載入設定檔，避免觸發 hooks 與 MCP。 */
  private async refreshFromCli(): Promise<void> {
    if (Date.now() - this.lastCliReadAt < CLI_INTERVAL_MS) return;
    this.lastCliReadAt = Date.now();
    try {
      const output = await runClaude([
        "-p",
        "/usage",
        "--output-format",
        "json",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--strict-mcp-config",
      ]);
      const windows = parseUsageText(asString(asRecord(output)?.result) ?? "", Date.now());
      if (windows.length > 0) this.cliWindows = windows;
      // 只取方案名稱，不保留其他帳號資訊。
      this.plan ??= asString(asRecord(await runClaude(["auth", "status"]))?.subscriptionType);
    } catch (error) {
      console.error("[claude] /usage 讀取失敗", error instanceof Error ? error.message : error);
    }
  }
}
