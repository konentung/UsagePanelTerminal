import { homedir } from "node:os";
import { asNumber, asRecord, asString, clampPercent } from "../shared/parsing.ts";
import type { UsageWindow } from "../shared/usage.ts";
import type { ProviderReading, UsageProvider } from "./UsageProvider.ts";

const READ_TIMEOUT_MS = 20_000;
const RATE_LIMITS_REQUEST_ID = 2;
const REQUESTS = [
  { id: 1, method: "initialize", params: { clientInfo: { name: "usage-panel", version: "0.1.0" } } },
  { method: "initialized" },
  { id: RATE_LIMITS_REQUEST_ID, method: "account/rateLimits/read" },
];

function formatWindowLabel(minutes: number | null, fallback: string): string {
  if (minutes === null) return fallback;
  if (minutes === 10_080) return "每週";
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `${minutes / 60} 小時`;
  return `${minutes} 分鐘`;
}

/** 解析 account/rateLimits/read 的 result。 */
export function parseCodexUsage(result: unknown, now: number): ProviderReading {
  const limits = asRecord(asRecord(result)?.rateLimits);
  if (!limits) throw new Error("Codex 回傳的用量格式無法辨識");
  const windows: UsageWindow[] = [];
  for (const id of ["primary", "secondary"] as const) {
    const entry = asRecord(limits[id]);
    const usedPercent = asNumber(entry?.usedPercent);
    if (usedPercent === null) continue;
    const resetsAtSeconds = asNumber(entry?.resetsAt);
    const durationMinutes = asNumber(entry?.windowDurationMins);
    windows.push({
      id,
      label: formatWindowLabel(durationMinutes, id === "primary" ? "短期" : "長期"),
      usedPercent: clampPercent(usedPercent),
      resetsAt: resetsAtSeconds === null ? null : resetsAtSeconds * 1000,
      durationMs: durationMinutes === null ? null : durationMinutes * 60_000,
      capturedAt: now,
    });
  }
  if (windows.length === 0) throw new Error("Codex 沒有回傳用量資料");
  return { plan: asString(limits.planType), windows };
}

async function readRateLimitsResponse(stdout: ReadableStream<Uint8Array>): Promise<unknown> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stdout) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      let message: Record<string, unknown> | null = null;
      try {
        message = asRecord(JSON.parse(line));
      } catch {
        continue;
      }
      if (message?.id !== RATE_LIMITS_REQUEST_ID) continue;
      if (message.error) {
        console.error("[codex]", JSON.stringify(message.error));
        throw new Error("Codex 拒絕查詢，請確認已執行 codex login");
      }
      return message.result;
    }
  }
  throw new Error("Codex 沒有回應或查詢逾時");
}

/** 透過官方 Codex CLI 查詢，登入憑證由 CLI 自行處理。 */
export class CodexProvider implements UsageProvider {
  readonly id = "codex" as const;
  readonly name = "ChatGPT";

  constructor(private readonly binary = process.env.CODEX_BIN ?? "codex") {}

  async read(): Promise<ProviderReading> {
    const child = this.spawnAppServer();
    try {
      for (const request of REQUESTS) child.stdin.write(`${JSON.stringify(request)}\n`);
      await child.stdin.flush();
      return parseCodexUsage(await readRateLimitsResponse(child.stdout), Date.now());
    } finally {
      child.kill();
      await child.exited;
    }
  }

  private spawnAppServer() {
    try {
      return Bun.spawn([this.binary, "app-server"], {
        cwd: homedir(),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
        timeout: READ_TIMEOUT_MS,
        killSignal: "SIGKILL",
      });
    } catch {
      throw new Error("找不到 Codex CLI，無法讀取用量");
    }
  }
}
