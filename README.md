# Agent Office

![Agent Office 辦公室畫面](docs/office.png)

在 Claude Desktop 裡開一間 AI 辦公室：每個角色都是一個常駐的 Claude session，有自己的角色檔和記憶。總經理 **Atlas** 釐清需求、把工作拆給各部門，收到結果後先驗收再回報你；你也可以直接找任何一位員工講話。

- 使用 **Claude Desktop**。
- 一開始**沒有任何部門**：第一次用的時候，Atlas 會先訪談你，再陪你一個一個建出你要的員工。
- 有一個 3D 辦公室畫面，看得到誰在做什麼。

> 目前的實作基於 Claude Code。這不是 Anthropic 的官方專案。

## 架構

老闆 → Atlas（總經理）→ 部門 session → Atlas 驗收 → 老闆。

- 每個人是一個**常駐的 Claude Desktop session**，開在自己的資料夾：Atlas 在 `workspace/`，部門在 `agents/<id>/`。部門由 Atlas 用 `start_session` 開，掛在 Atlas 底下，側欄看得到「<名字>｜<部門>」，開一次就一直在，有自己的人設和記憶。
- Atlas 用 Desktop 內建的 session 互傳訊息（`SendMessage`）派工：先寫派工單、記進派工帳本（`runtime/`），再傳一段訊息給部門的 session；部門在自己的 session 裡做完，同樣用 `SendMessage` 把交件傳回 Atlas，Atlas 驗收後才回報你。你隨時可以點開部門的 session 看過程，或直接跟他講話。
- sub agent（`Agent` 工具）做完就消失、沒有記憶，所以只用在開會時代與會者發言的唯讀分身，正式派工都不用。
- 部門之間也可以直接用 `SendMessage` 互傳訊息、互派任務、交接（例如工程師做完直接交給審查者看），同時傳一則副本給 Atlas；談不出結論或需要別人幫忙時才找 Atlas。

部門資料夾 `agents/<id>/` 每個檔的用途（從 `agents/_template/` 複製）。你自己建的部門整個資料夾都不進 git；「不進 git」欄指的是連範本裡也被擋的檔：

| 檔案 | 用途 | 不進 git |
|---|---|---|
| `CLAUDE.md` | 開 session 時自動載入，用 `@` 帶入下面的 SOUL、IDENTITY、AGENTS、AGENTS.local、USER、TOOLS | |
| `SOUL.md` | 個性和做事原則 | |
| `IDENTITY.md` | 名字、部門、職稱、emoji、語言、背景 | |
| `AGENTS.md` | 工作規則：開工要讀什麼、怎麼接派工、怎麼交件、自我改進 | |
| `AGENTS.local.md`（選用） | 老闆給這個部門的私人規則 | ✓ |
| `USER.md` | 這個部門用得到的老闆資料（完整的在 `workspace/USER.md`） | ✓（範本 `USER.example.md`） |
| `TOOLS.md` | 用工具的原則、會用到的工具 | |
| `HEARTBEAT.md` | 定期工作；預設沒有，只在 Atlas 派工或老闆直接找時才動 | |
| `MEMORY.md`、`memory/` | 長期記憶；每天的紀錄寫在 `memory/YYYY-MM-DD.md` | ✓（範本 `MEMORY.example.md`） |
| `NOW.md` | 現況摘要（最多 15 行），每次交件前覆寫；開會時唯讀分身讀這份 | ✓（範本 `NOW.example.md`） |
| `CHAT.example.md` | 辦公室畫面閒聊台詞的範本，`init-local.sh` 複製成 `CHAT.md` | `CHAT.md` ✓ |
| `.claude/` | `settings.json` 接封鎖網域的 hook；`skills` 連到 repo 的 `skills/`；你自己的權限放 `settings.local.json` | `settings.local.json` ✓ |
| `workspace/`（Atlas 自己的） | 同樣有 CLAUDE、SOUL、IDENTITY、AGENTS、USER、TOOLS、HEARTBEAT、MEMORY；另外有 `TEAM.md`（老闆是誰、怎麼聯絡）、`.claude/launch.json`（辦公室畫面）、`.claude/agents/meeting-speaker.md`（開會時的唯讀分身） | `USER.md`、`MEMORY.md`、`IDENTITY.md`、`memory/` ✓（範本 `*.example.md`） |

