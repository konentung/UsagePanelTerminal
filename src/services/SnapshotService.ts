import type { ServiceId, UsageSnapshot } from "../shared/usage.ts";
import { ActivityService } from "./ActivityService.ts";
import type { WeekStarts } from "./activitySummary.ts";
import { ClaudeProvider } from "./ClaudeProvider.ts";
import { CodexProvider } from "./CodexProvider.ts";
import { ConsoleService } from "./ConsoleService.ts";
import { type QuotaSnapshot, UsageService } from "./UsageService.ts";

const WEEK_MS = 7 * 24 * 3_600_000;

/** 以每週額度的重置時間推回本週起點；沒有資料時用最近 7 天。 */
function getWeekStarts(quota: QuotaSnapshot): WeekStarts {
  const now = Date.now();
  const getStart = (id: ServiceId) => {
    const week = quota.services
      .find((service) => service.id === id)
      ?.windows.find((usage) => usage.durationMs === WEEK_MS && usage.resetsAt !== null && usage.resetsAt > now);
    return week?.resetsAt ? week.resetsAt - WEEK_MS : now - WEEK_MS;
  };
  return { claude: getStart("claude"), codex: getStart("codex") };
}

/** 彙整額度、本機紀錄與 Console；哪個來源先讀完就先通知畫面。 */
export class SnapshotService {
  private readonly usageService = new UsageService([new ClaudeProvider(), new CodexProvider()]);
  private readonly activityService = new ActivityService();
  private readonly consoleService: ConsoleService;
  private quota: QuotaSnapshot | null = null;

  constructor(
    adminKey: string | null,
    private readonly onUpdate: (snapshot: UsageSnapshot) => void,
  ) {
    this.consoleService = new ConsoleService(adminKey);
  }

  async refresh(): Promise<void> {
    await Promise.all([
      this.usageService.refresh().then((quota) => {
        this.quota = quota;
        this.publish();
      }),
      this.activityService.refresh().then(() => this.publish()),
      this.consoleService.refresh().then(() => this.publish()),
    ]);
  }

  private publish(): void {
    // 專案占比要用官方的每週起點計算，所以等額度讀完才顯示。
    if (!this.quota) return;
    this.onUpdate({
      ...this.quota,
      activity: this.activityService.getSummary(getWeekStarts(this.quota)),
      activityError: this.activityService.error,
      consoleUsage: this.consoleService.summary,
      consoleError: this.consoleService.error,
    });
  }
}
