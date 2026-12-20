#!/usr/bin/env python3
"""搬家工具：從舊版（tmux＋dept 的私人版，例如 ~/Project/jarvis-office）把資料搬到 agent-office 的一份副本。

  乾跑：  python3 scripts/migrate/migrate.py --from <舊資料夾> --to <新資料夾> --out <清單資料夾> [--home <新家的路徑>]
  搬：    python3 scripts/migrate/migrate.py --from <舊資料夾> --to <新資料夾> --out <資料夾> --apply --plan <老闆看過的 plan.json>
  驗證：  python3 scripts/migrate/migrate.py --from <舊資料夾> --to <新資料夾> --out <資料夾> --verify

- --dry-run（預設）：只產生清單（plan.md 給人看、plan.json 給程式讀），寫在 --out；**來源和目的地的檔案一個都不寫**（--out 不能在這兩個資料夾裡）。
- --apply --plan <plan.json>：**只照老闆看過的那份清單複製**（review-B1 F1）。**只複製，不移動、不刪除來源**。複製前先檢查：
  - 規則檔（migrate-map.json）在乾跑之後沒有改過；來源跟清單一模一樣（沒有新增、刪除、內容改變的檔）。有差異就停下來列出差異，重新乾跑、重新給老闆看。
  - 每個目的地的真實路徑（realpath）都在新資料夾裡（不會經由 symlink 寫到外面）。
  - 目的地是 git repo、每個目的地檔案都被 git 忽略（個資不會進 git）。
  - 目的地已經有同名檔、內容不同、又不是公開版範本（init-local 複製出來、沒改過）的話，就停下來不覆蓋。
  複製完逐檔比對 SHA-256，寫 manifest.json。
  注意：舊版的 session 還開著的話，每天都會寫記憶，來源就會變。乾跑之前先關掉舊版所有 session，乾跑、核准、apply 一次做完。
- --verify：照 manifest.json 重新算目的地的 SHA-256，不一致就 exit 1。

任何模式都不讀、不印檔案內容（除了 .session-id 和 previous-sessions.txt 裡的 session id、舊辦公室名冊的名字和職稱），只處理路徑、大小、雜湊值。
對話紀錄（~/.claude/projects）不搬：清單裡列出每個部門的舊 session id 和 `claude --resume <id>` 的接法。
只用 Python 3 標準函式庫。
"""
import argparse, fnmatch, hashlib, json, os, re, shutil, subprocess, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
def _public_max_people(default=30):
    """公開版辦公室的上限：直接讀 dashboard/layout.mjs 的 MAX_PEOPLE，兩邊不會再各寫一個數字（office-orgchart T1-rev4、審查建議 B1）。讀不到就用 default。"""
    try:
        with open(os.path.join(HERE, "..", "..", "dashboard", "layout.mjs"), encoding="utf-8") as f:
            m = re.search(r"export const MAX_PEOPLE = (\d+)", f.read())
        return int(m.group(1)) if m else default
    except OSError:
        return default


PUBLIC_MAX_PEOPLE = _public_max_people()


class Stop(Exception):
    pass


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_map(path):
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    for r in m["rules"]:
        r["_segs"] = r["from"].split("/")
        if r["action"] in ("copy", "legacy", "manual") and "to" not in r:
            raise Stop(f"規則 {r['from']} 是 {r['action']}，要有 to")
    return m


def match(rule, segs):
    """路徑前綴對得上就回傳 * 對到的名字，對不上回傳 None"""
    pat = rule["_segs"]
    if len(segs) < len(pat):
        return None
    caps = []
    for p, s in zip(pat, segs):
        if not fnmatch.fnmatchcase(s, p):
            return None
        if "*" in p:
            caps.append(s)
    return caps


def classify(rel, m):
    segs = rel.split("/")
    name = segs[-1]
    if ".git" in segs[:-1] and segs[0] != ".git":
        return {"action": "refused", "label": "拒絕：別的 repo 的 .git 內部檔", "why": "產出裡夾帶的 git repo 內部檔（.git/）一律不搬；那個 repo 的工作檔照搬"}
    if any(fnmatch.fnmatchcase(s, pat) for s in segs for pat in m["refuse"]):
        return {"action": "refused", "label": "拒絕：可能有金鑰", "why": "金鑰、憑證、.env 這類檔案一律不搬"}
    for r in m["rules"]:
        caps = match(r, segs)
        if caps is None:
            continue
        out = {"action": r["action"], "label": r["label"], "why": r.get("why", "")}
        if "to" in r:
            to = r["to"]
            for i, c in enumerate(caps, 1):
                to = to.replace("{%d}" % i, c)
            rest = segs[len(r["_segs"]):]
            out["dst"] = "/".join([to] + rest) if rest else to
        return out
    return {"action": "unmatched", "label": "沒有規則", "why": "migrate-map.json 沒有對應的規則：先補規則再搬"}


