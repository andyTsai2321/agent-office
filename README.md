# Agent Office

在 Claude Desktop 裡開一間 AI 辦公室：你只跟總經理 **Atlas** 說話；Atlas 釐清需求、把工作拆給各部門的 AI 同事，收到結果後先驗收，再回報你。

- 只用 **Claude Desktop**（Code 分頁），不用終端機，也不用任何聊天 App。
- 一開始**沒有任何部門**：第一次用的時候，Atlas 會先訪談你，再陪你一個一個建出你要的同事。
- 有一個 3D 辦公室畫面，看得到誰在做什麼。

> 目前的實作基於 Claude Code（Desktop 的 Code 分頁用的就是它）。這不是 Anthropic 的官方專案。

## 安全與隱私（先讀）

- **權限模式：所有 session 用同一類。** Desktop 的模式分成兩類：
  - 「會先問你」那一類：Manual、Accept edits、Auto、Plan；
  - Bypass permissions 自己一類。
  - **建議全部用 Manual 或 Accept edits，不要用 Bypass。**
  - 兩類混用時（例如 Atlas 是 Bypass、部門不是），session 之間的訊息會被扣住等你核准。但 Desktop 顯示不了核准視窗，預設 5 分鐘後訊息就被丟掉，派工也就斷了。
  - 全部用 Bypass 的話訊息送得到，但 AI 刪檔、push、碰正式環境都不會先問你。
  - 參考：[Cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)、[Permission modes](https://code.claude.com/docs/en/permission-modes)。
- **資料往哪裡送：**
  - 對話內容和一般使用 Claude 一樣，會送到 Anthropic。
  - 同一台電腦上的 session 互傳訊息，走本機的 socket，**不經過** Anthropic 的伺服器。
  - 想確保訊息不會傳到你的其他電腦，在設定加 `"isolatePeerMachines": true`；不需要的話也可以關掉 Remote Control。
- **留在這台電腦上的東西：**
  - 每個人的記憶（`memory/`）、派工單和產出（`runtime/`）都不會進 git。
  - 對話紀錄以明文存在 `~/.claude/projects/`，換電腦或離職時記得一起處理。
- **不要寫進規則或記憶的東西：** 密碼、金鑰、個資、客戶或公司機密。`workspace/USER.md` 只寫你願意放在這台電腦上的工作背景。
- **網頁、文件、信件裡的文字可能夾帶指令。** 規則要求 AI 把這些當成資料、不當成指令，但這只是軟性約束，不是防線。
- **公司電腦：** 先確認公司允不允許在工作上用 Claude。使用公司的 Claude 帳號（Team／Enterprise），資料保留和訓練的規定以公司方案為準。

## 需求

- macOS 或 Linux 上的 Claude Desktop，Code 分頁可以用，而且支援 session 之間互傳訊息（Claude Code v2.1.224 以上）。
- Node.js 20 以上（辦公室畫面）、Python 3（派工帳本的小工具）。
- **不支援 Windows**：repo 裡的 `.claude/skills` 是 symlink。

## 安裝

```bash
git clone --depth 1 https://github.com/andyTsai2321/agent-office.git
```

也可以在 GitHub 頁面用 Code → Download ZIP。

## 第一次設定（全部在 Claude Desktop 裡做）

0. **在 repo 根目錄跑一次 `bash scripts/init-local.sh`。** 它會把範本（`*.example.md`、`team.example.json`）複製成你自己的檔案，並開啟 git 的個資防護（見下面「哪些檔案不進 git」）。忘了也沒關係，Atlas 開工時發現少檔會自己跑。
1. **開 Atlas。** Code 分頁 → 新 session → 資料夾選 repo 裡的 `workspace/` → session 名稱改成 `Atlas`（之後幫他改名的話，session 也改成新名字）。把 **repo 的根目錄**也加進這個 session 可用的資料夾（Atlas 要讀寫 `agents/`、`team.json`、`runtime/`）。有筆記或知識庫的資料夾，也可以一起加。
2. **說「你好」。** Atlas 發現 `USER.md` 還是範本時，會先問你幾個問題：怎麼稱呼、做什麼工作、想交出去哪些工作、有沒有知識庫、公司有什麼限制。問完幫你把 `USER.md` 填好。他也會問你要不要幫總經理取名字：預設叫 Atlas，名字存在 `workspace/IDENTITY.md` 的「名字」，辦公室畫面和名牌都讀這裡。
3. **建部門。** Atlas 先提一個分工建議（幾個部門、幾個人、誰做什麼、工作怎麼往下傳），名字由你取。接著**一次只建一個人**：
   - Atlas 先問這個人的個性、職責、要用的工具（每題都附建議，可以回「照建議」）；
   - 用 `cp -R` 複製 `agents/_template/`，照你的回答填好；
   - 把這個人加進 `team.json`；
   - 幫他開 session：用 `start_session` 開在 Atlas 底下（巢狀的 side session，不是用完即丟的 sub-agent），側欄會掛在 Atlas 下面。開不了的話你也可以自己開：資料夾選 `agents/<id>/`，名稱用 `<名字>｜<部門>`。
4. **整理側欄。** Atlas 會建一個群組（例如「辦公室」），把自己和各部門放進去；沒建的話你也可以自己建。
5. **關掉自動封存。** 封存的 session 收不到訊息。Atlas 那段對話封存時，掛在底下的部門也會跟著封存；換一段新的 Atlas 時，請它把部門重開一次。Atlas 預設只看得到最近活躍的 20 個 session，所以辦公室的 session 不要跟一大堆其他 session 混在一起。
6. **健檢排程。** Atlas 每次開工都會檢查排程，沒有就自己建（`HEARTBEAT.md`）。排程只在 Desktop 開著時才會跑，而且 **7 天後會過期**；所以 Atlas 每次開工都會再檢查一次，過期了就補建。
7. **試派一件小事。** 例如「請助理把這段話整理成三個重點」。確認三件事：那個人的 session 有開工、做完有傳回 Atlas、Atlas 驗收後有回覆你。

## 日常

- **交辦只跟 Atlas 說。** 如果你直接在部門的 session 交代事情，Atlas 不會追蹤，也不會驗收。
- **開會：** 跟 Atlas 說「開會：<目標>」（可以加「讓 Theo 主持」或「我主持」，沒說就是 Atlas 主持）。Atlas 會先列出 2～4 位參與者和理由；你說好之後，大家**同時各講一次**（「我負責、我不做、需要先拿到什麼、交什麼、風險、大小、依據」），主持人整理成有依賴關係的任務表給你看，附上這場會用了多少 tokens。
  - 發言的是每位員工的**唯讀分身**（Atlas 用 subagent 開的、不保留紀錄、只能讀檔），讀他的角色檔、MEMORY 和 `NOW.md`（員工每次交件前更新的現況摘要）。不用 API key，也不另外花 API 費用。
  - **你說「批准並開工」之前，一件都不會派**；批准後，沒有依賴的先派，其他的等前一件驗收完才自動派。卡住的話 Atlas 會告訴你卡住了誰。
  - 紀錄在 `runtime/runs/<run>/meeting/`：議程、每人的發言、`transcript.jsonl`（每一行都有實際 token 數）、`plan.md`／`plan.json`。
- **看部門在做什麼：** 點側欄的那個 session，就是他完整的工作過程。
- **辦公室畫面：** 跟 Atlas 說「打開辦公室畫面」，他會用 Desktop 的預覽窗格開 http://localhost:4545/（設定在 `workspace/.claude/launch.json`）。
  - 版面是科技公司風的「長條併桌」：整層暖色木地板，4 座固定位置的 8 人長條桌島 A–D（桌上有部門色牌、桌島吊牌寫島上人最多的部門）；你和 Atlas 坐前排共用一張白桌；北牆一排玻璃獨立辦公室（4 間），東北角 8 人會議室，還有茶水間、遊戲角、閱覽角、休息區、2 座電話亭，空地放站立討論桌和植栽。窗外是城市景。17 點以後是黃昏光線（網址加 `?t=day`／`?t=dusk` 可以指定）；
  - 做事時人物都坐在自己的座位；手上有工作的人不會起來閒逛；老闆、Atlas 和 `team.json` 標 `office` 的人有自己的辦公室，閒著時大約每 4 分鐘才出來走一次；
  - 每個人頭上的泡泡來自派工帳本：⌨ 做事中（任務編號＋標題）、⏳ 等 Atlas 驗收、⛔ 卡住（blocked 和原因）；
  - 左邊是名冊（外圈綠：工作中、黃：卡住或等人、灰：閒著；還沒開 session 的人整顆灰色），右上是小地圖（點一下鏡頭跳過去，「重設視角」回全景）；
  - 點閱覽角的書櫃（或工具列的「書架」）看最近 20 件交件：檔名、誰交的、日期、有沒有驗收；
  - Atlas 在等你批准權限（紅）或等你回覆（黃）時，頭上會出現提示泡泡；
  - 點人物或名牌，會出現資訊卡（職稱、部門、負責什麼、最近在做什麼；部門還有 context 血條：<200K 綠、200–350K 黃、≥350K 紅）；
  - 資訊卡上的工作狀態（近 7 天）：😊 順、😐 普通、😣 卡（退件、blocked、被糾正）、🥱 累（context > 350K 或手上 3 件以上沒交）；點一下列出是哪幾件事算出來的。只用來顯示，不會寫進任何 prompt。還有「這個月合作幾次」「跟誰合作幾次」（同事之間先用「一起出現在同一個 run」計算）；
  - 名牌太擠時（例如手機），比較不重要的名牌會先藏起來，名冊裡都看得到；放大就會出現；
  - 畫面只能看，不能從這裡下指令；
  - 開會時，發言中的人會走進會議室入座、交件後回座位；點會議室（或工具列的「會議」）看會議面板：主持人、狀態、每一行發言和 token 數，會議室大螢幕也會一行一行出現（只能看，批准在對話裡說）；等上游的人頭上顯示「⏳ 等 T1（名字）」；
  - `?demo` 是示範用的模擬畫面（7 個人、示範泡泡和交件）；`/lineup` 列出所有人物外型。
- **對話太長：** Claude 會自動壓縮。真的卡住，請 Atlas 幫那個部門開新的 session（名稱不變），記憶檔都還在。

## 更新

有新版時，跟總經理說「**更新辦公室**」，他會幫你跑；也可以自己在專案資料夾跑：

```bash
bash scripts/update.sh
```

**它會做的事**，照順序：

1. **先檢查**：在不在 `main`、被 git 追蹤的檔有沒有被你改過。有改過就停下來列出檔案，什麼都不動。
2. **辦公室畫面還開著**：會先問你要不要繼續。
3. **列出這次會更新什麼**：commit 清單，加上 `CHANGELOG.md` 新的段落。新版要加進 git 的檔，你這裡已經有同名的（多半是你的個人檔）→ 停下來列出，請你先搬走。
4. **拉新版**：`git pull --ff-only`。不能直接快轉時會停下來說原因，不會自動 merge 或 reset。已經是最新版就跳過這步，但照樣檢查 5–7 有沒有做完。
5. **補範本**：補上新版多出來的範本檔（`scripts/init-local.sh`，已經有的檔不動）。
6. **同步部門設定**：把各部門的 `.claude/settings.json` 換成新範本（裡面有封鎖網域的 hook）。舊的先備份成 `settings.json.bak-<時間>`。舊檔裡有任何一版範本都沒有的設定（例如你自己加的 deny）時，會在最後的「要注意」列出來，請搬到 `settings.local.json`。搬過去之前每次更新都會再提醒；確定不要了，就刪掉那些 `.bak`。
7. **資料轉換**：跑這次版本要做的資料轉換（`scripts/migrations/`，每支只跑一次）。
8. **印結果**：印出更新前後的版本和退回指令，同一份也存在 `runtime/update-<時間>.log`。

跑完請**重開辦公室畫面和總經理的對話**，新版才會生效。

**中途失敗**：照它印的原因修好，再跑一次 `bash scripts/update.sh`，會接著把剩下的步驟做完；或照印出的指令退回。失敗時的輸出和退回指令也存在 `runtime/update-<時間>.log`。

**不會被動到的檔**：

- `workspace/USER.md`、`MEMORY.md`、`IDENTITY.md`
- `team.json`、`blocked-domains.txt`、`runtime/`
- 你建的每個部門（`agents/<id>/`）裡的角色檔、記憶、`USER.md`、`NOW.md`
- 所有 `settings.local.json`

唯一會被換掉的個人資料夾裡的檔，是各部門的 `.claude/settings.json`，而且會先備份。你自己的權限設定請放在同一個資料夾的 `settings.local.json`。

**退回**：照更新完印出的指令做，例如：

```bash
git -C <專案資料夾> reset --keep <舊版本>
cp <專案資料夾>/agents/<id>/.claude/settings.json.bak-<時間> <專案資料夾>/agents/<id>/.claude/settings.json
```

- `reset --keep` 只會把被追蹤的檔換回舊版。你的個人檔不在 git 裡，不會被動到；有本地修改時，它會拒絕，不會覆蓋。
- 資料轉換做過的事，退回不會還原（`CHANGELOG.md` 會寫明）。
- 退回之後，下次跑 `update.sh` 又會更新到最新版。

## 你自己的規則（AGENTS.local.md）

想給總經理加自己的規則（例如「財務的事一律先問我」「某個網站不准碰」），寫在 `workspace/AGENTS.local.md`：

- **不會被動到**：這個檔不進 git，`update.sh` 更新時也不會動它；公開版的 `AGENTS.md` 改版，你的規則照樣留著。
- **自動載入**：`workspace/CLAUDE.md` 會在 `AGENTS.md` 後面載入它。沒有這個檔也不會出錯。
- **衝突時**：跟 `AGENTS.md` 衝突的地方，總經理會先問你，不會自己選一邊。
- **部門**：每個部門也可以有自己的 `agents/<id>/AGENTS.local.md`，用法一樣。
- **改完之後**：開一段新的總經理（或那個部門的）對話，才會讀到新的規則。

## 範例分工（給第一次訪談參考）

| 你想交出去的事 | 可以這樣分 |
|---|---|
| 軟體開發 | 開發（寫程式、測試）、Tech Lead（審計畫和程式、只審不改）、產品（把想法寫成可驗收的規格） |
| 文件與行政 | 行政（會議紀錄、信件草稿、進度報告） |
| 內容 | 寫作（文章草稿）、編輯（校對、查證） |
| 技術方向 | CTO（技術選型、架構決策、寫 ADR；不寫也不審程式）。`agents/cto/` 有一份現成的（Theo），加進 `team.json` 就能用 |

名字和人設都由你決定。Atlas 會照你的回答，把每個人寫進 `agents/<id>/`。

## 招人、換座位、離職（寫入名單）

辦公室的 server 可以改名單（`team.json`）和建 `agents/<id>/`，這個功能**預設開啟**。

- **關掉**：啟動時設 `OFFICE_READONLY=1`。這時所有寫入的 API 都回 403。
- **誰能寫**：只有從 http://localhost:4545 開的辦公室頁面。server 只聽本機，而且每次都檢查四件事：
  - 網址（Host、Origin）是本機；
  - `Content-Type` 是 `application/json`；
  - 帶著每次啟動時隨機產生的 token；
  - 資料不超過 16 KB。
- **API**：
  - `GET /api/hire/options`：職缺、外型選項、座位。
  - `POST /api/hire`：招人。從 `agents/_template` 建資料夾、填好佔位字，加進 `team.json`。
  - `POST /api/seat`：換座位。
- **職缺**：放在 `templates/roles.json`。
- **失敗時**：任何一步失敗都會回復成「什麼都沒改」。寫入紀錄在 `runtime/hire-log.jsonl`。
- **網頁不能做的事**：不能刪檔，不能寫 `agents/`、`team.json*`、`runtime/hire-log.jsonl` 以外的地方，也不執行任何指令。
- **Atlas 改名單**：一律用 `node scripts/team-edit.mjs seats | add '<json>' | seat <id> <座位碼> | remove <id>`，跟網頁用同一把鎖（`team.json.lock`），兩邊才不會互相蓋掉。
- **招進來的人**：在 Atlas 做完「新人訓練」、開了 session 之前，是灰色的。
- **畫面**：辦公室右上角「＋ 招人」：招人卡 → 捏外型（臉、身體、服裝 8 色、膚色 4 色）→ 選座位 → 確認。招好的人是灰色的，名牌寫「待新人訓練」，畫面會給你一句話（「幫 <名字> 做新人訓練」）讓你複製給 Atlas。點人物的資訊卡可以「換座位」，也可以複製「幫 <名字> 辦離職」。選座位時可以用滑鼠滾輪拉近。

## 不經過訪談、手動建一個部門

最簡單：`node scripts/team-edit.mjs add '{"role":"custom","id":"kai","name":"Kai","dept":"行政部","title":"Executive Assistant","does":"會議紀錄、信件草稿","not":"不寄信","soul":"細心","seat":"A-1"}'`。這一步會建好資料夾、加進名單。

完全手動的話：

1. `cp -R agents/_template agents/<id>`。`<id>` 只能用小寫英文、數字和 `-`；一定要用 `cp -R`，才會保留 `.claude/skills` 這個連結。
2. 把每個檔裡的 `<名字>`、`<部門>`、`<職稱>`、`<id>`、`<填：…>` 換成實際內容。
3. 在 `team.json` 加一筆（辦公室 server 開著的時候，不要手動改，改用上面的腳本）：

   ```json
   { "departments": [
     { "name": "行政部", "people": [
       { "id": "kai", "name": "Kai", "title": "Executive Assistant", "does": "會議紀錄、信件草稿", "model": "male-b" }
     ] }
   ] }
   ```

   `model` 是辦公室裡的外型，可以省略。

   **座位**：辦公室有 4 座長條桌島：A 前排左、B 前排右、C 後排左、D 後排右。每座固定 8 個位子，北側從西到東是 1–4，南側是 5–8。座位碼寫成「桌島字母-號碼」，例如 `B-3`，位置不會跟著人數變。

   - 指定座位：在那個人的資料加 `"seat": "B-3"`。任何空位都可以，別的部門那座島也行。
   - 沒寫 `seat` 的人照名單順序自動入座：先坐同部門前一個人那座島，否則坐下一座還沒人的島；4 座都有人了，就照固定順序找第一個空位。
   - 兩個人寫了同一個座位：名單上先出現的人拿到，另一個人改成自動分配。
   - 新增一個自己選空位的人，不會讓別人換位子。但移除一個人或換座位會空出位子，沒寫 `seat` 的人可能會補進去。想讓位子完全固定，就每個人都寫 `seat`。
   - 畫面畫到最後一座有人的桌島，再多畫一座空島。用到第 2 座以後，樓層會往南加一排。
   - 最多 20 人。
   - **注意**：座位號在 hire-v1 改成北 1–4、南 5–8（R6 原本是南北交錯）。你如果在那之前手寫過 `seat`，那個人會換到另一個位子。

   **獨立辦公室**：加 `"office": true` 的人（例如 CTO）坐北牆的玻璃辦公室，不佔桌島的位子。

   - 辦公室有 4 間，座位碼 `O-1`～`O-4`（寫 `O1` 也可以）。
   - 寫了 `"seat": "O-2"` 就坐那一間；沒寫的，給前幾間空的。
   - 第 5 個標 `office` 的人坐桌島。
   - 沒人用的辦公室會變成專注室、電話間。
4. 在 Desktop 開 session：資料夾選 `agents/<id>/`，名稱用 `<名字>｜<部門>`，權限模式跟 Atlas 同一類。

## 哪些檔案不進 git

這個 repo 可能會公開或分享，所以**你填進去的東西一律不進 git**（都在 `.gitignore`）：

| 不進 git | 範本（進 git） |
|---|---|
| `workspace/USER.md`、`MEMORY.md`、`IDENTITY.md`（總經理的名字） | `workspace/*.example.md` |
| `team.json`（你的部門和人名） | `team.example.json` |
| 你自己建的部門整個資料夾 `agents/<id>/` | `agents/_template/`、`agents/cto/`（它們的 `USER`／`MEMORY`／`NOW` 也是 `*.example.md`） |
| 每天的記憶 `memory/`、自我改進 `self-improving/`、`NOW.md`、`HANDOVER.md` | — |
| 派工紀錄和產出 `runtime/`、`.mcp.json`、`.env*`、`local-skills/` | — |
| 封鎖網域清單 `blocked-domains.txt` | `blocked-domains.example.txt` |
| 你自己的 Claude 權限設定 `.claude/settings.local.json`（任何資料夾） | 公開版的 `.claude/settings.json`（只接 tool-guard） |

- **pre-commit 防護**：`scripts/init-local.sh` 會設定 `git config core.hooksPath .githooks`。之後每次 commit，`scripts/git-guard.py` 會檢查這次要 commit 的檔案：路徑是上表的個人檔、或新增的內容像身分證字號、信用卡號、`chat_id`、API key、GitHub token、私鑰，就擋下來（不會把內容印出來）。
- `.gitignore` 擋不住 `git add -f` 和以前就被追蹤的檔案；pre-commit 擋得住。
- 要把整個 repo 公開之前，再用 gitleaks 掃一次**整個 git 歷史**。

## 封鎖網域（選用）

有些網站不准用程式存取（例如服務條款禁止爬蟲的平台）。把網域寫進 repo 根目錄的 `blocked-domains.txt`（一行一個，子網域自動算進去；這個檔不進 git，預設是空的＝什麼都不擋）：

- `scripts/tool-guard.py` 會在每次工具呼叫前檢查：`WebFetch` 的網址、Playwright 這類 MCP 工具、`curl`／`python`／`node` 這類網路指令裡出現封鎖網域，就擋下來。
- 已經接在 `workspace/.claude/settings.json` 和部門範本的 `.claude/settings.json`：hook 用 `git rev-parse` 找 repo 根目錄，所以資料夾搬到哪、session 開在哪一層都找得到。**找不到 `scripts/tool-guard.py` 時不會把所有工具都擋住**，只會在每次工具呼叫顯示一行「tool-guard 找不到…這次沒有檢查封鎖網域」；看到這行就要修。取捨：hook 壞掉時寧可讓 session 還能用、但看得到警告，所以重要的封鎖要再加一道 `permissions.deny`（見最後一點）。**這次升級之前就建好的部門**，請把 `agents/_template/.claude/settings.json` 複製到那個部門的 `.claude/` 裡。
- 這是工具層的一道防線，不是安全邊界。很重要的封鎖，請同時在 **`settings.local.json`**（`workspace/.claude/` 和每個部門的 `.claude/` 各一份）的 `permissions.deny` 加 `WebFetch(domain:<網域>)`。不要加在 `settings.json`：更新時它會被換成範本。

## 從舊版升級（2026-11-08 以前裝的）

> 2026-11-08 以後裝的，請直接看上面的「更新」。這一節只給更早安裝、個人檔還在 git 裡的人做一次。

這一版把你填過的檔改成範本（`*.example.*`），真正的檔案改成不進 git。**直接 `git pull` 有兩個風險**：你改過的 `USER.md` 這類檔會讓 pull 中止；或者你曾經把個人內容 commit 進去，pull 之後內容會跑進被追蹤的範本。照這三步做：

1. **先備份這 9 個檔**（存在的才備份）：`workspace/USER.md`、`workspace/MEMORY.md`、`workspace/IDENTITY.md`、`team.json`，以及 `agents/_template/`、`agents/cto/` 裡的 `USER.md`、`MEMORY.md`、`NOW.md`（共 6 個；沒改過的範本可以不備份）。
   ```bash
   mkdir -p ~/office-backup && for f in workspace/USER.md workspace/MEMORY.md workspace/IDENTITY.md team.json agents/_template/USER.md agents/_template/MEMORY.md agents/_template/NOW.md agents/cto/USER.md agents/cto/MEMORY.md agents/cto/NOW.md; do [ -e "$f" ] && mkdir -p ~/office-backup/"$(dirname "$f")" && cp "$f" ~/office-backup/"$f"; done
   ```
2. **把這些檔還原成「你改之前」的範本版本，commit，再 pull**。用 `git merge-base` 找到你跟上游分開的那一版（不管你有沒有把個人內容 commit 進去，那一版都還是範本）：
   ```bash
   git fetch origin
   base=$(git merge-base HEAD origin/main)
   for f in workspace/USER.md workspace/MEMORY.md workspace/IDENTITY.md team.json agents/_template/USER.md agents/_template/MEMORY.md agents/_template/NOW.md agents/cto/USER.md agents/cto/MEMORY.md agents/cto/NOW.md; do git cat-file -e "$base:$f" 2>/dev/null && git checkout "$base" -- "$f"; done
   git commit -m "還原範本（個人內容已備份）" || true   # 沒有東西可以 commit 就略過
   git pull
   ```
   - 只有沒 commit 的修改：這一步等於把修改丟掉（已經備份了）。
   - 曾經把個人內容 commit 進去：這一步把範本還原回來，pull 之後個人內容就不會跑進 `*.example.md`。**舊的個人內容還留在你本機的 git 歷史裡**：不要把這個分支推到公開的地方；要清掉的話，用 `git filter-repo` 這類工具改寫歷史。
3. **跑 `bash scripts/init-local.sh`，再把備份蓋回去**：`cp -R ~/office-backup/. .`。確認 `git status` 看不到這些檔（它們現在不進 git），最後刪掉 `~/office-backup`。

你自己建的部門資料夾（`agents/<id>/`）不受影響；要用封鎖網域的話，照上一節把 settings 複製過去。

## 檔案在哪

| 路徑 | 內容 |
|---|---|
| `workspace/` | Atlas 的規則。`CLAUDE.md` 用 `@` 載入 SOUL、IDENTITY、AGENTS、USER、TOOLS、HEARTBEAT、TEAM |
| `workspace/USER.md` | 關於你，第一次訪談時填好（範本 `USER.example.md`；不進 git） |
| `agents/_template/` | 部門範本（`CLAUDE.md`，加上 SOUL、IDENTITY、AGENTS、USER、TOOLS、HEARTBEAT、MEMORY） |
| `team.json` | 部門名單；Atlas 派工和辦公室畫面都讀這份（範本 `team.example.json`；不進 git） |
| `scripts/` | `init-local.sh`（第一次設定）、`git-guard.py`（pre-commit 個資防護）、`tool-guard.py`（封鎖網域）、`migrate/`（從舊版搬資料） |
| `skills/` | `agent-dispatch`（派工流程和帳本工具 `ledger.py`）、`summarize`、`self-improving`（被老闆糾正就記下來，同類第 2 次寫成規則；每週一報告）。各 session 透過 `.claude/skills` 連到這裡 |
| `templates/` | 開發完成報告、審查報告的範本 |
| `dashboard/` | 辦公室畫面 |
| `runtime/`、`*/memory/`、`*/self-improving/` | 派工單、產出、每天的記憶、學到的教訓（**不進 git**） |

規則都是 Markdown：改文字就改行為。改完開新的 session，或請那個人重新讀一次，就會生效。

## 測試

```bash
python3 scripts/test_git_guard.py && python3 scripts/test_tool_guard.py && python3 scripts/migrate/test_migrate.py && node dashboard/derive.test.mjs && node dashboard/wait.test.mjs && node skills/agent-dispatch/scripts/meeting.test.mjs && node dashboard/layout.test.mjs && node dashboard/hire.test.mjs && python3 scripts/test_update.py && node dashboard/mood.test.mjs && node dashboard/work.test.mjs && python3 skills/agent-dispatch/scripts/ledger_test.py && node --test skills/self-improving/report.test.mjs
node dashboard/office.e2e.mjs   # 需要 Playwright（會用 ~/.npm/_npx 裡的那一份，或設 PLAYWRIGHT_PATH）
```

## 還沒在真實環境驗證的事

下面這幾件，官方文件有寫，但這套範本還沒完整跑過一輪。正式使用前，請用「第一次設定」第 7 步的小任務確認：

- 部門用 `SendMessage` 把結果傳回 Atlas，Atlas 會接著驗收；
- Atlas 照範本建部門、加進 `team.json`、開 session 的整個流程；
- 關掉 Desktop 再開，部門 session 都還在，也記得之前的對話。

## 授權

程式碼與文件以 [MIT](LICENSE) 授權。第三方素材（Kenney 3D 模型、summarize skill、self-improving skill）各依原本的授權，見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