## 安全與隱私（先讀）

- **權限模式：所有 session 用同一類。** Desktop 的模式分成兩類：
  - 「會先問你」那一類：Manual、Accept edits、Auto、Plan；
  - Bypass permissions 自己一類。
  - **建議全部用 Auto**（Manual、Accept edits 也可以），不建議用 Bypass。Auto 會自己判斷哪些動作要先問你，一般的讀寫不用你一直按允許；它仍屬「會先問你」那一類，session 之間的訊息不會被扣住。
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

0. **在 repo 根目錄跑一次 `bash scripts/init-local.sh`。** 它會把範本（`*.example.md`、`team.example.json`）複製成你自己的檔案，並開啟 git 的個資防護（哪些檔不進 git，見上面「架構」的表）。忘了也沒關係，Atlas 開工時發現少檔會自己跑。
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

- **要追蹤和驗收的事交給 Atlas。** 直接在部門 session 交代的事，Atlas 不會追蹤，也不會驗收。
- **開會：** 跟 Atlas 說「開會：<目標>」（可以加「讓 Theo 主持」或「我主持」，沒說就是 Atlas 主持）。Atlas 會先列出參與者（2 位以上，不設上限；人越多 token 越多）和理由；你說好之後，大家同時用自然文字講立場和理由，主持人每輪統整（共識、分歧、要回答的問題），最多 3 輪、第 2 輪起要點名回應別人。討論完 Atlas 會先問你的意見（辦公室畫面顯示「等你意見」，可以直接在卡片上點選項、按「再討論一輪」或打字送出，也可以在對話裡回），你回覆後才決議；決議有待辦才排任務表給你批准，附上這場會用了多少 tokens。
  - 發言的是每位員工的**唯讀分身**（Atlas 用 subagent 開的、不保留紀錄、只能讀檔），讀他的角色檔、MEMORY 和 `NOW.md`（員工每次交件前更新的現況摘要）。不用 API key，也不另外花 API 費用。
  - **你說「批准並開工」之前，一件都不會派**；批准後，沒有依賴的先派，其他的等前一件驗收完才自動派。卡住的話 Atlas 會告訴你卡住了誰。
  - 紀錄在 `runtime/runs/<run>/meeting/`：議程、每人的發言、`transcript.jsonl`（每一行都有實際 token 數）、`plan.md`／`plan.json`。
