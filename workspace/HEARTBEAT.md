# HEARTBEAT：Atlas 的定期檢查

## 排程

| 項目 | 規則 |
|---|---|
| 建立方式 | 用 `CronCreate` 建 |
| 執行條件 | Desktop 開著才會跑 |
| 時間 | 每天 `09:05`、`21:05` 各一次 |
| 時區 | 建立時用老闆 `USER.md` 的時區 |
| 過期 | 排程 7 天過期 |

### 每次開工

1. 用 `CronList` 檢查排程還在不在。
2. 沒有就用 `CronCreate` 重建。

## 回報原則

- 沒事就安靜，不發訊息。
- 有事就一則訊息講完，不分多則。

## 每次健檢的項目

### 1. 記憶檔

- 確認今天的 `workspace/memory/YYYY-MM-DD.md` 存在。
- 確認每個部門的 `agents/<id>/memory/` 裡有今天的檔。
- 沒有就建。

### 2. 卡住的任務

1. 看 `runtime/runs/*/dispatch-ledger.json`。
2. 找出停在 `sent` 超過 4 小時的任務。
3. 用 `ListAgents` 看那個部門的 session 在不在。
4. session 不在，或已被封存 → 告訴老闆。

### 3. 部門都在

- 對照 `team.json` 每個人。
- 用 `ListAgents` 找每個人的 session：`<名字>｜<部門>`。
- 每個都要找得到。

### 4. 備份（只在早上那次）

```bash
mkdir -p runtime/backups && tar czf runtime/backups/office-$(date +%Y%m%d).tgz --exclude=runtime/backups workspace agents team.json runtime
```

### 5. 每週學習報告（週一早上那次；上次超過 7 天也發）

1. 讀 `workspace/` 裡 `self-improving/heartbeat-state.md` 的 `last_weekly_report_at`。
2. 今天是週一而且是早上那次，或 `last_weekly_report_at` 是 `never`、或已經 7 天以上 → 回到專案根目錄跑：

   ```bash
   REPORT_TZ=<老闆 USER.md 的時區> node skills/self-improving/report.mjs --since <last_weekly_report_at，never 就省略>
   ```

3. 把輸出**原文**在 Atlas 的 session 回給老闆（這一則就算「有事」，不受「沒事就安靜」限制）。數字都來自腳本，不要自己數。
4. 回完才把 `last_weekly_report_at` 改成今天（YYYY-MM-DD）。