def walk(src, m):
    """來源的每一個檔案（不跟 symlink）；count_only 的資料夾只算數量和大小"""
    entries = []
    count_only = set(m.get("count_only", []))
    for dirpath, dirnames, filenames in os.walk(src, followlinks=False):
        reld = os.path.relpath(dirpath, src).replace(os.sep, "/")
        reld = "" if reld == "." else reld
        if reld in count_only:
            n = size = 0
            for dp, _, fs in os.walk(dirpath, followlinks=False):
                for f in fs:
                    try:
                        size += os.lstat(os.path.join(dp, f)).st_size; n += 1
                    except OSError:
                        pass
            c = classify(reld + "/x", m)
            entries.append({"src": reld + "/", "files": n, "size": size, **c})
            dirnames[:] = []
            continue
        for d in list(dirnames):
            p = os.path.join(dirpath, d)
            if os.path.islink(p):
                filenames.append(d); dirnames.remove(d)
        for f in sorted(filenames):
            p = os.path.join(dirpath, f)
            rel = (reld + "/" + f) if reld else f
            st = os.lstat(p)
            if os.path.islink(p):
                entries.append({"src": rel, "files": 1, "size": 0, "action": "skip", "label": "symlink", "why": "symlink 不複製（新版用自己的 .claude/skills 連結）"})
                continue
            entries.append({"src": rel, "files": 1, "size": st.st_size, **classify(rel, m)})
    return entries


# ---------- 部門名冊 → team.json ----------
def team_from_old(src):
    """舊辦公室畫面的名冊（dashboard/index.html 的 AGENTS：名字、部門、職稱、外型、type＝部門 id）＋ plugin/agents 的 description"""
    html = os.path.join(src, "dashboard", "index.html")
    try:
        text = open(html, encoding="utf-8").read()
    except OSError:
        text = ""
    people = []
    for m in re.finditer(r'\{\s*name:\s*"([^"]+)",\s*role:\s*"([^"]+)",\s*title:\s*"([^"]+)"[^}]*?\btype:\s*"([a-z0-9-]+)"', text):
        name, role, title, did = m.groups()
        model = re.search(r'model:\s*"((?:fe)?male-[a-f])"', m.group(0))
        dept = re.sub(r"（[^）]*）$", "", role)
        dept = re.sub(r"主管$", "", dept)
        does = ""
        try:
            fm = open(os.path.join(src, "plugin", "agents", did + ".md"), encoding="utf-8").read().split("---")[1]
            d = re.search(r"^description:\s*(.+)$", fm, re.M)
            does = d.group(1).strip().split("。")[0][:80] if d else ""
        except (OSError, IndexError):
            pass
        people.append({"id": did, "name": name, "title": title, "dept": dept, "does": does, **({"model": model.group(1)} if model else {})})
    seen, ids = set(), []
    for p in people:
        if p["id"] not in seen:
            seen.add(p["id"]); ids.append(p)
    on_disk = sorted(d for d in os.listdir(os.path.join(src, "agents")) if os.path.isdir(os.path.join(src, "agents", d)) and not d.startswith((".", "_"))) if os.path.isdir(os.path.join(src, "agents")) else []
    missing = [d for d in on_disk if d not in seen]
    for d in missing:   # 名冊沒有的部門：名字讀 IDENTITY.md 的 Name 欄，讀不到就用 id
        name = d
        try:
            m = re.search(r"\*\*Name:\*\*\s*(\S+)|\|\s*名字\s*\|\s*([^|]+?)\s*\|", open(os.path.join(src, "agents", d, "IDENTITY.md"), encoding="utf-8").read())
            name = (m.group(1) or m.group(2)).strip() if m else d
        except OSError:
            pass
        ids.append({"id": d, "name": name, "title": "", "dept": d, "does": ""})
    depts = []
    for p in ids:
        if p["id"] not in on_disk:
            continue
        g = next((x for x in depts if x["name"] == p["dept"]), None)
        if not g:
            g = {"name": p["dept"], "people": []}; depts.append(g)
        g["people"].append({k: v for k, v in p.items() if k != "dept"})
    return {"departments": depts}, on_disk, missing