- **看部門在做什麼：** 點側欄的那個 session，就是他完整的工作過程。
- **辦公室畫面：** 跟 Atlas 說「打開辦公室畫面」，他會用 Desktop 的預覽窗格開 http://localhost:4545/（設定在 `workspace/.claude/launch.json`）。
  - 版面是科技公司風的「長條併桌」：整層暖色木地板，4 座固定位置的 8 人長條桌島 A–D（桌上有部門色牌、桌島吊牌寫島上人最多的部門）；北牆一排 4 間玻璃獨立辦公室（第 3 間是你、第 4 間是 Atlas，另外 2 間給員工），西翼再一排 4 間員工辦公室，東北角 8 人會議室，還有茶水間、遊戲角、閱覽角、休息區、咖啡吧，空地放站立討論桌和植栽。北、西兩面是真的玻璃窗，窗外景可以在工具列「窗外」選：現代玻璃（預設）、白色樓板、街角、綠地，選好的記在這台瀏覽器。光線照台北每個月的日出日落換白天、黃昏、夜晚，換的時候 20 分鐘慢慢變（網址加 `?t=day`／`?t=dusk`／`?t=night` 可以指定時段，`?view=C1|C2|A|B` 可以只看這一次）；
  - 做事時人物都坐在自己的座位；手上有工作的人不會起來閒逛；老闆、Atlas 和 `team.json` 標 `office` 的人有自己的辦公室，閒著時大約每 4 分鐘才出來走一次；
  - 每個人頭上的泡泡來自派工帳本：⌨ 做事中（任務編號＋標題）、⏳ 等 Atlas 驗收、⛔ 卡住（blocked 和原因）；
  - 左邊是名冊（外圈綠：工作中、黃：卡住或等人、灰：閒著；還沒開 session 的人整顆灰色），右上是小地圖（點一下鏡頭跳過去，「重設視角」回全景）；
  - 點閱覽角的書櫃（或工具列的「書架」）看最近 20 件交件：檔名、誰交的、日期、有沒有驗收；
  - Atlas 在等你批准權限（紅）或有問題等你回覆（黃）時，頭上會出現提示泡泡；點泡泡或他的名牌，看他在問什麼、在等哪個工具；
  - 工具列的「地點名牌」「小地圖」可以藏起所有樓層名牌（桌島、辦公室、咖啡吧、會議室、入口…；人頭上的名牌照常）和小地圖（這台瀏覽器會記住）；
  - 頂部 LIVE 旁邊的「等你 N 件」：等你批准的會議計畫、等你拍板（或重開 session、看一下進度）的任務都列在這裡，點了就打開那場會議或那件任務；沒有事時是灰色的「都處理好了」；
  - 點頭上的任務卡（或會議計畫表的一列）會打開任務詳情：花了多久、每份派工單一版加下一步、交了哪些檔案；書架和任務詳情裡的檔名點了就在辦公室裡預覽（.md、.txt、.json、圖片；只讀，只看得到 runtime/runs/<run>/artifacts/ 和派工單）；
  - 名冊最下面的「展開」：全員狀態總覽，依工作狀態分組，點一列鏡頭移到他；
  - 點人物或名牌，會出現資訊卡（職稱、部門、負責什麼、最近在做什麼；部門還有 context 血條：<200K 綠、200–350K 黃、≥350K 紅）；
  - 資訊卡上的工作狀態（近 7 天）：😊 順、😐 普通、⏳ 等回覆（等老闆拍板）、🔧 調整中（退件、要求修改、被糾正）、🥱 累（context > 350K 或手上 3 件以上沒交）；點一下列出是哪幾件事算出來的。只用來顯示，不會寫進任何 prompt。還有「這個月合作幾次」「跟誰合作幾次」（同事之間先用「一起出現在同一個 run」計算）；
  - 名牌太擠時（例如手機），比較不重要的名牌會先藏起來，名冊裡都看得到；放大就會出現；
  - 畫面只能看，不能從這裡下指令；
  - 「會議」打開會議室（點會議室、大螢幕或頂部的會議膠囊也可以）：可以發起會議（選召集人、與會者）、看每個人的發言和 tokens、改計畫，最後按「批准並開工」。發起和開工後，畫面會給一句話，貼給 Atlas，他才會開會或派工。會議進行中，與會者都坐在會議室（頭上標「發言中」或「開會中」），鏡頭會拉近會議室；等上游的人頭上顯示「⏳ 等 T1（名字）」；開工以後，頂部膠囊用一格一格的色段顯示每件任務（綠：完成、藍：進行中、琥珀：等你看、藍色斜紋：調整中、灰藍：總經理處理中、灰：還沒開始），旁邊寫「2／5・約剩 1.6 小時」（有任務等你拍板時改寫「n 件等你看」，退件在改的寫「n 件調整中」，交件沒成功等總經理處理的寫「n 件 總經理名 處理中」；全部完成顯示「完成」，10 分鐘後消失）；有任務等你拍板、要再調整或總經理處理中時，膠囊下面會出現通知，一直留到你按「打開會議」或 ×（按過的在同一台瀏覽器不再出現）；有派工的人頭上是一張任務卡（「● T3 標題」，修改中、等老闆拍板會寫出來，正在用的工具寫在第二行）；
  - `?demo` 是示範用的模擬畫面（7 個人、示範泡泡和交件）；`/lineup` 列出所有人物外型。
