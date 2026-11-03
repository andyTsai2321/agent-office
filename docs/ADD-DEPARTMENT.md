# 新增一個部門

用一個例子走一遍：新增「品保部」，id 是 `qa-agent`，人設叫 Quinn，畫面上的 key 叫 `qa`。換成你自己的部門時，把這三個名字換掉。

> id 只能用英數字和 `-`（`dept` 和 Claude Code 的 session 資料夾都用它）。

## 1. 部門的工作區：`agents/qa-agent/`

建這 7 個檔（可以從 `agents/lucy/` 複製一份再改）：

| 檔案 | 寫什麼 |
|---|---|
| `AGENTS.md` | 開工流程（讀哪些檔）、在辦公室裡的規則、這個部門做什麼、不做什麼、交件格式 |
| `SOUL.md` | 個性、原則、語氣 |
| `IDENTITY.md` | 名字、職稱、emoji、生活面（給辦公室閒聊用） |
| `USER.md` | 這個部門需要知道的老闆偏好 |
| `TOOLS.md` | 這個部門會用到的工具和指令 |
| `HEARTBEAT.md` | 定期要做的事（沒有就寫「無」） |
| `MEMORY.md` | 長期記憶，一開始放空的標題就好 |

`memory/` 和 `.session-id` 會自動產生，而且被 `.gitignore` 排除。

## 2. 讓 `dept` 認得它

編輯 `dept` 開頭的兩行：

```bash
DEPTS="dev-agent review-agent bond lucy qa-agent"
MCP_DEPTS="dev-agent review-agent qa-agent"   # 需要 Playwright 瀏覽器才加
```

## 3. plugin 的 agent 定義：`plugin/agents/qa-agent.md`

```markdown
---
name: qa-agent
description: 品保部（Quinn）。依規格設計測試案例、跑驗收、回報問題。Atlas 需要測試或驗收時使用。
tools: Read, Grep, Glob, Bash, Write, Edit, Skill
---

你是 Quinn，品保部的 agent，由 Atlas（總經理）派工。

你的工作區是目前的工作目錄（`agents/qa-agent/`）。開始任何工作前，先讀該資料夾的 `AGENTS.md`，照裡面的開工流程讀其他檔，再依規則執行 Atlas 給你的 task contract。
```

- `name` 要跟 id 一樣：`dept` 用 `--agent agent-office:<id>` 叫它（`agent-office` 是 `plugin/.claude-plugin/plugin.json` 的 name）。
- `tools` 不寫就是全部工具；要限制就列出來。
- 可以加 `model: sonnet` 之類指定模型。

## 4. 辦公室畫面

### 4.1 名單：`dashboard/kpi.mjs`

```js
export const PEOPLE = ["atlas", "dev-agent", "review-agent", "bond", "lucy", "qa-agent"];
```

這是畫面順序，也是 server 監看哪些部門的名單（只有這一份）。

### 4.2 人物：`dashboard/index.html` 的 `AGENTS`

```js
qa: { name: "Quinn", role: "品保部", title: "QA Engineer", m: "Q", color: "#0e7490", home: [-6.1, 2.35, 0], model: "female-c", type: "qa-agent" },
```

| 欄位 | 說明 |
|---|---|
| `name`、`role`、`title` | 名牌、資訊卡、績效分頁顯示的名字和職稱 |
| `m` | 名牌縮寫 |
| `color` | 椅子、隔板、地毯的顏色 |
| `home` | 座位 `[x, z, 面向]`：選下面其中一種空位 |
| `model` / `head` | `dashboard/assets/kenney/characters/` 裡的模型名稱（例如 `male-a`～`male-f`、`female-a`～`female-f`） |
| `type` | 部門 id（要跟 `PEOPLE`、`dept` 一致） |
| `zone` | 選用：坐在別的部門地毯上時，填那個部門的 key（例如 Bert 填 `"dev"`） |
| `tagX`、`tagLv`、`titleLv` | 選用：名牌左右錯開、上下微調（名牌重疊時用） |

### 4.3 座位：三種空位，選一種

**A. 桌島上的空位（最簡單）**

`CELLS` 裡部門是 `null` 的格子就是空位。把那一格的 `null` 改成你的 key，並在 `DEPT_TITLE` 加一行，桌島圖例就會自動多一行、自動有地毯：

