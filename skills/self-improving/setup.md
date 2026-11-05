# Setup — Self-Improving Agent

## First-Time Setup

> **agent 自己只做 §1、§2**（建資料夾和 4 個檔）。§3 以後的接線，agent-office 的範本已經做好了。

### 1. Create Memory Structure

在 `<工作區>` 裡：

```bash
mkdir -p self-improving/archive
```

### 2. Initialize Core Files（已經存在的檔不要覆蓋）

`self-improving/memory.md`：

```markdown
# Memory (HOT Tier)

## Confirmed Preferences
<!-- 老闆親口說的偏好。自動化不能改、不能刪；要動先問老闆 -->

## Patterns

## Rules
<!-- 同類糾正第 2 次升級來的規則。格式：- R<n>（C<來源>，<日期>）<規則>。R 號不重用 -->
```

`self-improving/corrections.md`：

```markdown
# Corrections Log

<!-- 格式見 .claude/skills/self-improving/corrections.md。
只能在條目最後面加行，或改那一條的「狀態」行；其他已經寫好的行一個字都不能動。 -->
```

`self-improving/index.md`：

```markdown
# Memory Index

| File | Lines | Last Updated |
|------|-------|--------------|
| memory.md | 0 | — |
| corrections.md | 0 | — |
```

`self-improving/heartbeat-state.md`：

```markdown
# Self-Improving Heartbeat State

last_heartbeat_started_at: never
last_reviewed_change_at: never
last_heartbeat_result: never
last_weekly_report_at: never

## Last actions
- none yet
```

### 3. 其他接線

agent-office 的範本已經接好（開工讀檔、被糾正時、交件的「套用教訓」、總經理的驗收和每週報告），agent 不用、也不要自己改 AGENTS.md、SOUL.md、HEARTBEAT.md。

## Verification

Run "memory stats" to confirm setup:

```
📊 Self-Improving Memory

🔥 HOT (always loaded):
   memory.md: 0 entries

🌡️ WARM (load on demand):
   projects/: 0 files
   domains/: 0 files

❄️ COLD (archived):
   archive/: 0 files

⚙️ Mode: Passive
```
