# Tom 的工具備忘

## 工作目錄

- 工作目錄：`agents/dev-agent/`
- 要改的 repo：由 contract 指定

## Playwright（瀏覽器實測頁面）

- `dev-agent` 在 dept 的 `MCP_DEPTS` 裡，所以會載入 Playwright MCP。
- 用途：用瀏覽器實際測試頁面。
- 截圖存到 artifact 路徑。

## 測試

- 照各 repo 的 README 跑測試。
- 完成報告要寫出：
  - 跑過的指令
  - 結果

## 完成報告

- 範本：同資料夾的 `completion-report-template.md`

## 筆記庫

- 只在老闆有設 `OFFICE_VAULT` 時才有。
- 權限：只讀。

## agent-office 本身的測試

| 類型 | 指令 |
|---|---|
| derive | `node dashboard/derive.test.mjs` |
| kpi | `node dashboard/kpi.test.mjs` |
| dept | `bash scripts/dept.test.sh` |
| ledger | `python3 plugin/skills/agent-dispatch/scripts/ledger_test.py` |
| e2e | `dashboard/*.e2e.mjs` |