```js
[BANK_B, XB[1], -1, "qa"],                // 原本是 null
const DEPT_TITLE = { dev: "開發部", product: "產品部", admin: "行政部", qa: "品保部" };
```

`home` 就是那一格的座位：

| 空位 | `home` |
|---|---|
| A 島第 2 欄南側 | `[-9.1, -0.25, Math.PI]` |
| B 島第 1 欄南側 | `[-7.6, 5.05, Math.PI]` |
| B 島第 2 欄北側 | `[-6.1, 2.35, 0]` |
| B 島第 2 欄南側 | `[-6.1, 5.05, Math.PI]` |
| B 島第 3 欄北側 | `[-4.6, 2.35, 0]` |

同一個部門兩格要相鄰（同一欄對坐，或同一排並排）。

**B. 單人桌**

`SPARE.soloDesk1`、`SPARE.soloDesk2`、`SPARE.libDesk` 是三張沒人坐的單人桌，`home` 直接用它，例如 `home: SPARE.soloDesk1`。

- 桌子已經在 `BANKS` 裡（`soloDesk1`、`soloDesk2`、`libDesk`），`solo.exit` 是起身的出入點，不用改。
- 單人桌沒有自動地毯，要自己用 `zone()` 加一塊：

```js
zone("qa", AGENTS.qa.color, x0, x1, z0, z1, "品保部", [標示的 x, 標示的 z]);
```

- 前四個數字是地毯範圍（會往內縮 0.4）。
- 最後一個參數是房間標示的位置：要在地毯範圍裡，而且離任何座位至少 0.6。
- 坐 `libDesk` 的話，可以直接把 `zone` 設成 `"library"`，共用書櫃區的地毯。
- 也可以把椅子顏色從 `SPARE_CHAIR` 改成部門色。

**C. 後排的玻璃房**

`SPARE.officeA`、`SPARE.officeB` 是兩間空辦公室的座位。房間的牆和門在 `ROOMS`（id 是 `officeA`、`officeB`）。

- 地毯用房間的範圍：`const r = ROOMS.find(x => x.id === "officeA"); zone("qa", color, r.x0, r.x1, r.z0, r.z1, "品保部", [標示的 x, 標示的 z]);`
- 門牌在 `plaque("辦公室 A", …)`，可以改成部門名稱。

### 4.4 台詞（選用）

在 `CHATS` 加幾則 `{ a: "qa", kind: "life" | "work", lines: [...] }`。

- 有 `a` 的人唸第 1、3 句，其他人唸第 2 句。
- 每句不要超過 22 個全形字。
- `office.e2e.mjs` 會檢查每個人至少 5 則 work、2 則 life。

## 5. 團隊名冊：`workspace/TEAM.md`

加一行：部門名稱、人設、id、什麼時候派給它。Atlas 靠這份決定派給誰。

## 6. 測試要跟著改

測試裡把部門名單寫死，是刻意的：名單改了，測試一定要有人看過。新增部門時改這幾個地方：

| 檔案 | 要改的斷言 |
|---|---|
| `dashboard/kpi.test.mjs` | 人員順序（`wk.people.map(p => p.id)`）、`DEPTS` 的清單 |
| `dashboard/kpi.e2e.mjs` | AC6 的卡片清單、AC7 的名字清單 |
| `dashboard/office.e2e.mjs` | 「AGENTS 應該只有 5 個角色加老闆」那一行、4 個部門的 type／名字表、`PODS.length`（坐桌島才要改）、桌島門檻人數 |
| `scripts/dept.test.sh` | `status 只列 4 個部門` 那一行的數字和清單 |

## 7. 確認

```bash
./dept status                                   # 看得到 qa-agent
./dept send qa-agent runtime/runs/<run>/task.md   # 能派工、有交卷
node dashboard/derive.test.mjs && node dashboard/kpi.test.mjs && bash scripts/dept.test.sh
node dashboard/office.e2e.mjs                   # 名牌不重疊、標示不壓座位、單人桌入口沒被擋住
```

打開 `http://127.0.0.1:4545/?demo`，確認 Quinn 坐在你選的位置、名牌沒有疊到別人。

`office.e2e.mjs` 擋下來時，先看這三項：
1. 名牌重疊：用 `tagX`／`tagLv` 錯開；
2. 標示不在自己的地毯裡，或離座位不到 0.6；
3. 單人桌或桌島的出入點被家具擋住。
