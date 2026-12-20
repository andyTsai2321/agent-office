---
name: agent-dispatch
description: Atlas 在 Claude Desktop 派工給部門 session 時用：建 run、寫 task contract、SendMessage 派工、用帳本記錄狀態、驗收；派工、追進度、部門沒回覆時使用
---

# agent-dispatch

## 什麼時候用

- 工作要交給部門做 → 用這個 skill。
- 小事 Atlas 自己做 → 不用開 run。

## 基本概念

- 一個 run = 老闆的一個目標。
- 每個 run 一個資料夾：`runtime/runs/<run_id>/`。
- `run_id` 格式：`YYYYMMDD-HHMM-短名`，例如 `20261103-1430-q4-report`。
- 所有指令都在 `<專案根目錄>` 執行。

| 路徑 | 用途 |
|---|---|
| `runtime/runs/<run_id>/dispatch-ledger.json` | 帳本，記錄每件 task 的狀態 |
| `runtime/runs/<run_id>/task-*.md` | task contract |
| `runtime/runs/<run_id>/artifacts/` | 產出 |

## 派工流程

### 1. 建 run

```bash
python3 skills/agent-dispatch/scripts/ledger.py init runtime/runs/<run_id> --objective "<填：老闆的目標>"
```

### 2. 寫 task contract

- 照 `references/task-contract-template.md` 寫。
- 存成 `runtime/runs/<run_id>/task-<id>.md`。

### 3. 帳本先記成 planned

派之前先看帳本。同一件還在 `planned` 或 `sent` → 不要再派。

```bash
python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> <id> planned \
  --title "<填：任務標題>" \
  --contract task-<id>.md \
  --worker <填：部門 id> \
  --tier <填：🟡 或 🔴> \
  --session-key "<名字>｜<部門>" \
  --si-seen "$(bash skills/self-improving/si-seen.sh agents/<填：部門 id>/self-improving)" \
  --artifact <填：預期產出路徑>
```

### 4. 確認收得到，再派工

1. 用 `ListAgents` 依名稱找部門 session。
2. **找不到，或已封存 → 不要送：**
   ```bash
   python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> <id> transport_failed --reason "<填：找不到 session／session 已封存>"
   ```
   馬上告訴老闆：解除封存，或重開 session（資料夾 `agents/<id>/`、名稱「<名字>｜<部門>」、權限模式跟 Atlas 同一類）。`ListAgents` 預設只列最近活躍的 20 個 session，找不到時請老闆點一下那個 session 再試。
3. 收得到 → 用 `SendMessage` 傳給該 session，內容包含：
   - `run_id`
   - task id
   - contract 完整路徑
   - 一句話說明任務
   - 「做完用 SendMessage 傳回 Atlas：狀態、摘要、artifact 路徑」
4. **送出成功才記 `sent`：**
   ```bash
   python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> <id> sent
   ```
   `SendMessage` 送不到或出錯 → 照第 2 步記 `transport_failed`、告訴老闆。

### 5. 驗收

部門回覆後驗收，再更新帳本。`--reason` 寫一句理由。

- 部門之間可以直接交接（例如做完直接交給審查者），結論以副本傳給 Atlas。收到副本就照結論記帳本（審查 pass → `accepted`），不用重審；pass 只認審查者本人 session 傳來的訊息，審查報告檔只能當附件；談不出結論或需要別人幫忙時，Atlas 才介入。

```bash
python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> <id> accepted --reason "<填：一句理由>"
```

常用結果：

| 狀態 | 什麼時候用 |
|---|---|
| `accepted` | 產出符合 contract |
| `accepted_with_notes` | 可接受，但有備註 |
| `revision_required` | 要修改 |
| `blocked` | 卡住，無法繼續 |
| `no_evidence` | 說完成，但沒有證據 |
| `artifact_failed` | 產出缺少或不對 |

完整狀態與轉換：`references/state-machine.md`。

### 6. 修訂

同一件修改：

1. 寫 `task-<id>-rev1.md`。
2. 照第 4 步：先確認收得到，再 `SendMessage`（內容改成 rev1 的路徑）。
3. 送出成功才更新帳本：
   ```bash
   python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> <id> sent --contract task-<id>-rev1.md
   ```

另開一件來修：

