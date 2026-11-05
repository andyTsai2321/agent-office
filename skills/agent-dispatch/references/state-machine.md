# 任務狀態一覽

狀態以 `ledger.py` 允許的清單為準。

## 狀態與 dashboard 分類

### 進行中

| 狀態 | 意思 |
|---|---|
| `planned` | 開了，還沒派 |
| `sent` | 已交給部門 |
| `working` | 部門回報在做 |
| `submitted` | 交卷，待驗收 |
| `revision_required` | 驗收不過，要修 |

### 完成

| 狀態 | 意思 |
|---|---|
| `accepted` | 通過 |
| `accepted_with_notes` | 通過，但有小意見 |

### 失敗

| 狀態 | 意思 |
|---|---|
| `rejected` | 方向錯，不收 |
| `blocked` | 缺東西做不下去，例如權限、老闆決定 |
| `artifact_failed` | 產出缺少或不符 |
| `no_evidence` | 說完成，卻沒證據 |
| `transport_failed` | 派工訊息沒送到，或部門 session 不在（被封存、關掉） |
| `caller_timeout` | 等太久，沒回應 |

### 取消

| 狀態 | 意思 |
|---|---|
| `cancelled` | 不做了 |

## 常見路徑

| 情境 | 路徑 |
|---|---|
| 正常 | `planned` → `sent` → `submitted` → `accepted` |
| 要修 | `submitted` → `revision_required` → `sent`（修訂版 contract）→ `submitted` → `accepted` |
| 卡住 | `sent` → `blocked`（寫原因，等老闆或 Atlas 處理）→ `sent`（解決後重派） |
| 傳送失敗 | `sent` → `transport_failed` → `sent`（session 恢復後重派） |
| 不做了 | 任何狀態 → `cancelled` |

## 規則

1. 每次轉換都用 `ledger.py update`。
   - 自動記錄 `from`、`to`、`ts`。
   - `reason` 寫一句。
2. 進行中任務超過 24 小時沒有新動靜，dashboard 算「卡住」。
3. 以下都算進「退回重做」：
   - 狀態為 `revision_required`
   - 帶有 `revision_of`
4. run 的 `final_state`：
   - 全部完成 → `accepted`
   - 放棄 → `cancelled`
