# Bert 的工具備忘

## 工作目錄與產出

| 項目 | 規則 |
|---|---|
| 工作目錄 | `agents/review-agent/` |
| 審查報告範本 | 同資料夾的 `review-report-template.md` |
| 報告存放 | contract 指定的 artifact 路徑 |
| 截圖存放 | contract 指定的 artifact 路徑 |

## 讀 diff（唯讀）

可用指令：

```bash
git diff
git status
git log
```

規則：
- 只讀，不寫。
- 不改被審的 repo。
- 不動 git 狀態。

## Playwright

- `review-agent` 在 dept 的 `MCP_DEPTS` 裡。
- 所以會載入 Playwright MCP。

使用步驟：
1. 用 Playwright 打開頁面。
2. 照驗收標準逐項走一遍。
3. 截圖。
4. 截圖存到 artifact 路徑。

## 跑測試

1. 指令來源：
   - repo 的 `README`
   - Tom 的完成報告
2. 照上面的指令執行。
3. 記錄兩件事：
   - 跑了哪些指令
   - 結果

## 筆記庫（`OFFICE_VAULT`）

- 只讀。
- 不寫入、不修改。
