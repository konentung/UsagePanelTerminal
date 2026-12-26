import type { UsageWindow } from "./usage.ts";

const MIN_ELAPSED_RATIO = 0.03;

export interface Pace {
  elapsedMs: number;
  /** 0–1 */
  elapsedRatio: number;
  startsAt: number;
  /** 照目前平均速度，重置時會用到的百分比；資料太少時為 null。 */
  projectedPercent: number | null;
  /** 重置前就會用完的時間；撐得到重置時為 null。 */
  exhaustsAt: number | null;
}

/** 目前有效的用量；重置時間一過就視為沒有資料。 */
export function getCurrentPercent(usage: UsageWindow, now: number): number | null {
  return usage.resetsAt !== null && usage.resetsAt <= now ? null : usage.usedPercent;
}

export function getPace(usage: UsageWindow, now: number): Pace | null {
  const percent = getCurrentPercent(usage, now);
  if (percent === null || usage.resetsAt === null || usage.durationMs === null) return null;
  const startsAt = usage.resetsAt - usage.durationMs;
  const elapsedMs = Math.min(usage.durationMs, Math.max(0, now - startsAt));
  const elapsedRatio = elapsedMs / usage.durationMs;
  const hasEnoughData = elapsedRatio >= MIN_ELAPSED_RATIO;
  const projectedPercent = hasEnoughData ? percent / elapsedRatio : null;
  const willExhaust = projectedPercent !== null && projectedPercent > 100 && percent < 100;
  return {
    elapsedMs,
    elapsedRatio,
    startsAt,
    projectedPercent,
    exhaustsAt: willExhaust ? startsAt + (elapsedMs * 100) / percent : null,
  };
}
