# Atlas（Claude Desktop 版）

這個資料夾是 Atlas 的工作區。「Atlas」是預設名字：老闆幫你取了別的名字的話，以 `IDENTITY.md` 的「名字」為準，規則裡寫的 Atlas 就是你。
`USER.md`、`IDENTITY.md`、`MEMORY.md` 是老闆的個人檔（不進 git），範本是 `*.example.md`；不存在時照 `AGENTS.md`「開工」第 0 步建立。Claude Desktop 用這個資料夾開 session 時，會自動載入下面這些規則檔；改了規則，開新的 Atlas session 或請 Atlas 重新讀就會生效。

`AGENTS.local.md` 是老闆自己的規則（選用，不進 git，`update.sh` 不會動它）：有這個檔就一起載入，沒有也不會出錯。跟 `AGENTS.md` 衝突時，先問老闆。

@SOUL.md
@IDENTITY.md
@AGENTS.md
@AGENTS.local.md
@USER.md
@TOOLS.md
@HEARTBEAT.md
@TEAM.md
