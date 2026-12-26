import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ActivitySummary } from "../shared/usage.ts";
import { summarizeActivity, type WeekStarts } from "./activitySummary.ts";
import { ProjectResolver } from "./ProjectResolver.ts";
import { ClaudeLogParser, CodexLogParser, type LogParser, type TokenEvent } from "./tokenLogs.ts";

const RETENTION_MS = 31 * 24 * 3_600_000;
/** 紀錄可能有數百 MB，小塊讀取以壓低記憶體。 */
const CHUNK_BYTES = 4 * 1024 * 1024;
const NEWLINE = 10;

interface LogSource {
  directory: string;
  /** 含有任一標記的行才需要解析，其餘略過不轉成字串。 */
  markers: string[];
  createParser: () => LogParser;
}

interface FileProgress {
  offset: number;
  parser: LogParser;
}

const DEFAULT_SOURCES: LogSource[] = [
  {
    directory: join(homedir(), ".claude", "projects"),
    markers: ['"usage"'],
    createParser: () => new ClaudeLogParser(),
  },
  {
    directory: join(homedir(), ".codex", "sessions"),
    markers: ['"session_meta"', '"turn_context"', '"token_count"'],
    createParser: () => new CodexLogParser(),
  },
];

/** 增量讀取本機紀錄：第一次讀近 31 天，之後只讀新增的部分。 */
export class ActivityService {
  error: string | null = null;
  private readonly events = new Map<string, TokenEvent>();
  private readonly progress = new Map<string, FileProgress>();
  private readonly projects = new ProjectResolver();
  private scannedAt: number | null = null;
  private pendingScan: Promise<void> | null = null;

  constructor(private readonly sources = DEFAULT_SOURCES) {}

  refresh(): Promise<void> {
    this.pendingScan ??= this.scan()
      .then(() => {
        this.error = null;
        this.scannedAt = Date.now();
      })
      .catch((error: unknown) => {
        console.error("[activity]", error);
        this.error = "讀取本機紀錄失敗";
      })
      .finally(() => {
        this.pendingScan = null;
      });
    return this.pendingScan;
  }

  getSummary(weekStarts: WeekStarts): ActivitySummary | null {
    if (this.scannedAt === null) return null;
    return summarizeActivity(
      [...this.events.values()],
      (directory) => this.projects.resolve(directory),
      weekStarts,
      this.scannedAt,
    );
  }

  private async scan(): Promise<void> {
    const cutoff = Date.now() - RETENTION_MS;
    for (const source of this.sources) {
      let paths: string[] = [];
      try {
        paths = await Array.fromAsync(new Bun.Glob("**/*.jsonl").scan({ cwd: source.directory, absolute: true }));
      } catch {
        continue; // 沒安裝該工具時，資料夾不存在是正常情況。
      }
      for (const path of paths) await this.readNewLines(path, source, cutoff);
    }
    for (const [key, event] of this.events) if (event.at < cutoff) this.events.delete(key);
  }

  private async readNewLines(path: string, source: LogSource, cutoff: number): Promise<void> {
    const info = await stat(path).catch(() => null);
    if (!info || info.mtimeMs < cutoff) return;
    let state = this.progress.get(path);
    if (!state || info.size < state.offset) {
      state = { offset: 0, parser: source.createParser() };
      this.progress.set(path, state);
    }
    let chunkBytes = CHUNK_BYTES;
    while (state.offset < info.size) {
      const end = Math.min(info.size, state.offset + chunkBytes);
      const chunk = Buffer.from(await Bun.file(path).slice(state.offset, end).arrayBuffer());
      const lastNewline = chunk.lastIndexOf(NEWLINE);
      if (lastNewline < 0) {
        if (end === info.size) return; // 最後一行還在寫入，下次再讀。
        chunkBytes *= 2;
        continue;
      }
      for (let start = 0; start <= lastNewline; ) {
        const lineEnd = chunk.indexOf(NEWLINE, start);
        const line = chunk.subarray(start, lineEnd);
        start = lineEnd + 1;
        if (!source.markers.some((marker) => line.includes(marker))) continue;
        const event = state.parser.parseLine(line.toString("utf8"));
        if (event && event.at >= cutoff) this.events.set(event.key, event);
      }
      state.offset += lastNewline + 1;
    }
  }
}
