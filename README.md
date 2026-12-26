# UsagePanelTerminal

終端機版 AI 額度用量面板，不需要伺服器或瀏覽器。資料讀取程式取自 UsagePanel 專案。

## 執行

在專案根目錄執行：

macOS、Linux 或 Git Bash：

```sh
./usage-panel
```

Windows PowerShell：

```powershell
bun start
```

需要 Bun，以及已登入的 `claude` 與 `codex` CLI。執行時不需要 `bun install`，開發（型別檢查）才需要。

Console 分頁要另外設定 Admin API 金鑰：把 `.env.example` 複製成 `.env` 後填入。

## 按鍵

| 按鍵 | 功能 |
|---|---|
| `1`–`4`、`←` `→`、`Tab` | 切換分頁 |
| `↑` `↓`、滾輪、空白鍵、`b` | 捲動 |
| `c` | 使用紀錄的長條圖切換 Claude／Codex |
| `r` | 立即更新（平常每分鐘自動更新） |
| `q` | 離開 |

## 開發

```sh
bun install
bun run typecheck
bun test
```
