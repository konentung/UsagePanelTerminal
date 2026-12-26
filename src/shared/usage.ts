/** 資料服務與畫面共用的資料格式。時間一律為 Unix 毫秒。 */
export type ServiceId = "claude" | "codex";

export interface UsageWindow {
  id: string;
  label: string;
  /** null 表示目前沒有可信的數值，畫面不可顯示成 0%。 */
  usedPercent: number | null;
  resetsAt: number | null;
  durationMs: number | null;
  capturedAt: number;
}

export interface ServiceUsage {
  id: ServiceId;
  name: string;
  plan: string | null;
  windows: UsageWindow[];
  /** 本次讀取失敗的原因；windows 仍可能保留上次成功的資料。 */
  error: string | null;
}

export interface DailyUsage {
  /** 當地日期 YYYY-MM-DD */
  date: string;
  claude: number;
  codex: number;
  claudeFreshInput: number;
  claudeOutput: number;
  requests: Record<ServiceId, number>;
}

export interface ModelTokens {
  service: ServiceId;
  model: string;
  tokens: number;
}

/** share 為 0–1，代表占該服務本週加權用量的比例。 */
export interface ProjectShare {
  name: string;
  services: ServiceId[];
  sessions: number;
  claudeShare: number;
  codexShare: number;
}

export interface ProjectDay {
  date: string;
  isCurrentWeek: boolean;
  /** 與 projects 同順序；以本週總量為 1，所以上週的日子加總可能超過 1。 */
  claudeShares: number[];
}

export interface ActivitySummary {
  scannedAt: number;
  daily: DailyUsage[];
  models: ModelTokens[];
  /** [星期一到日][0–23 時] 的請求次數 */
  heatmap: number[][];
  projects: ProjectShare[];
  projectDays: ProjectDay[];
  weekCurve: { at: number; share: number }[];
}

/** 日期為 UTC 的 YYYY-MM-DD */
export interface ConsoleDay {
  date: string;
  costUsd: number;
  tokens: number;
  requests: number;
}

/** model 為 null 代表程式碼執行等不屬於模型的項目。 */
export interface ConsoleModel {
  model: string | null;
  costUsd: number;
  tokens: number;
  requests: number;
}

export interface ConsoleSummary {
  /** 官方資料更新到的時間，之後的用量尚未計入。 */
  dataRefreshedAt: number | null;
  /** UTC 月份 YYYY-MM */
  month: string;
  monthCostUsd: number;
  daily: ConsoleDay[];
  models: ConsoleModel[];
}

export interface UsageSnapshot {
  generatedAt: number;
  services: ServiceUsage[];
  /** null 表示第一次掃描本機紀錄尚未完成。 */
  activity: ActivitySummary | null;
  activityError: string | null;
  /** null 表示未設定金鑰或尚未讀到資料。 */
  consoleUsage: ConsoleSummary | null;
  consoleError: string | null;
}
