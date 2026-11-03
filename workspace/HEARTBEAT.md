# HEARTBEAT

> 通用範例。可依自己的需求修改。

## 什麼時候跑

- 排程觸發
- 老闆說「巡一下」

## 原則

- 沒事就安靜，不要打擾老闆。
- 有異常才通知老闆。
- 通知時一則訊息講完。

## 檢查項目

| 頻率 | 項目 |
|------|------|
| 每天 | 確認當日 memory 檔存在 |
| 每次 | 檢查 dispatch ledger 有沒有卡住的任務 |
| 每週 | 備份一次 |

### 1. 每天：memory 檔

1. 確認今天的 `workspace/memory/YYYY-MM-DD.md` 存在。
2. 沒有就建。
3. 各部門的 `agents/<id>/memory/` 同樣檢查，沒有就建。

### 2. 每次：卡住的任務

1. 看 `runtime/runs/*/dispatch-ledger.json`。
2. 找出停在 `sent` 超過 N 小時的任務（例如 4 小時）。
3. 用 `./dept status` 看該部門是不是還在忙。
4. 判斷：
   - 還在忙 → 不動作。
   - 不在忙又沒交卷 → 提醒老闆，或重派。

### 3. 每週：備份

先建目錄：

```sh
mkdir -p runtime/backups
```

再備份：

```sh
tar czf runtime/backups/office-$(date +%Y%m%d).tgz --exclude=runtime/backups workspace agents runtime
```

## 通知老闆

- 只在有異常時通知。
- 所有異常整理成一則訊息，一次講完。
