import type { ServiceId, UsageWindow } from "../shared/usage.ts";

export interface ProviderReading {
  plan: string | null;
  windows: UsageWindow[];
}

/** 每個 AI 服務實作一個；讀取失敗時丟出訊息可直接給使用者看的 Error。 */
export interface UsageProvider {
  readonly id: ServiceId;
  readonly name: string;
  read(): Promise<ProviderReading>;
}
