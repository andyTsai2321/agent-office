# Corrections Log — Template

> 這個檔在第一次使用時建在 `<工作區>/self-improving/corrections.md`。
> 最多 50 條；超過就照 `scaling.md` 把舊的搬到 `archive/`（號碼不重用）。

## 檔頭（setup.md §2 建檔時用）

```markdown
# Corrections Log

<!-- 格式見 .claude/skills/self-improving/corrections.md。
只能在條目最後面加行，或改那一條的「狀態」行；其他已經寫好的行一個字都不能動。 -->
```

## 一條紀錄的格式

```markdown
### C3 · 2026-11-04 · 回報某個版本／資料「找不到、沒有」時
- 原話：「明明有 3.0 版，GitHub Releases 就有」
- 錯在：套件頁面沒更新就寫成沒有
- 下次：至少再查 2 個來源（GitHub Releases、官方 changelog）才寫「找不到」
- 狀態：active
- 再犯 2026-11-06：「又說沒有，你又沒查其他來源」
- 升級 2026-11-06 → memory.md Rules R2
- 套用 2026-11-05 20261105-1200-x/T2：查了 GitHub Releases、changelog，兩邊都沒有
- 淘汰 2026-12-01：老闆說不用了 → archive/
```

- **前 5 行在新增時一起寫**：標題（id、日期、情境）、原話（老闆的原文，不改寫）、錯在、下次、狀態。
- **狀態**：`active`（第 1 次，之後的任務都要對照）｜`rule`（已升級）｜`retired`（老闆說不用了）。
- **事件行**只能加在最後面，一行一件事：
  - `- 再犯 <日期>：「<原話>」`：同類又被糾正。第 1 次再犯就升級（`learning.md`）。
  - `- 升級 <日期> → memory.md Rules R<n>`
  - `- 套用 <日期> <run>/<task>：<怎麼做到>`：交件寫了「套用教訓」時加。
  - `- 淘汰 <日期>：<原因> → archive/`
- **id**：`C<n>`，每個 agent 自己流水編號。新的 id = `si-seen.sh` 印出的 C 號 +1（`corrections.md` 和 `archive/` 一起算），**號碼不重用**，搬走的號碼也不再用。
- **計數**：被糾正的次數 = 1 + `再犯` 行數；套用次數 = `套用` 行數。不另外維護計數器。
- 每週報告（`report.mjs`）就是讀這些行的日期算數字，格式寫錯的條目會列在報告最後一行。
