# Heartbeat State Template

Use this file as the baseline for `<工作區>/self-improving/heartbeat-state.md`.
It stores only lightweight run markers and maintenance notes.

```markdown
# Self-Improving Heartbeat State

last_heartbeat_started_at: never
last_reviewed_change_at: never
last_heartbeat_result: never
last_weekly_report_at: never

## Last actions
- none yet
```

## Rules

- update `last_heartbeat_started_at` at the beginning of every heartbeat
- update `last_reviewed_change_at` only after a clean review of changed files
- keep `last_actions` short and factual
- `last_weekly_report_at`（YYYY-MM-DD，Asia/Taipei）：每週報告送出成功後才更新（總經理的 HEARTBEAT）
- never turn this file into another memory log
