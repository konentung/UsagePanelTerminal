import type { ServiceUsage } from "../shared/usage.ts";
import type { UsageProvider } from "./UsageProvider.ts";

export interface QuotaSnapshot {
  generatedAt: number;
  services: ServiceUsage[];
}

/** 彙整各服務並快取結果；單一服務失敗時保留它上次成功的資料。 */
export class UsageService {
  private snapshot: QuotaSnapshot | null = null;
  private pendingRefresh: Promise<QuotaSnapshot> | null = null;

  constructor(private readonly providers: UsageProvider[]) {}

  async getSnapshot(): Promise<QuotaSnapshot> {
    return this.snapshot ?? this.refresh();
  }

  /** 同時多次呼叫只會實際查詢一次。 */
  refresh(): Promise<QuotaSnapshot> {
    this.pendingRefresh ??= this.collect().finally(() => {
      this.pendingRefresh = null;
    });
    return this.pendingRefresh;
  }

  private async collect(): Promise<QuotaSnapshot> {
    const services = await Promise.all(this.providers.map((provider) => this.readProvider(provider)));
    this.snapshot = { generatedAt: Date.now(), services };
    return this.snapshot;
  }

  private async readProvider(provider: UsageProvider): Promise<ServiceUsage> {
    const { id, name } = provider;
    try {
      return { id, name, ...(await provider.read()), error: null };
    } catch (error) {
      const previous = this.snapshot?.services.find((service) => service.id === id);
      const message = error instanceof Error ? error.message : "讀取失敗";
      return { id, name, plan: previous?.plan ?? null, windows: previous?.windows ?? [], error: message };
    }
  }
}