- **對話太長：** Claude 會自動壓縮。真的卡住，請 Atlas 幫那個部門開新的 session（名稱不變），記憶檔都還在。
- 有新版時，跟 Atlas 說「**更新辦公室**」。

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
  - `POST /api/hire/suggest`（`{ text }`，1–100 字）、`GET /api/hire/suggest?id=`：招人卡的 AI 建議。POST 寫 `runtime/hire-suggest/<id>/request.json` 和 `office-events.log` 一行 `HIRE_SUGGEST <id> <時間>`；Atlas 用 `node scripts/hire-suggest.mjs show|reply` 寫建議，GET 拿到就填表（不會自動招聘）。server 不接 AI。
- **職缺**：放在 `templates/roles.json`。
- **失敗時**：任何一步失敗都會回復成「什麼都沒改」。寫入紀錄在 `runtime/hire-log.jsonl`。
- **網頁不能做的事**：不能刪檔，不能寫 `agents/`、`team.json*`、`runtime/hire-log.jsonl`、`runtime/hire-suggest/`、`runtime/office-events.log` 以外的地方，也不執行任何指令。
- **Atlas 改名單**：一律用 `node scripts/team-edit.mjs seats | add '<json>' | seat <id> <座位碼> | remove <id>`，跟網頁用同一把鎖（`team.json.lock`），兩邊才不會互相蓋掉。
- **招進來的人**：在 Atlas 做完「新人訓練」、開了 session 之前，是灰色的。
- **畫面**：辦公室右上角「＋ 招人」：招人卡（最上面可以打一句職位描述按「幫我填」，Atlas 幫你填欄位）→ 捏外型（臉、身體、服裝 8 色、膚色 4 色）→ 選座位 → 確認。招好的人是灰色的，名牌寫「待新人訓練」，畫面會給你一句話（「幫 <名字> 做新人訓練」）讓你複製給 Atlas。點人物的資訊卡可以「換座位」，也可以複製「幫 <名字> 辦離職」。選座位時可以用滑鼠滾輪拉近。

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
   - 最多 30 人。
   - **注意**：座位號在 hire-v1 改成北 1–4、南 5–8（R6 原本是南北交錯）。你如果在那之前手寫過 `seat`，那個人會換到另一個位子。

   **獨立辦公室**：加 `"office": true` 的人（例如 CTO）坐玻璃辦公室，不佔桌島的位子。

   - 員工辦公室有 12 間：北牆的 `O-1`、`O-2`，西翼由北往南的 `O-3`～`O-6`，東翼由北往南的 `O-7`～`O-12`（寫 `O1`、`o12` 也可以）。北牆另外 2 間是你（老闆）和 Atlas（緊鄰會議室）。
   - 東翼在會議室東邊，門開在西牆南端，出門是會議室東邊的走道。
   - 寫了 `"seat": "O-4"` 就坐那一間；沒寫的，照 O-1 → O-12 給第一間空的。
   - 第 13 個標 `office` 的人坐桌島。
   - 換座位用 `node scripts/team-edit.mjs seat <id> O-9`；`node scripts/team-edit.mjs seats` 會列出還空著的辦公室。
   - 沒人用的辦公室門牌寫「空辦公室」。
4. 在 Desktop 開 session：資料夾選 `agents/<id>/`，名稱用 `<名字>｜<部門>`，權限模式跟 Atlas 同一類。

## 封鎖網域（選用）

有些網站不准用程式存取（例如服務條款禁止爬蟲的平台）。把網域寫進 repo 根目錄的 `blocked-domains.txt`（一行一個，子網域自動算進去；這個檔不進 git，預設是空的＝什麼都不擋）：