# ---------- 舊 session 索引（只讀檔名、大小、時間，不讀對話內容） ----------
def munge(path):
    return re.sub(r"[^A-Za-z0-9]", "-", path)


def session_index(src, projects):
    def find(sid):
        hits = [os.path.join(projects, d) for d in (os.listdir(projects) if os.path.isdir(projects) else []) if os.path.isfile(os.path.join(projects, d, sid + ".jsonl"))]
        return hits[0] if hits else None

    def files(d):
        if not d or not os.path.isdir(d):
            return []
        out = []
        for f in sorted(os.listdir(d)):
            if f.endswith(".jsonl"):
                st = os.stat(os.path.join(d, f))
                out.append({"id": f[:-6], "size": st.st_size, "last": datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds")})
        return out

    def read_id(p):
        try:
            m = UUID.search(open(p, encoding="utf-8").read())
            return m.group(0) if m else None
        except OSError:
            return None

    out = {"projects_root": projects, "gm": None, "depts": {}, "previous": []}
    jid = read_id(os.path.join(src, ".session-id"))
    jdir = find(jid) if jid else None
    wdir = os.path.join(projects, munge(os.path.join(src, "workspace")))
    out["gm"] = {"current_session_id": jid, "found_in": jdir, "workspace_projects_dir": wdir if os.path.isdir(wdir) else None, "jsonl_files": files(wdir)}
    for d in sorted(os.listdir(os.path.join(src, "agents"))) if os.path.isdir(os.path.join(src, "agents")) else []:
        if d.startswith((".", "_")) or not os.path.isdir(os.path.join(src, "agents", d)):
            continue
        sid = read_id(os.path.join(src, "agents", d, ".session-id"))
        pdir = os.path.join(projects, munge(os.path.join(src, "agents", d)))
        out["depts"][d] = {"current_session_id": sid, "projects_dir": pdir if os.path.isdir(pdir) else None, "jsonl_files": files(pdir)}
    try:
        for line in open(os.path.join(src, "runtime", "previous-sessions.txt"), encoding="utf-8"):
            ids = UUID.findall(line)
            ts = line.split()[0] if line.split() else ""
            for sid in ids:
                out["previous"].append({"ts": ts if re.match(r"\d{4}-\d{2}-\d{2}", ts) else "", "session_id": sid, "found_in": find(sid)})
    except OSError:
        pass
    return out


# ---------- 設定裡寫死舊路徑的規則（review-B1 F3）：只輸出規則字串和數量，不輸出其他設定值 ----------
def old_path_rules(src, entries):
    out = []
    for e in entries:
        if e["action"] != "manual" or not e["src"].endswith("settings.json"):
            continue
        try:
            with open(os.path.join(src, e["src"]), encoding="utf-8") as f:
                cfg = json.load(f)
        except (OSError, ValueError):
            continue
        perms = cfg.get("permissions") or {}
        deny = [r for r in perms.get("deny", []) if isinstance(r, str) and src in r.replace("//", "/")]
        allow = [r for r in perms.get("allow", []) if isinstance(r, str) and src in r.replace("//", "/")]
        hooks = sum(json.dumps(h, ensure_ascii=False).count(src) for h in (cfg.get("hooks") or {}).values())
        if deny or allow or hooks:
            out.append({"file": e["src"], "deny": deny, "allow_count": len(allow), "hooks_with_old_path": hooks})
    return out


# ---------- 清單 ----------
def build_plan(src, dst, mapf, projects, home=None):
    m = load_map(mapf)
    entries = walk(src, m)
    for e in entries:
        if e["action"] in ("copy", "legacy", "manual") and not e["src"].endswith("/"):
            e["sha256"] = sha256(os.path.join(src, e["src"]))
    team, on_disk, missing = team_from_old(src)
    return {"from": src, "to": dst, "home": home or dst, "map": mapf, "map_sha256": sha256(mapf), "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "entries": entries, "notes": m.get("notes", []), "old_path_rules": old_path_rules(src, entries), "team": team, "team_check": {"agents_on_disk": on_disk, "not_in_roster": missing}, "sessions": session_index(src, projects)}


def human(n):
    for u in ("B", "K", "M", "G"):
        if n < 1024 or u == "G":
            return f"{n:.0f}{u}" if u == "B" else f"{n:.1f}{u}"
        n /= 1024


def ignore_check(dst, rels):
    """哪些目的地路徑「不會」被新資料夾的 git 忽略（會被 commit 的）；新資料夾不是 git repo 就全部回傳"""
    if not os.path.isdir(os.path.join(dst, ".git")):
        return list(rels), False
    # -z：中文、空白、# 這類路徑 git 預設會加引號跳脫，用 NUL 分隔才對得上
    r = subprocess.run(["git", "-C", dst, "check-ignore", "--no-index", "--stdin", "-z"], input="\0".join(rels) + "\0", capture_output=True, text=True)
    ignored = set(p for p in r.stdout.split("\0") if p)
    return [p for p in rels if p not in ignored], True


def write_plan(plan, out):
    os.makedirs(out, exist_ok=True)
    E = plan["entries"]
    by = {}
    for e in E:
        k = (e["action"], e["label"])
        b = by.setdefault(k, {"files": 0, "size": 0, "whys": [], "dst": set()})
        b["files"] += e["files"]; b["size"] += e["size"]
        if e.get("why") and e["why"] not in b["whys"]:
            b["whys"].append(e["why"])
        if e.get("dst"):
            b["dst"].add(e["dst"].split("/")[0] + ("/" + e["dst"].split("/")[1] if "/" in e["dst"] and e["dst"].startswith(("runtime/", "agents/", "workspace/")) else ""))
    tot = {a: [sum(e["files"] for e in E if e["action"] == a), sum(e["size"] for e in E if e["action"] == a)] for a in ("copy", "legacy", "manual", "skip", "refused", "unmatched")}
    moving = [e["dst"] for e in E if e.get("dst")]
    not_ignored, is_repo = ignore_check(plan["to"], moving)
    plan["git_not_ignored"] = not_ignored
    s, to = plan["sessions"], plan.get("home") or plan["to"]
    L = [f"# 搬家清單（乾跑）", "", f"- 來源：`{plan['from']}`（只讀）", f"- 目的地：`{plan['to']}`" + (f"（新家是 `{to}`；指令和要換的路徑都用新家）" if to != plan["to"] else ""), f"- 規則：`{os.path.relpath(plan['map'], plan['to']) if plan['map'].startswith(plan['to']) else plan['map']}`", f"- 產生時間：{plan['generated_at']}",
         "- 這份清單只有路徑、數量、大小、雜湊值，沒有任何檔案內容。", "", "## 總計", "", "| 動作 | 檔案數 | 大小 |", "|---|---:|---:|"]
    names = {"copy": "複製（原樣）", "legacy": "複製到 runtime/legacy/（留查）", "manual": "要人工合併（先複製一份留查）", "skip": "不搬", "refused": "拒絕（安全）", "unmatched": "沒有規則（要先補）"}
    for a, (n, sz) in tot.items():
        L.append(f"| {names[a]} | {n:,} | {human(sz)} |")
    L += ["", f"- 會搬過去的（複製＋留查＋人工合併）：**{tot['copy'][0] + tot['legacy'][0] + tot['manual'][0]:,} 個檔、{human(tot['copy'][1] + tot['legacy'][1] + tot['manual'][1])}**",
          f"- 目的地的 git：{'**全部都被忽略**（個資不會進 git）' if is_repo and not not_ignored else ('不是 git repo，沒辦法檢查' if not is_repo else f'**有 {len(not_ignored)} 個不會被忽略**：apply 會停下來（見 plan.json 的 git_not_ignored）')}",
          "", "## 搬什麼（依類別）", "", "| 類別 | 動作 | 檔案數 | 大小 | 搬到 |", "|---|---|---:|---:|---|"]
    for (a, label), b in sorted(by.items(), key=lambda kv: (["copy", "legacy", "manual", "skip", "refused", "unmatched"].index(kv[0][0]), -kv[1]["size"])):
        if a in ("copy", "legacy", "manual"):
            L.append(f"| {label} | {a} | {b['files']:,} | {human(b['size'])} | {'、'.join(sorted(b['dst']))[:120]} |")
    L += ["", "## 不搬的（每一項都有原因）", "", "| 類別 | 檔案數 | 大小 | 原因 |", "|---|---:|---:|---|"]
    for (a, label), b in sorted(by.items(), key=lambda kv: -kv[1]["size"]):
        if a in ("skip", "refused", "unmatched"):
            L.append(f"| {label}{'（沒有規則）' if a == 'unmatched' else ''} | {b['files']:,} | {human(b['size'])} | {'；'.join(b['whys'])} |")
    L += ["", "## 要人工合併的", ""]
    for e in E:
        if e["action"] == "manual":
            L.append(f"- `{e['src']}` → 先複製到 `{e['dst']}`：{e['why']}")
    team = plan["team"]; n_people = sum(len(d["people"]) for d in team["departments"])
    opr = plan.get("old_path_rules") or []
    if opr:
        n_deny = sum(len(x["deny"]) for x in opr)
        L += ["", f"### 設定裡寫著舊資料夾路徑的規則（{n_deny} 條 deny；合併時要換成 `{to}`）", "",
              f"deny 照抄過去會保護到舊資料夾、新家反而沒保護。下面是含舊路徑的 deny 規則本身（其他設定值不列）；allow 和 hook 只列數量。", ""]
        for x in opr:
            L.append(f"- `{x['file']}`：deny {len(x['deny'])} 條、allow {x['allow_count']} 條、hook {x['hooks_with_old_path']} 處")
            L += [f"  - `{r}`" for r in x["deny"]]
    L += ["", f"## 部門 → team.json（{n_people} 人，沿用舊的 id）", "", "| id | 名字 | 部門 | 職稱 |", "|---|---|---|---|"]
    for d in team["departments"]:
        for p in d["people"]:
            L.append(f"| `{p['id']}` | {p['name']} | {d['name']} | {p['title']} |")
    chk = plan["team_check"]
    L.append("")
    L.append(f"- 舊的 agents/ 有 {len(chk['agents_on_disk'])} 個部門資料夾" + (f"；舊名冊沒有的（名字從 IDENTITY.md 讀）：{'、'.join(chk['not_in_roster'])}" if chk["not_in_roster"] else "，名冊全部對得上") + "。")
    if n_people > PUBLIC_MAX_PEOPLE:
        L.append(f"- **注意：公開版辦公室畫面最多排 {PUBLIC_MAX_PEOPLE} 人（`dashboard/layout.mjs` 的 MAX_PEOPLE），這裡有 {n_people} 人**：多出來的 {n_people - PUBLIC_MAX_PEOPLE} 人派工照常，但辦公室畫面不會顯示。要在搬家前由老闆決定：調高上限（版面要能排 15 人），或接受。")
    L += ["", "## 對話紀錄（~/.claude/projects）：不搬，用 session id 接回", "",
          f"對話紀錄留在原地（`{s['projects_root']}`）。新資料夾用 `claude --resume <id>` 就能接回舊對話（已實測：換資料夾後用 id 還找得到）。", "",
          "| 誰 | 現在的 session id | 對話檔數 | 大小 | 最後一次 | 接回去 |", "|---|---|---:|---:|---|---|"]
    j = s["gm"] or {}
    jf = j.get("jsonl_files") or []
    if j.get("current_session_id"):
        fi = j.get("found_in")
        sz = os.path.getsize(os.path.join(fi, j["current_session_id"] + ".jsonl")) if fi else 0
        L.append(f"| 總經理（tmux） | `{j['current_session_id']}` | {1 if fi else 0} | {human(sz) if fi else '找不到'} | {('在 `' + os.path.basename(fi) + '`') if fi else '—'} | `cd {to}/workspace && claude --resume {j['current_session_id']}` |")
    if jf:
        L.append(f"| 總經理（Desktop） | 見 plan.json | {len(jf)} | {human(sum(f['size'] for f in jf))} | {max(f['last'] for f in jf)} | `cd {to}/workspace && claude --resume <id>` |")
    for d, v in s["depts"].items():
        fs = v["jsonl_files"]
        sid = v["current_session_id"]
        L.append(f"| `{d}` | {('`' + sid + '`') if sid else '（沒有 .session-id）'} | {len(fs)} | {human(sum(f['size'] for f in fs))} | {max((f['last'] for f in fs), default='—')} | {f'`cd {to}/agents/{d} && claude --resume {sid}`' if sid else '用 plan.json 裡 jsonl_files 的 id'} |")
    if plan.get("notes"):
        L += ["", "## 不在來源資料夾裡的（這支工具不碰）", ""] + [f"- {x}" for x in plan["notes"]]
    L += ["", f"- `runtime/previous-sessions.txt` 裡的舊 session：{len(s['previous'])} 個（id 在 plan.json 的 sessions.previous）。", "",
          "## 接下來", "", f"1. 老闆看過這份清單、說好之後，另外派工執行 `--apply --plan <這份 plan.json>`（只照這份清單複製，不刪、不搬來源；要搬的檔或規則檔變了就會停下來）。apply 也會幫 {len(dept_ids(plan))} 個部門放好新版 `.claude/settings.json`（接 tool-guard）和 `.claude/skills` 連結。", "2. `--apply` 之後跑 `--verify`：每個檔案的 SHA-256 都要一致；總經理和每個部門的 settings.json 都接了 tool-guard；blocked-domains.txt 有網域，而且模擬的 curl 會被擋下（不會真的連線）。全部打勾才算搬完。**不要用真的連線去試封鎖網域。**", "3. 人工合併上面「要人工合併的」幾項（settings 的 deny 規則一定要帶）。", ""]
    with open(os.path.join(out, "plan.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(L))
    with open(os.path.join(out, "plan.json"), "w", encoding="utf-8") as f:
        json.dump(plan, f, ensure_ascii=False, indent=1)
    return tot


# ---------- apply／verify ----------
def diff_plans(approved, current):
    """核准的清單 vs 現在重新算的：會搬的項目有沒有新增、刪除、雜湊或目的地改變；回傳差異的文字（空的＝一樣）"""
    MOVE = ("copy", "legacy", "manual")   # review-B2 G4：不搬的（skip、refused、只算數量的 .git、backups）變了不影響搬家
    key = lambda P: {e["src"]: (e["action"], e.get("dst"), e.get("sha256"), e["size"]) for e in P["entries"] if e["action"] in MOVE}
    a, c = key(approved), key(current)
    out = [f"新增：{k}" for k in sorted(c.keys() - a.keys())] + [f"不見了：{k}" for k in sorted(a.keys() - c.keys())]
    out += [f"{'內容改變' if a[k][2] != c[k][2] or a[k][3] != c[k][3] else '規則改變'}：{k}" for k in sorted(a.keys() & c.keys()) if a[k] != c[k]]
    return out


def apply(plan, out, current):
    src, dst = plan["from"], plan["to"]
    diffs = diff_plans(plan, current)
    if diffs:
        raise Stop(f"來源跟核准的清單不一樣（{len(diffs)} 處）：\n  " + "\n  ".join(diffs[:20]) + ("\n  …" if len(diffs) > 20 else "") + "\n重新乾跑、重新給老闆看過，再用新的 plan.json apply")
    if not os.path.isdir(os.path.join(dst, ".git")):
        raise Stop("目的地不是 git repo：沒辦法確認個資不會進 git，停下來")
    E = [e for e in plan["entries"] if e.get("dst") and not e["src"].endswith("/")]
    if any(e["action"] == "unmatched" for e in plan["entries"]):
        raise Stop("有檔案沒有對應的規則：先補 migrate-map.json")
    gen = os.path.join(out, "team.generated.json")
    os.makedirs(out, exist_ok=True)
    with open(gen, "w", encoding="utf-8") as f:
        json.dump(plan["team"], f, ensure_ascii=False, indent=2); f.write("\n")
    E.append({"src": None, "abs": gen, "dst": "team.json", "action": "generated", "sha256": sha256(gen), "size": os.path.getsize(gen)})
    # review-B2 G2：搬過去的部門要接上新版內建的 tool-guard（舊的 .claude 只搬到 legacy）。用新家自己的部門範本 settings.json
    tpl = os.path.join(dst, "agents", "_template", ".claude", "settings.json")
    depts = dept_ids(plan)
    for d in (depts if os.path.isfile(tpl) else []):
        E.append({"src": None, "abs": tpl, "dst": f"agents/{d}/.claude/settings.json", "action": "generated", "sha256": sha256(tpl), "size": os.path.getsize(tpl)})
    root = os.path.realpath(dst)
    outside = [e["dst"] for e in E if not os.path.realpath(os.path.join(dst, e["dst"])).startswith(root + os.sep)]   # review-B1 F6：symlink 不能把檔案帶到新資料夾外面
    if outside:
        raise Stop(f"有 {len(outside)} 個目的地的真實路徑不在新資料夾裡（例如 {outside[0]}，可能經過 symlink）：停下來")
    bad, _ = ignore_check(dst, [e["dst"] for e in E])
    if bad:
        raise Stop(f"有 {len(bad)} 個目的地檔案不會被 git 忽略（例如 {bad[0]}）：個資可能進 git，停下來")
    if depts and not os.path.isfile(tpl):
        raise Stop("新家沒有 agents/_template/.claude/settings.json：沒辦法幫部門接上 tool-guard，停下來")
    conflicts = []
    for e in E:
        t = os.path.join(dst, e["dst"])
        if os.path.exists(t) and sha256(t) != e["sha256"]:
            root_, ext = os.path.splitext(t)
            example = root_ + ".example" + ext
            if not (os.path.exists(example) and sha256(example) == sha256(t)):   # 目的地只是範本（init-local 複製出來、沒改過）才可以蓋過去
                conflicts.append(e["dst"])
    if conflicts:
        raise Stop(f"目的地已經有 {len(conflicts)} 個內容不同的檔案（例如 {conflicts[0]}）：不覆蓋，停下來")
    manifest = []
    for e in E:
        s = e.get("abs") or os.path.join(src, e["src"])
        t = os.path.join(dst, e["dst"])
        if sha256(s) != e["sha256"]:
            raise Stop(f"來源跟核准的清單不一樣：{e['src']}（重新乾跑一次）")
        os.makedirs(os.path.dirname(t), exist_ok=True)
        shutil.copy2(s, t)
        h = sha256(t)
        if h != e["sha256"]:
            raise Stop(f"複製後雜湊不一致：{e['dst']}")
        manifest.append({"src": e["src"] or os.path.relpath(s, dst), "dst": e["dst"], "size": e["size"], "sha256": h, "action": e["action"]})
    for d in depts:   # .claude/skills 連結（跟部門範本一樣指到 repo 的 skills/）
        link = os.path.join(dst, "agents", d, ".claude", "skills")
        if not os.path.lexists(link):
            os.symlink(os.path.join("..", "..", "..", "skills"), link)
        manifest.append({"src": None, "dst": f"agents/{d}/.claude/skills", "size": 0, "sha256": None, "action": "symlink", "link": os.readlink(link)})
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"from": src, "to": dst, "depts": depts, "plan_generated_at": plan["generated_at"], "applied_at": datetime.now().astimezone().isoformat(timespec="seconds"), "files": manifest}, f, ensure_ascii=False, indent=1)
    return len(manifest)


def dept_ids(plan):
    """搬過去的部門 id：會複製到 agents/<id>/ 的（範本和現成的 CTO 不算）"""
    return sorted({e["dst"].split("/")[1] for e in plan["entries"] if e.get("dst", "").startswith("agents/") and e["action"] == "copy" and e["dst"].split("/")[1] not in ("_template", "cto")})


def guard_checks(dst, depts):
    """review-B2 G2：tool-guard 有沒有真的接上、封鎖清單有沒有生效。用模擬的工具呼叫檢查（不連網），不印出網域"""
    out = []
    for where in ["workspace"] + [f"agents/{d}" for d in depts]:
        try:
            with open(os.path.join(dst, where, ".claude", "settings.json"), encoding="utf-8") as f:
                cmds = [h.get("command", "") for g in json.load(f).get("hooks", {}).get("PreToolUse", []) for h in g.get("hooks", [])]
            out.append((f"{where}：PreToolUse 接了 tool-guard", any("tool-guard.py" in c for c in cmds)))
        except (OSError, ValueError):
            out.append((f"{where}：PreToolUse 接了 tool-guard（沒有 .claude/settings.json）", False))
    lst = os.path.join(dst, "blocked-domains.txt")
    try:
        doms = [l.split("#")[0].strip() for l in open(lst, encoding="utf-8") if l.split("#")[0].strip()]
    except OSError:
        doms = []
    out.append((f"blocked-domains.txt 有 {len(doms)} 個網域", bool(doms)))
    if doms:
        call = json.dumps({"tool_name": "Bash", "tool_input": {"command": f"curl -sI https://{doms[0]}/"}})
        r = subprocess.run([sys.executable, os.path.join(dst, "scripts", "tool-guard.py")], input=call, capture_output=True, text=True)
        out.append(("模擬的 curl 封鎖網域會被 tool-guard 擋下（exit 2，沒有真的連線）", r.returncode == 2))
    return out


def verify(dst, out):
    with open(os.path.join(out, "manifest.json"), encoding="utf-8") as f:
        man = json.load(f)
    bad = []
    for e in man["files"]:
        t = os.path.join(dst, e["dst"])
        if e["action"] == "symlink":
            if not os.path.islink(t) or os.readlink(t) != e["link"]:
                bad.append(e["dst"])
        elif not os.path.exists(t) or sha256(t) != e["sha256"]:
            bad.append(e["dst"])
    return man["files"], bad, guard_checks(dst, man.get("depts", []))


def main(argv=None):
    p = argparse.ArgumentParser(description="從舊版搬資料到 agent-office 的副本（預設乾跑）")
    p.add_argument("--from", dest="src", required=True)
    p.add_argument("--to", dest="dst", required=True)
    p.add_argument("--map", default=os.path.join(HERE, "migrate-map.json"))
    p.add_argument("--out", required=True, help="清單、manifest 寫在哪（不能在來源裡；乾跑時也不能在目的地裡）")
    p.add_argument("--projects", default=os.path.expanduser("~/.claude/projects"), help="Claude 的對話紀錄資料夾（只讀檔名和大小）")
    p.add_argument("--plan", help="--apply 用：老闆看過、核准的 plan.json")
    p.add_argument("--home", help="新家的路徑（只用在清單裡的指令和「要換成的路徑」；預設＝--to）")
    g = p.add_mutually_exclusive_group()
    g.add_argument("--dry-run", action="store_true")
    g.add_argument("--apply", action="store_true")
    g.add_argument("--verify", action="store_true")
    a = p.parse_args(argv)
    src, dst = os.path.realpath(os.path.expanduser(a.src)), os.path.realpath(os.path.expanduser(a.dst))
    out = os.path.realpath(a.out)
    if src == dst or dst.startswith(src + os.sep) or src.startswith(dst + os.sep):
        raise Stop("來源和目的地不能是同一個資料夾，也不能互相包含")
    if out == src or out.startswith(src + os.sep):
        raise Stop("清單不能寫進來源資料夾（來源只讀）")
    if not a.apply and not a.verify and (out == dst or out.startswith(dst + os.sep)):
        raise Stop("乾跑不寫目的地：--out 要放在新資料夾以外")
    if a.verify:
        files, bad, checks = verify(dst, out)
        print(f"verify：{len(files)} 個檔案，不一致 {len(bad)} 個" + (f"（例如 {bad[0]}）" if bad else ""))
        for name, good in checks:
            print(f"  {'✓' if good else '✗'} {name}")
        return 1 if bad or not all(g for _, g in checks) else 0
    mapf = os.path.realpath(a.map)
    if a.apply:
        if not a.plan:
            raise Stop("--apply 一定要給 --plan <老闆看過的 plan.json>：只照核准的清單搬")
        with open(a.plan, encoding="utf-8") as f:
            approved = json.load(f)
        if os.path.realpath(approved.get("from", "")) != src or os.path.realpath(approved.get("to", "")) != dst:
            raise Stop(f"核准的清單是 {approved.get('from')} → {approved.get('to')}，跟這次的來源、目的地不一樣")
        if approved.get("map_sha256") != sha256(mapf):
            raise Stop("規則檔（migrate-map.json）在乾跑之後改過了：重新乾跑、重新給老闆看")
        current = build_plan(src, dst, mapf, os.path.realpath(a.projects), approved.get("home"))
        n = apply(approved, out, current)
        print(f"apply：照核准的清單複製了 {n} 個檔，雜湊全部一致；manifest：{os.path.join(out, 'manifest.json')}")
        return 0
    plan = build_plan(src, dst, mapf, os.path.realpath(a.projects), os.path.realpath(os.path.expanduser(a.home)) if a.home else None)
    tot = write_plan(plan, out)
    print(f"清單：{os.path.join(out, 'plan.md')}")
    for k, (n, s) in tot.items():
        print(f"  {k}: {n:,} 個檔，{human(s)}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Stop as e:
        sys.stderr.write("migrate：" + str(e) + "\n")
        sys.exit(2)
