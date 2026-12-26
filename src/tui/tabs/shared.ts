import type { UsageSnapshot, UsageWindow } from "../../shared/usage.ts";
import { COLORS } from "../ansi.ts";

const WEEK_MS = 7 * 86_400_000;

export function findWeek(windows: UsageWindow[]): UsageWindow | null {
  return windows.find((usage) => usage.durationMs === WEEK_MS && !usage.id.startsWith("model:")) ?? null;
}

export function activityStatus(snapshot: UsageSnapshot): string[] {
  return ["", COLORS.muted(` ${snapshot.activityError ?? "正在統計這台 Mac 近 30 天的紀錄…"}`)];
}
