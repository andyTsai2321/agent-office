# Memory Template

Copy this structure to `<工作區>/self-improving/memory.md` on first use.

```markdown
# Memory (HOT Tier)

## Confirmed Preferences
<!-- 老闆親口說的偏好。自動化不能改、不能刪；要動先問老闆 -->

## Patterns

## Rules
<!-- 同類糾正第 2 次升級來的規則。格式：- R<n>（C<來源>，<日期>）<規則>。R 號不重用 -->
```

## Initial Directory Structure

Create on first activation:

```bash
mkdir -p self-improving/archive   # 在 <工作區> 裡執行
# 4 個檔的內容照 setup.md §2
```

## Index Template

For `<工作區>/self-improving/index.md`:

```markdown
# Memory Index

## HOT
- memory.md: 0 lines

## WARM
- (no namespaces yet)

## COLD
- (no archives yet)

Last compaction: never
```

## Corrections Log Template

For `<工作區>/self-improving/corrections.md`：用 `corrections.md` 的「檔頭」。

## Heartbeat State Template

For `<工作區>/self-improving/heartbeat-state.md`:

```markdown
# Self-Improving Heartbeat State

last_heartbeat_started_at: never
last_reviewed_change_at: never
last_heartbeat_result: never

## Last actions
- none yet
```
