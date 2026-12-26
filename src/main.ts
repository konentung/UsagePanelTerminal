/** 程式進入點：管理終端機狀態、按鍵與定時更新。 */
import { SnapshotService } from "./services/SnapshotService.ts";
import { renderFrame, TABS, type ViewState } from "./tui/screen.ts";

const REFRESH_INTERVAL_MS = 60_000;
/** 倒數時間與「幾分鐘前」需要定時重畫。 */
const REDRAW_INTERVAL_MS = 10_000;
/** 替代畫面、隱藏游標，並讓滾輪送出上下鍵。 */
const ENTER_SCREEN = "\x1b[?1049h\x1b[?25l\x1b[?1007h";
const LEAVE_SCREEN = "\x1b[?1007l\x1b[?25h\x1b[?1049l";
const KEY_PATTERN = /\x1b[[O][0-9;]*[A-Za-z~]|[\s\S]/g;

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("請直接在終端機執行");
  process.exit(1);
}

const state: ViewState = { tab: 0, scroll: 0, service: "claude", snapshot: null, isRefreshing: false };
let maxScroll = 0;
let lastOutput = "";

function draw(): void {
  const { columns, rows } = process.stdout;
  const frame = renderFrame(state, Date.now(), columns, rows);
  maxScroll = frame.maxScroll;
  state.scroll = Math.min(state.scroll, maxScroll);
  const output = `\x1b[H${frame.lines.map((line) => `${line}\x1b[K`).join("\r\n")}\x1b[J`;
  if (output === lastOutput) return;
  lastOutput = output;
  process.stdout.write(output);
}

function quit(code = 0): never {
  process.stdin.setRawMode(false);
  process.stdout.write(LEAVE_SCREEN);
  process.exit(code);
}

const adminKey = process.env.ANTHROPIC_ADMIN_KEY?.trim() || null;
// 金鑰只交給 ConsoleService，避免 claude、codex 子程序繼承。
delete process.env.ANTHROPIC_ADMIN_KEY;
// 服務的錯誤會顯示在畫面上，直接印出來會弄亂版面。
console.error = () => {};

const snapshotService = new SnapshotService(adminKey, (snapshot) => {
  state.snapshot = snapshot;
  draw();
});

async function refresh(): Promise<void> {
  if (state.isRefreshing) return;
  state.isRefreshing = true;
  draw();
  try {
    await snapshotService.refresh();
  } finally {
    state.isRefreshing = false;
    draw();
  }
}

function selectTab(tab: number): void {
  state.tab = (tab + TABS.length) % TABS.length;
  state.scroll = 0;
}

function scrollBy(amount: number): void {
  state.scroll = Math.min(maxScroll, Math.max(0, state.scroll + amount));
}

function handleKey(key: string): void {
  const page = Math.max(1, process.stdout.rows - 5);
  if (key === "q" || key === "\x03") quit();
  else if (key >= "1" && key <= String(TABS.length)) selectTab(Number(key) - 1);
  else if (key === "\t" || key === "\x1b[C" || key === "\x1bOC") selectTab(state.tab + 1);
  else if (key === "\x1b[Z" || key === "\x1b[D" || key === "\x1bOD") selectTab(state.tab - 1);
  else if (key === "j" || key === "\x1b[B" || key === "\x1bOB") scrollBy(1);
  else if (key === "k" || key === "\x1b[A" || key === "\x1bOA") scrollBy(-1);
  else if (key === " " || key === "\x1b[6~") scrollBy(page);
  else if (key === "b" || key === "\x1b[5~") scrollBy(-page);
  else if (key === "c") state.service = state.service === "claude" ? "codex" : "claude";
  else if (key === "r") void refresh();
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => quit());
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (error: unknown) => {
    process.stdout.write(LEAVE_SCREEN);
    console.log(error);
    quit(1);
  });
}

process.stdout.write(ENTER_SCREEN);
process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  for (const [key] of String(chunk).matchAll(KEY_PATTERN)) handleKey(key);
  draw();
});
process.stdout.on("resize", () => {
  lastOutput = "";
  draw();
});

void refresh();
setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
setInterval(draw, REDRAW_INTERVAL_MS);
