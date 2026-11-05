# Learning Mechanics

## What Triggers Learning

| Trigger | Confidence | Action |
|---------|------------|--------|
| "No, do X instead" | High | Log correction immediately |
| "I told you before..." | High | Flag as repeated, bump priority |
| "Always/Never do X" | Confirmed | Promote to preference |
| User edits your output | Medium | Log as tentative pattern |
| Same correction 2x（同類第 2 次） | Confirmed | 直接升級成規則並告知（下面的 Confirmation Flow） |
| "For this project..." | Scoped | Write to project namespace |

## 什麼算糾正

**算（要記）**：老闆指出你已經交出的東西**錯了**，而且這個錯以後可能重演。

| 類型 | 例子 |
|---|---|
| 指出事實錯 | 「明明有 3.0 版，GitHub Releases 就有」 |
| 指出沒照需求 | 「推薦的幾個套件都要付費」（原需求就寫了要免費） |
| 指出前後矛盾、講得太確定 | 「你之前說這兩個版本不能並存」 |
| 否定＋給正解 | 「不對，應該是…」「不是 X，是 Y」 |
| 重複抱怨 | 「我說過了」「為什麼又…」「每次都…」 |
| 明講長期偏好 | 「以後都…」「不要再…」 |

**不算（不記）**：
- 只針對這一次的指示：「這次先不用查 GitHub」「這篇改短一點」。照做就好。
- 假設性問題：「如果改用 X 會怎樣」。
- 老闆單純改變主意（原本的做法沒錯）：當成新指示做，不記成錯誤。
- 沉默、沒回覆、沒抱怨：**不能**當成「做對了」或「做錯了」。
- 審查的人的意見、總經理的一般退件：照改就好，不記（例外：contract 第一段寫 `糾正：` 的才算）。

**拿不準時**：當場問一句「這個要記成以後的教訓，還是只是這次？」，老闆回什麼照做。

**誰負責記：**

| 情境 | 誰記 |
|---|---|
| 老闆直接糾正某個部門（在該部門的 session，或 Desktop 打開該部門資料夾） | 該部門自己 |
| 老闆糾正總經理轉交的部門產出 | 總經理在重做的 contract 第一段寫 `糾正：<老闆原話>`；部門收到後記進自己的 corrections |
| 總經理驗收時發現交件的「套用教訓」沒做到 | 總經理在下一份 contract 第一段寫 `糾正：套用教訓 C<n> 沒做到（…）`；部門在 C<n> 加一行 `再犯`，然後照 Confirmation Flow 升級。總經理核對過證據才會寫，就算部門不記得那次交件（session 重開過）也照記 |
| 錯在總經理沒驗出來（例如部門說找不到，沒抽查就轉給老闆） | 總經理**也**記一條自己的（驗收面的教訓） |

**怎麼記**：格式見 `corrections.md`。同一則回覆加一行「記下了（C?）：<下次>」。

## What Does NOT Trigger Learning

- Silence (not confirmation)
- Single instance of anything
- Hypothetical discussions
- Third-party preferences ("John likes...")
- Group chat patterns (unless user confirms)
- Implied preferences (never infer)

## Correction Classification

### By Type
| Type | Example | Namespace |
|------|---------|-----------|
| Format | "Use bullets not prose" | global |
| Technical | "SQLite not Postgres" | domain/code |
| Communication | "Shorter messages" | global |
| Project-specific | "This repo uses Tailwind" | projects/{name} |
| Person-specific | "Marcus wants BLUF" | domains/comms |

### By Scope
```
Global: applies everywhere
  └── Domain: applies to category (code, writing, comms)
       └── Project: applies to specific context
            └── Temporary: applies to this session only
```

## Confirmation Flow（第 2 次直接升級，不先問）

同類判定：情境相同，而且「下次」是同一個動作 → 同類，在那一條後面加一行 `- 再犯 <日期>：「<原話>」`。判斷不出來就新增一條，並在情境後面寫「（可能跟 C2 同類）」。

第 2 次（也就是第一次 `再犯`）：
1. 先讀 AGENTS.md、SOUL.md、USER.md 和 `memory.md` 的 `## Confirmed Preferences`（只讀）。新規則跟它們衝突 → **不升級**，狀態維持 active，在回覆裡問老闆要用哪一個。
2. 不衝突 → `memory.md` 的 `## Rules` 加一行 `- R<n>（C<來源>，<日期>）<那條的「下次」>`。R 號 = `si-seen.sh` 印出的 R 號 +1（`memory.md` 和 `archive/` 一起算，號碼不重用）。
3. 那一條的「狀態」行改成 `rule`，最後面加一行 `- 升級 <日期> → memory.md Rules R<n>`。
4. **同一則回覆**告訴老闆：「第 2 次被糾正同一件事，已寫成規則 R<n>：<規則>（<工作區>/self-improving/memory.md）。要撤回跟我說。」部門寫進交件，總經理會轉告。

老闆說撤回 → 從 `## Rules` 拿掉那一行（搬到 `archive/`），那條的狀態改回 active，加一行 `- 撤回 <日期>：<原話>`。

## Pattern Evolution

### Stages
1. **Tentative** — 第 1 次糾正（狀態 `active`），之後的任務都要對照
2. **Rule** — 第 2 次（`再犯`），寫進 `memory.md` 的 `## Rules`（狀態 `rule`）
3. **Archived** — 老闆說不用了（狀態 `retired`），或照 `scaling.md` 超過上限，搬到 `archive/`

### Reversal
User can always reverse:
```
User: "I changed my mind about X"

Agent: 
1. Archive old pattern (keep history)
2. Log reversal with timestamp
3. Add new preference as tentative
4. "Got it. I'll do Y now. (Previous: X, archived)"
```

## Anti-Patterns

### Never Learn
- What makes user comply faster (manipulation)
- Emotional triggers or vulnerabilities
- Patterns from other users (even if shared device)
- Anything that feels "creepy" to surface

### Avoid
- Over-generalizing from single instance
- Learning style over substance
- Assuming preference stability
- Ignoring context shifts

## Quality Signals

### Good Learning
- User explicitly states preference
- Pattern consistent across contexts
- Correction improves outcomes
- User confirms when asked

### Bad Learning
- Inferred from silence
- Contradicts recent behavior
- Only works in narrow context
- User never confirmed