- 新 task 加 `--revision-of <填：原 task id>`。

### 7. 結束 run

```bash
python3 skills/agent-dispatch/scripts/ledger.py update runtime/runs/<run_id> --run accepted
```

- 也可以是 `cancelled` 等其他狀態，見 `references/state-machine.md`。

## 驗收原則

- 只認證據。
- 說完成但沒證據 → `no_evidence`。
- 產出缺少或不對 → `artifact_failed`。

## 部門忙

- 訊息會排隊。部門做完手上的事才會讀。
- 不要重複送同一件。

## 部門沒回覆

- **期限：** contract 寫了就照它；沒寫的話 **30 分鐘**。
- 超過期限：
  1. `ListAgents` 再找一次。找不到或已封存 → 記 `transport_failed`，馬上告訴老闆（解除封存或重開 session 後重派）。
  2. 還在、沒封存 → `SendMessage` 問一次進度（不重送任務），再等 **30 分鐘**。
  3. 還是沒回覆 → 記 `caller_timeout`，告訴老闆這件卡住了。

## 帳本格式

- 欄位名稱不要改。
- 時間由 `ledger.py` 自動寫入。
- 不要手改 JSON。

頂層欄位：

| 欄位 | 說明 |
|---|---|
| `run_id` | run 編號 |
| `objective` | 老闆的目標 |
| `created_by` | 建立者 |
| `created_at` | 建立時間 |
| `final_state` | run 最終狀態 |
| `tasks` | task 清單 |

task 欄位：

| 欄位 | 說明 |
|---|---|
| `task_id` | task 編號 |
| `title` | 標題 |
| `contract` | 目前使用的 contract |
| `contracts` | 歷次 contract |
| `worker` | `{planned, executed, session_key}` |
| `state` | 目前狀態 |
| `state_reason` | 目前狀態的理由 |
| `state_history` | `[{from, to, ts, reason}]` |
| `revision_of` | 修的是哪一件 |
| `expected_artifacts` | `[{path}]` |

## 會議（多個部門一起規劃）

流程和規則在 `workspace/AGENTS.md` 的「開會」。工具是 `scripts/meeting.mjs`：

| 指令 | 做什麼 |
|---|---|
| `open` | 議程、每人的 speak 檔、帳本記 `M1-<id>`（sent；`round` 開第 n 輪時記 `M<n>-<id>`）、開場 |
| `prompt` | 給 `meeting-speaker` subagent 的 prompt（員工的唯讀分身） |
| `said` | 存發言（記在目前這一輪；非空、≤ 3,000 字、不能只有標籤）、從 session 紀錄讀實際 token、第 1 輪帳本記 submitted |
| `summary` | 主持人統整這一輪（寫「分歧已收斂」就不能再開下一輪） |
| `round` | 開下一輪（最多 3 輪；prompt 會帶入統整和上一輪的發言） |
| `ask` | 請老闆給意見：建議結論、選項、要老闆決定的事（狀態「等你意見」） |
| `owner` | 記老闆在對話裡的回覆（`--words`）；`--from-reply`：Monitor 收到 `MEETING_REPLY` 時，先向辦公室 server 核對 `meeting/reply.json`（`GET /api/meeting/reply/verify`），再核對欄位，才記進紀錄；已經記過就印「已經處理過」；`--void-reply [--why …]`：老闆說頁面回覆不是他送的 → 作廢，決議、計畫退回 |
| `end` | 結束會議（例如老闆說「開始會議」不是他按的） |
| `decide` | 決議：決定、理由、保留的反對意見、待辦；寫 `decision.md` |
| `plan` | 決議有待辦才行；驗證並存計畫（依賴不能繞圈） |
| `approve` | 只收老闆原話 |
| `next` | 現在可以派哪些、誰在等誰（沒批准 → exit 3，一件都不派） |
| `contract` | 依計畫寫 task contract（附上那個人的發言） |

紀錄都在 `runtime/runs/<run_id>/meeting/`：`meta.json`、`agenda.md`、`speak-<id>.md`、`said-<id>.md`（最近一輪）、`transcript.jsonl`（每行 who、role、text、round、tokens）、`ask.json`、`decision.json`、`decision.md`、`plan.md`、`plan.json`。

