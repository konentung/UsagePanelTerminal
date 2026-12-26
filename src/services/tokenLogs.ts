/** 解析 Claude Code 與 Codex 的本機紀錄；只取 token、模型、時間與專案，不保留對話內容。 */
import { asNumber, asRecord, asString, type JsonRecord } from "../shared/parsing.ts";
import type { ServiceId } from "../shared/usage.ts";

export interface TokenEvent {
  /** 同一次回應會重複寫入紀錄，以此去除重複。 */
  key: string;
  service: ServiceId;
  at: number;
  directory: string;
  sessionId: string;
  model: string;
  freshInput: number;
  output: number;
  cacheRead: number;
}

export interface LogParser {
  parseLine(line: string): TokenEvent | null;
}

function parseJson(line: string): JsonRecord | null {
  try {
    return asRecord(JSON.parse(line));
  } catch {
    return null;
  }
}

export class ClaudeLogParser implements LogParser {
  parseLine(line: string): TokenEvent | null {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) return null;
    const entry = parseJson(line);
    const message = asRecord(entry?.message);
    const usage = asRecord(message?.usage);
    const at = Date.parse(asString(entry?.timestamp) ?? "");
    const messageId = asString(message?.id);
    const model = asString(message?.model);
    if (entry?.type !== "assistant" || !usage || !messageId || Number.isNaN(at)) return null;
    if (!model || model === "<synthetic>") return null;
    return {
      key: `claude:${messageId}`,
      service: "claude",
      at,
      directory: asString(entry.cwd) ?? "",
      sessionId: asString(entry.sessionId) ?? "",
      model,
      freshInput: (asNumber(usage.input_tokens) ?? 0) + (asNumber(usage.cache_creation_input_tokens) ?? 0),
      output: asNumber(usage.output_tokens) ?? 0,
      cacheRead: asNumber(usage.cache_read_input_tokens) ?? 0,
    };
  }
}

/** Codex 的目錄與模型寫在較早的行，所以每個檔案要保有自己的狀態。 */
export class CodexLogParser implements LogParser {
  private sessionId = "";
  private directory = "";
  private model = "unknown";

  parseLine(line: string): TokenEvent | null {
    if (line.includes('"session_meta"') || line.includes('"turn_context"')) {
      this.updateContext(parseJson(line));
      return null;
    }
    if (!line.includes('"token_count"')) return null;
    const entry = parseJson(line);
    const payload = asRecord(entry?.payload);
    const info = asRecord(payload?.info);
    const usage = asRecord(info?.last_token_usage);
    const total = asNumber(asRecord(info?.total_token_usage)?.total_tokens);
    const at = Date.parse(asString(entry?.timestamp) ?? "");
    if (payload?.type !== "token_count" || !usage || total === null || Number.isNaN(at)) return null;
    const cacheRead = asNumber(usage.cached_input_tokens) ?? 0;
    return {
      key: `codex:${this.sessionId}:${total}`,
      service: "codex",
      at,
      directory: this.directory,
      sessionId: this.sessionId,
      model: this.model,
      freshInput: Math.max(0, (asNumber(usage.input_tokens) ?? 0) - cacheRead),
      output: asNumber(usage.output_tokens) ?? 0,
      cacheRead,
    };
  }

  private updateContext(entry: JsonRecord | null): void {
    const payload = asRecord(entry?.payload);
    if (!payload || (entry?.type !== "session_meta" && entry?.type !== "turn_context")) return;
    if (entry.type === "session_meta") this.sessionId = asString(payload.id) ?? this.sessionId;
    this.directory = asString(payload.cwd) ?? this.directory;
    this.model = asString(payload.model) ?? this.model;
  }
}
