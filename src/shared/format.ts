const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
export const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** 例如「2 天 3 小時」「4 小時 12 分」。 */
export function formatDuration(milliseconds: number): string {
  const totalMinutes = Math.max(1, Math.ceil(milliseconds / MINUTE_MS));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days} 天 ${hours} 小時`;
  if (hours > 0) return `${hours} 小時 ${minutes} 分`;
  return `${minutes} 分鐘`;
}

export function formatAge(milliseconds: number): string {
  return milliseconds < MINUTE_MS ? "剛剛" : `${formatDuration(Math.floor(milliseconds / MINUTE_MS) * MINUTE_MS)}前`;
}

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** 24 小時內只寫時間，其餘加上星期。 */
export function formatMoment(timestamp: number, now: number): string {
  const isSameDay = new Date(timestamp).toDateString() === new Date(now).toDateString();
  if (isSameDay) return formatTime(timestamp);
  const date = new Date(timestamp);
  const isFar = timestamp - now > 6 * DAY_MS;
  const day = isFar ? `${date.getMonth() + 1}/${date.getDate()}` : `週${WEEKDAYS[date.getDay()]}`;
  return `${day} ${formatTime(timestamp)}`;
}

export function parseDateKey(dateKey: string): Date {
  const [year = 0, month = 1, day = 1] = dateKey.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function formatShortDate(dateKey: string): string {
  const date = parseDateKey(dateKey);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatTokens(tokens: number): string {
  const units: [number, string][] = [
    [1e8, " 億"],
    [1e4, " 萬"],
  ];
  for (const [size, unit] of units) {
    if (tokens < size) continue;
    const value = tokens / size;
    return `${value.toLocaleString("zh-TW", { maximumFractionDigits: value < 10 ? 1 : 0 })}${unit}`;
  }
  return Math.round(tokens).toLocaleString("zh-TW");
}

/** 不到 1 美分但不是零時顯示「<US$0.01」。 */
export function formatUsd(amount: number): string {
  if (amount > 0 && amount < 0.005) return "<US$0.01";
  return `US$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 小於 1% 但不是零時顯示「<1%」，避免看起來像沒有用。 */
export function formatPercent(percent: number | null): string {
  if (percent === null) return "—";
  if (percent > 0 && percent < 1) return "<1%";
  return `${Math.round(percent)}%`;
}

const MODEL_WORDS: Record<string, string> = { gpt: "GPT", claude: "" };

/** claude-opus-5-6 → Opus 5.6 */
export function formatModel(model: string): string {
  return model
    .replace(/-\d{8}$/, "")
    .replace(/(\d)-(?=\d)/g, "$1.")
    .split("-")
    .map((word) => MODEL_WORDS[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .filter(Boolean)
    .join(" ");
}

/** 取 1、2、2.5、5 倍數的座標上限，讓刻度好讀。 */
export function getNiceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 5, 10].find((candidate) => candidate * magnitude >= value) ?? 10;
  return step * magnitude;
}
