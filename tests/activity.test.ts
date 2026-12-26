import { expect, test } from "bun:test";
import { appendFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ActivityService } from "../src/services/ActivityService.ts";
import { summarizeActivity } from "../src/services/activitySummary.ts";
import { ClaudeLogParser, CodexLogParser, type TokenEvent } from "../src/services/tokenLogs.ts";

const DAY_MS = 86_400_000;

function claudeLine(id: string, output: number, at = Date.now()): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: new Date(at).toISOString(),
    cwd: "/tmp/x",
    sessionId: "s1",
    message: {
      id,
      model: "claude-opus-5-6",
      usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 100, output_tokens: output },
    },
  });
}

test("Codex 紀錄：沿用前面的專案與模型，並從輸入扣除快取", () => {
  const parser = new CodexLogParser();
  const at = new Date().toISOString();
  parser.parseLine(JSON.stringify({ type: "session_meta", payload: { id: "c1", cwd: "/a" } }));
  parser.parseLine(JSON.stringify({ type: "turn_context", payload: { cwd: "/b", model: "gpt-x" } }));
  const event = parser.parseLine(
    JSON.stringify({
      type: "event_msg",
      timestamp: at,
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { total_tokens: 500 },
          last_token_usage: { input_tokens: 90, cached_input_tokens: 60, output_tokens: 10 },
        },
      },
    }),
  );
  expect(event).toMatchObject({ key: "codex:c1:500", directory: "/b", model: "gpt-x", freshInput: 30, output: 10, cacheRead: 60 });
});

test("增量讀取：不重複計算，未寫完的行留到下次", async () => {
  const directory = await mkdtemp(join(tmpdir(), "usage-panel-"));
  try {
    const path = join(directory, "a.jsonl");
    const pending = claudeLine("m2", 5);
    await writeFile(path, `${claudeLine("m1", 1)}\n${claudeLine("m1", 7)}\n${pending.slice(0, 50)}`);
    const service = new ActivityService([{ directory, markers: ['"usage"'], createParser: () => new ClaudeLogParser() }]);
    const weekStarts = { claude: Date.now() - DAY_MS, codex: Date.now() - DAY_MS };
    const getOutput = () => service.getSummary(weekStarts)?.daily.reduce((sum, day) => sum + day.claudeOutput, 0);
    await service.refresh();
    expect(getOutput()).toBe(7);
    await appendFile(path, `${pending.slice(50)}\n`);
    await service.refresh();
    await service.refresh();
    expect(getOutput()).toBe(12);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("彙整：本週占比加總為 1，其餘專案併入「其他」", () => {
  const now = Date.now();
  const events = ["a", "b", "c", "d", "e", "f"].map(
    (name, index): TokenEvent => ({
      key: name,
      service: "claude",
      at: now - 1000,
      directory: name,
      sessionId: name,
      model: "m",
      freshInput: 100 - index,
      output: 0,
      cacheRead: 0,
    }),
  );
  events.push({ ...events[0]!, key: "old", at: now - 10 * DAY_MS });
  events.push({ ...events[0]!, key: "before-reset", at: now - DAY_MS - 1000, freshInput: 9999 });
  const summary = summarizeActivity(events, (name) => name, { claude: now - DAY_MS, codex: now - DAY_MS }, now);
  expect(summary.projects.map(({ name }) => name)).toEqual(["a", "b", "c", "d", "其他"]);
  expect(summary.projects.reduce((sum, project) => sum + project.claudeShare, 0)).toBeCloseTo(1);
  expect(summary.projects.at(-1)?.sessions).toBe(2);
  expect(summary.weekCurve.at(-1)?.share).toBeCloseTo(1);
  expect(summary.daily).toHaveLength(30);
  expect(summary.daily.reduce((sum, day) => sum + day.requests.claude, 0)).toBe(8);
  // 重設前的用量不列入，每日加總要等於本週已用。
  expect(summary.projectDays.flatMap((day) => day.claudeShares).reduce((sum, share) => sum + share, 0)).toBeCloseTo(1);
});
