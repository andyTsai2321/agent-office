---
name: agent-dispatch
description: Atlas 派工給部門時用：建 run、寫 task contract、用帳本記錄每件任務的狀態、驗收；派工、追進度、處理部門沒交卷時使用
---

# agent-dispatch

## 什麼時候用

- 任何要交給部門做的工作。
- 小事 Atlas 自己做，不用開 run。

## Run 的結構

- 一個 run = 一個老闆的目標。
- 資料夾：`runtime/runs/<run_id>/`
- `run_id` 格式：`YYYYMMDD-HHMM-<短名>`

| 內容 | 用途 |
|---|---|
| `dispatch-ledger.json` | 帳本，記錄每件任務的狀態 |
| `task-*.md` | task contract |
| `artifacts/` | 產出 |

## 派工步驟

1. 建 run：
   ```bash
   python3 plugin/skills/agent-dispatch/scripts/ledger.py init runtime/runs/<run_id> --objective "…"
   ```
2. 照 `references/task-contract-template.md` 寫 `task-<id>.md`。
3. 登記為已派出：
   ```bash
   ledger.py update <run_dir> <id> sent --title … --contract task-<id>.md --worker <部門id> --artifact <預期產出路徑>
   ```
4. 背景執行派工：
   ```bash
   ./dept send <部門id> <run_dir>/task-<id>.md
   ```
   - 交卷第一行是 `session_key`。
   - 用 `ledger.py update … --session-key` 記下。
5. 驗收後更新狀態，`--reason` 寫一句理由：
   - `accepted`
   - `accepted_with_notes`
   - `revision_required`
   - `blocked` 等
6. 修訂：
   - 寫 `task-<id>-rev1.md`。
   - `ledger.py update … sent --contract task-<id>-rev1.md`（`contracts` 會累加）。
   - 如果是另開一件來修，加 `--revision-of <原 id>`。
7. run 結束：
   ```bash
   ledger.py update <run_dir> --run accepted
   ```
   也可以是 `cancelled` 等。

## 防重複

- 派之前先看 ledger。
- 同一件任務還在 `sent`，就不要再派。
- 部門回 `BUSY`（exit 3）→ 等。不要換部門硬派。

## 部門沒交卷（exit 1）

1. 看 `runtime/depts/<id>/` 最新的結果檔與錯誤。
2. 決定下一步：
   - 重派
   - 改 contract
   - 標 `transport_failed`

## 驗收

- 只認證據：
  - 檔案存在
  - 測試輸出
  - 截圖
- 判定：

| 情況 | 狀態 |
|---|---|
| 說完成但沒證據 | `no_evidence` |
| 產出缺或不對 | `artifact_failed` |

## 帳本格式

dashboard 的績效分頁會讀這個檔。**欄位名稱不要改。**

頂層欄位：

| 欄位 |
|---|
| `run_id` |
| `objective` |
| `created_by` |
| `created_at` |
| `final_state` |
| `tasks` |

每個 task：

| 欄位 | 內容 |
|---|---|
| `task_id` | |
| `title` | |
| `contract` | |
| `contracts` | |
| `worker` | `{planned, executed, session_key}` |
| `state` | |
| `state_reason` | |
| `state_history` | `[{from, to, ts, reason}]` |
| `revision_of` | |
| `expected_artifacts` | `[{path}]` |

規則：

- 時間由 `ledger.py` 自動寫。
- 不要手改 JSON。真的要改，先備份。

## 狀態

狀態的意思和怎麼轉換：見 `references/state-machine.md`。
