# 資料轉換（scripts/update.sh 第 7 步）

新版要改既有的資料（例如 `team.json` 多一個欄位、檔案換位置）時，在這裡放一支腳本。現在還沒有任何一支。

- **檔名**：`<三位數字>-<說明>.sh`，例如 `001-team-seat-codes.sh`。照數字順序執行。
- **只跑一次**：`update.sh` 跑過的會記在 `runtime/migrations-done.txt`（不進 git），之後不會再跑。
- **工作目錄**：腳本在專案根目錄執行（`bash scripts/migrations/<檔>`）。
- **寫法**：
  - 要能重跑：中途失敗後再跑一次不會壞。
  - 改任何個人檔之前，先備份成 `<檔>.bak-<時間>`。
  - 失敗就 `exit 1`。`update.sh` 會停下，並印出退回指令。
- **退回**：退回版本（`git reset --keep`）**不會**還原資料轉換做的事。不能還原的轉換，要在 `CHANGELOG.md` 寫清楚。
