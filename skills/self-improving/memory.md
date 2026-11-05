# HOT Memory — Template

> 這個檔在第一次使用時建在 `<工作區>/self-improving/memory.md`。
> ≤100 行。每接一件任務都要讀 `## Rules`。

## 範例

```markdown
# Memory (HOT Tier)

## Confirmed Preferences
<!-- 老闆親口說的偏好。自動化不能改、不能刪；要動先問老闆 -->

## Patterns

## Rules
<!-- 同類糾正第 2 次升級來的規則。格式：- R<n>（C<來源>，<日期>）<規則>。R 號不重用 -->
- R1（C3，2026-11-06）回報「找不到」前至少查 2 個來源（GitHub Releases、官方 changelog）
```

## Usage

The agent will:
1. 每接一件任務都 Read `## Rules`（不要憑記憶）
2. 升級時只在 `## Rules` 最後面加一行；Patterns 只新增
3. Add entries when patterns are used 3x in 7 days
4. Never exceed 100 lines（超過照 `scaling.md` 搬到 `archive/`，號碼不重用）
