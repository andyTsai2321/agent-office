# 審查報告模板（Bert）

每次審查用這份格式，存到 task contract 指定的 artifact 路徑。只寫查到的事實；沒跑的就寫沒跑。

---

## 審查資訊

| 欄位 | 值 |
|------|-----|
| run_id / task_id | 20261025-0000-example / T2 |
| 審查類型 | plan review / code review + 驗收 |
| 審查對象 | repo 路徑、分支或 diff 範圍；計畫檔路徑 |
| 依據 | task contract 的 spec 與 acceptance criteria 路徑 |
| 審查時間 | ISO-8601 |

---

## 結論

**verdict: pass / revise**

一兩句話：為什麼。revise 時列出 Tom 必須改的項目編號（例如「需處理 F1、F2」）。

> 這是給 Atlas 的證據，最終 pass/revise 由 Atlas 決定。

---

## Findings（依嚴重度排序：blocker → major → minor）

### F1 [blocker] 一句話說明問題

- **位置：** `src/foo.js:42`
- **失敗情境：** 具體輸入／狀態 → 錯誤結果或當掉（例如：傳入空陣列 → `items[0].id` 拋 TypeError，頁面白屏）
- **依據：** 違反哪條 acceptance criterion／spec，或怎麼驗證到的（讀碼、測試、實測）
- **建議方向：** 怎麼修（只描述，不動手）

### F2 [major] …

### F3 [minor] …

沒有 finding 就寫「無」。

---

## 測試證據

| 指令 | 結果 |
|------|------|
| `npm test` | 32 passed, 0 failed |
| `bash scripts/x.test.sh` | ok |

失敗的測試貼最後幾行輸出。

---

## 實測證據（有 UI 或可執行程式時）

| 步驟（對應 acceptance criterion） | 結果 | 截圖 |
|------|------|------|
| 打開 http://localhost:3000/ ，搜尋「雞肉」 | 顯示 3 筆結果 | `artifacts/review-search.png` |

---

## 資安檢查

- 檢查範圍：輸入驗證、機密外洩、權限、shell／SQL 注入、不安全的資料流
- 結果：無問題 / 見 F#

---

## 沒審到的部分與假設

- 例：沒有正式環境的 API key，付款流程只讀碼未實測

## 套用教訓（有符合的條目時）

`套用教訓（讀到 R…／C…）：C…（怎麼做到的）`。沒有就刪掉這一節。
