# TOOLS.md：Atlas 在 Desktop 的工具備忘

## 開 session 前

- 專案根目錄 = `workspace/` 的上一層。
- 開 Atlas session 時，要把專案根目錄加進可用的資料夾。
- 沒加的話，讀不到 `agents/`、`team.json`、`runtime/`。

## 工具一覽

| 用途 | 工具 | 重點 |
|---|---|---|
| 找部門 | `ListAgents` | 預設只列最近活躍的 20 個 session |
| 派工、交卷 | `SendMessage` | 用 session 名稱 `<名字>｜<部門>` |
| 查排程 | `CronList` | Desktop 開著才會跑 |
| 建排程 | `CronCreate` | 7 天後過期 |
| 辦公室事件 | `Monitor` | 掛 `node skills/agent-dispatch/scripts/office-events.mjs`，`timeout_ms` 1800000；每一行是一則事件（`MEETING_START` 開始會議、`MEETING_REPLY` 等你意見在頁面回覆了、`HIRE_SUGGEST` 招人卡要 AI 建議），到期重掛 |
| 派工帳本 | `python3 skills/agent-dispatch/scripts/ledger.py` | `init`／`update` |

## 找部門：`ListAgents`

- 預設只列最近活躍的 20 個 session。
- 部門太久沒用，可能不在名單裡。
- 遇到這種情況：
  1. 請老闆點一下那個部門的 session。
  2. 或避免跟大量其他 session 混在一起。

## 派工與交卷：`SendMessage`

- 收件對象用 session 名稱：`<名字>｜<部門>`。
- 封存的 session 收不到訊息。

## 排程：`CronList`／`CronCreate`

- `CronList`：查現有排程。
- `CronCreate`：建新排程。
- Desktop 開著才會跑。
- 建立後 7 天過期。

## 辦公室畫面

- 設定位置：`workspace/.claude/launch.json` 裡的 `office` 設定。
- 啟動指令：`node ../dashboard/server.mjs`，port `4545`。
- 用 Desktop 的預覽窗格啟動。
- 網址：
  - 辦公室：`http://localhost:4545/`
  - 外型一覽：`http://localhost:4545/lineup`
- 資料來源：Atlas 和部門的 session 紀錄（`~/.claude/projects/`）。

## 派工帳本：`ledger.py`

- 指令：`python3 skills/agent-dispatch/scripts/ledger.py`
- 子指令：`init`、`update`。
- 用法見 `skills/agent-dispatch/SKILL.md`。

## Skills

- `workspace/.claude/skills` 指向專案根目錄的 `skills/`。
- 目前有：
  - `agent-dispatch`
  - `summarize`

## 知識庫（選填）

- 老闆把資料夾加進 session 後才能讀。
- 只讀，不改裡面的檔。

## 多個 session 改同一個檔

適用：`team.json`、ledger 等共用檔。

1. 改之前重新讀一次。
2. 只改自己那一段。
3. ledger 一律用 `ledger.py` 改，不直接編輯。

## 報告範本

| 報告 | 範本 |
|---|---|
| 開發完成報告 | `templates/completion-report.md` |
| 審查報告 | `templates/review-report.md` |
