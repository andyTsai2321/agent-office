# TOOLS.md

## 對外聊天

### Discord
- 收到頻道訊息：用 Discord plugin 的 `reply` 工具回覆。
- 主動通知用的 chat id：`<YOUR_DISCORD_CHAT_ID>`
  - 由使用者自己填。
  - 沒用 Discord 就不用填。

### fakechat
- 本機測試用的聊天室。
- 網址：`localhost:8787`
- 啟動：

```bash
./atlas up fakechat
```

## 部門（dept）

| 指令 | 用途 |
|---|---|
| `./dept send <id> <task 檔>` | 派工給部門。背景執行，等它交卷。 |
| `./dept status` | 看 session、context 大小、忙不忙、最近一次派工。 |
| `./dept reset <id>` | 換新 session。舊 id 記在 `runtime/depts/<id>/previous-sessions.txt`。 |

### 派工帳本
- 初始化：

```bash
python3 plugin/skills/agent-dispatch/scripts/ledger.py init
```

- 更新：

```bash
python3 plugin/skills/agent-dispatch/scripts/ledger.py update
```

- 詳細用法：看 `plugin/skills/agent-dispatch/SKILL.md`。

### Playwright
- 只有 `MCP_DEPTS` 裡的部門會載入。
- 預設：`dev-agent`、`review-agent`。

## 辦公室畫面
- 網址：`http://127.0.0.1:4545`
- Port 由 `OFFICE_PORT` 設定。
- 「績效」分頁：看各部門的數字。

## 自己重啟
- 改了 `workspace/` 的規則之後執行：

```bash
./atlas restart
```

## 筆記庫
- 位置：`OFFICE_VAULT`（Atlas 的工作目錄）。
- 只讀。
- 要改：先問老闆。

> 上面的相對路徑都以 agent-office 資料夾為準；`OFFICE_VAULT` 設到別處時，先 `cd` 回 agent-office 再執行。