- `scripts/tool-guard.py` 另外會擋**部門**碰辦公室頁面的通道：本機位址接 port 4545（或 `OFFICE_PORT`），以及這個 repo 真正在用的 `runtime/office-events.log`、`runtime/runs/*/meeting/reply.json`、`start.json`（解開 ~、相對路徑、symlink 後比對）。原始碼、測試、別的 clone、暫存目錄裡同名的檔案和字串不擋；總經理不受影響。
- `scripts/tool-guard.py` 會在每次工具呼叫前檢查：`WebFetch` 的網址、Playwright 這類 MCP 工具、`curl`／`python`／`node` 這類網路指令裡出現封鎖網域，就擋下來。
- 已經接在 `workspace/.claude/settings.json` 和部門範本的 `.claude/settings.json`：hook 用 `git rev-parse` 找 repo 根目錄，所以資料夾搬到哪、session 開在哪一層都找得到。**找不到 `scripts/tool-guard.py` 時不會把所有工具都擋住**，只會在每次工具呼叫顯示一行「tool-guard 找不到…這次沒有檢查封鎖網域」；看到這行就要修。取捨：hook 壞掉時寧可讓 session 還能用、但看得到警告，所以重要的封鎖要再加一道 `permissions.deny`（見最後一點）。**這次升級之前就建好的部門**，請把 `agents/_template/.claude/settings.json` 複製到那個部門的 `.claude/` 裡。
- 這是工具層的一道防線，不是安全邊界。很重要的封鎖，請同時在 **`settings.local.json`**（`workspace/.claude/` 和每個部門的 `.claude/` 各一份）的 `permissions.deny` 加 `WebFetch(domain:<網域>)`。不要加在 `settings.json`：更新時它會被換成範本。

## 檔案在哪

| 路徑 | 內容 |
|---|---|
| `workspace/` | Atlas 的規則（每個檔的用途見上面「架構」） |
| `workspace/USER.md` | 關於你，第一次訪談時填好（範本 `USER.example.md`；不進 git） |
| `agents/_template/` | 部門範本（每個檔的用途見上面「架構」） |
| `team.json` | 部門名單；Atlas 派工和辦公室畫面都讀這份（範本 `team.example.json`；不進 git） |
| `scripts/` | `init-local.sh`（第一次設定）、`git-guard.py`（pre-commit 個資防護）、`tool-guard.py`（封鎖網域）、`migrate/`（從舊版搬資料） |
| `skills/` | `agent-dispatch`（派工流程和帳本工具 `ledger.py`）、`summarize`、`self-improving`（被老闆糾正就記下來，同類第 2 次寫成規則；每週一報告）。各 session 透過 `.claude/skills` 連到這裡 |
| `templates/` | 開發完成報告、審查報告的範本 |
| `dashboard/` | 辦公室畫面 |
| `runtime/`、`*/memory/`、`*/self-improving/` | 派工單、產出、每天的記憶、學到的教訓（**不進 git**） |

規則都是 Markdown：改文字就改行為。改完開新的 session，或請那個人重新讀一次，就會生效。

## 測試

```bash
python3 scripts/test_git_guard.py && python3 scripts/test_tool_guard.py && python3 scripts/migrate/test_migrate.py && node dashboard/derive.test.mjs && node dashboard/wait.test.mjs && node skills/agent-dispatch/scripts/meeting.test.mjs && node dashboard/layout.test.mjs && node dashboard/hire.test.mjs && node dashboard/orgchart.test.mjs && node dashboard/hire-suggest.test.mjs && node dashboard/meeting-api.test.mjs && node skills/agent-dispatch/scripts/office-events.test.mjs && python3 scripts/test_update.py && node dashboard/mood.test.mjs && node dashboard/work.test.mjs && node dashboard/views/time.test.mjs && node dashboard/md.test.mjs && node dashboard/artifact.test.mjs && node dashboard/music.test.mjs && python3 skills/agent-dispatch/scripts/ledger_test.py && node --test skills/self-improving/report.test.mjs
node dashboard/office.e2e.mjs   # 需要 Playwright（會用 ~/.npm/_npx 裡的那一份，或設 PLAYWRIGHT_PATH）
node dashboard/music.e2e.mjs    # 背景音樂
```

## 授權

程式碼與文件以 [MIT](LICENSE) 授權。第三方素材（Kenney 3D 模型、summarize skill、self-improving skill）各依原本的授權，見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
