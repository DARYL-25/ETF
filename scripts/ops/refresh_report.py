#!/usr/bin/env python3
"""The data refresh report: what refreshed, what failed and why, and what is stale.

Reads, without calling any AI model:
  - every data workflow's latest run on GitHub Actions (result, failed steps, and the error lines of its log),
  - the report file each job writes (per-source results and errors),
  - data/sources.json (expected cadence and staleness limits per source), and the dates inside the data.

Writes data/runs/latest.md and latest.json, appends one line per source and job to data/runs/log.csv.gz
(the ingestion log; loaded into the data_update_logs table), adds the report to the job summary, and posts it
as a comment on the "Data refresh reports" issue, so GitHub notifies the owner by email and on the GitHub app.

Env: GITHUB_TOKEN, GITHUB_REPOSITORY (set by Actions). REPORT_POST=0 skips the issue comment. FAILED_RUN_ID
narrows the report to one failed run (sent right after a failure)."""
import csv, datetime as dt, gzip, io, json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(".")
OUT = ROOT / "data/runs"
NOW = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
TODAY = NOW.date()
REPO = os.environ.get("GITHUB_REPOSITORY", "DARYL-25/ETF")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
API = f"https://api.github.com/repos/{REPO}"
ISSUE_TITLE = "Data refresh reports"
LABEL = "data-report"


# ---------- GitHub ----------
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None


def gh(path, method="GET", body=None, raw=False):
    url = path if path.startswith("http") else API + path
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", **({"Authorization": f"Bearer {TOKEN}"} if TOKEN else {})})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=60) as r:
            data = r.read()
    except urllib.error.HTTPError as e:
        if e.code in (301, 302, 303, 307) and e.headers.get("Location"):  # job logs live on a signed URL: fetch it without our token
            with urllib.request.urlopen(e.headers["Location"], timeout=60) as r2: data = r2.read()
        else: raise
    return data if raw else json.loads(data or b"null")


NOISE = re.compile(r"DeprecationWarning|deprecated|Node\.js 20|git version|hint:|::group::|Temporarily overriding|safe\.directory|url\.parse", re.I)
SIGNAL = re.compile(r"(Error|Exception|Traceback|FATAL|fatal:|Forbidden|refused|timed out|rejected|No such file|exit code [1-9]|HTTP Error \d+|KeyError|ValueError|not available)", re.I)


def failure_reason(run):
    """Failed steps of a run and the error lines of their log."""
    steps, lines = [], []
    try:
        for job in gh(f"/actions/runs/{run['id']}/jobs").get("jobs", []):
            bad = [s["name"] for s in job.get("steps", []) if s.get("conclusion") == "failure"]
            if not bad and job.get("conclusion") != "failure": continue
            steps += bad
            log = gh(f"/actions/jobs/{job['id']}/logs", raw=True).decode("utf-8", "replace").splitlines()
            for l in log:
                l = re.sub(r"^\S+Z ", "", l).strip()
                if SIGNAL.search(l) and not NOISE.search(l) and l not in lines: lines.append(l[:220])
    except Exception as e:
        lines.append(f"(could not read the log: {type(e).__name__}: {e})"[:200])
    # The lines just before the failure explain it best.
    return steps, lines[-6:]


def latest_runs(workflows):
    out = []
    for w in workflows:
        row = {"workflow": w["name"], "file": w["file"], "every_days": w.get("every_days")}
        try:
            runs = gh(f"/actions/workflows/{w['file']}/runs?per_page=10&branch=main").get("workflow_runs", [])
        except Exception as e:
            row.update(result="unknown", detail=f"Could not list runs: {e}"[:160]); out.append(row); continue
        done = [r for r in runs if r.get("status") == "completed"]
        if not done:
            row.update(result="never ran" if not runs else "running"); out.append(row); continue
        r = done[0]
        started = dt.datetime.fromisoformat(r["run_started_at"].replace("Z", "+00:00"))
        row.update(result=r["conclusion"], started=started.isoformat(), url=r["html_url"], id=r["id"], event=r["event"],
                   age_days=round((NOW - started).total_seconds() / 86400, 1))
        if r["conclusion"] not in ("success", "skipped"):
            row["failed_steps"], row["errors"] = failure_reason(r)
        else:
            # A job can succeed while a step marked "continue on error" failed (the archive upload, for example).
            try:
                soft = [s["name"] for j in gh(f"/actions/runs/{r['id']}/jobs").get("jobs", []) for s in j.get("steps", []) if s.get("conclusion") == "failure"]
                if soft: row["soft_failures"] = soft
            except Exception: pass
        every = w.get("every_days")
        if every:
            grace = every + (2.5 if w.get("weekdays_only") else 1.5)
            if row["age_days"] > grace: row["overdue"] = True
        out.append(row)
    return out


# ---------- the jobs' own reports ----------
def load(path):
    try: return json.loads((ROOT / path).read_text())
    except Exception: return None


def git_date(path):
    try:
        d = subprocess.run(["git", "log", "-1", "--format=%cs", "--", path], capture_output=True, text=True, timeout=30).stdout.strip()
        return dt.date.fromisoformat(d) if d else None
    except Exception: return None


def as_date(v):
    try: return dt.date.fromisoformat(str(v)[:10])
    except Exception: return None


def judge(entry):
    """Status and reason from one source's entry in a job report."""
    if not isinstance(entry, dict): return ("ok", "", str(entry)[:80]) if entry not in (None, "") else ("unknown", "", "")
    errs = entry.get("errors") or []
    reason = entry.get("error") or ("; ".join(str(e) for e in errs[:3]) if errs else "")
    if "ok" in entry and isinstance(entry["ok"], bool):
        count = entry.get("rows", entry.get("points", entry.get("result", entry.get("currencies", ""))))
        return ("ok" if entry["ok"] else "failed", reason, f"{count} rows" if isinstance(count, int) else "")
    ok, failed = entry.get("ok"), entry.get("failed")
    if isinstance(ok, int) and isinstance(failed, int):
        # A few funds failing (closed funds, moved files) is normal: partial only above 10% or 3 funds.
        status = "ok" if failed <= max(3, 0.1 * (ok + failed)) and ok > 0 else "partial" if ok > 0 else "failed"
        return status, reason if status != "ok" else "", f"{ok} funds read, {failed} failed"
    return "ok", reason, ""


def holdings_dates():
    """Newest and oldest effective date of the holdings we hold, per source."""
    out = {}
    for f in ("summary.csv.gz", "sec_summary.csv.gz"):
        p = ROOT / "data/holdings" / f
        if not p.exists(): continue
        for r in csv.DictReader(gzip.open(p, "rt", encoding="utf-8")):
            d = as_date(r.get("as_of"))
            if not d: continue
            s = out.setdefault(r["source"], {"funds": 0, "newest": d, "oldest": d})
            s["funds"] += 1; s["newest"] = max(s["newest"], d); s["oldest"] = min(s["oldest"], d)
    return out


def check_sources(cfg):
    dates = holdings_dates()
    rows = []
    for s in cfg["sources"]:
        row = {"source": s["name"], "id": s["id"], "gives": s.get("gives", ""), "rights": s.get("rights", "")}
        if s.get("status") == "blocked":
            row.update(status="blocked", reason=s.get("blocked_reason", "")); rows.append(row); continue
        rep = load(s["report"]) if s.get("report") else None
        entry = rep.get(s["report_key"]) if (rep and s.get("report_key")) else None
        status, reason, detail = judge(entry) if entry is not None else ("ok", "", "")
        # When was it last refreshed: the report's date, or the last commit of its data file.
        ran = as_date((entry or {}).get("on") if isinstance(entry, dict) else None) or as_date((rep or {}).get("on")) or (git_date(s["data_file"]) if s.get("data_file") else None) or (git_date(s["report"]) if s.get("report") else None)
        row["refreshed"] = ran.isoformat() if ran else ""
        if entry is None and rep is not None and s.get("report_key"):
            status, reason = "unknown", "The job's report has no entry for this source (it was not run)."
        if ran and s.get("max_age_days") is not None and (TODAY - ran).days > s["max_age_days"] and status in ("ok", "partial", "unknown"):
            status, reason = "stale", f"Last refreshed {(TODAY - ran).days} days ago; expected within {s['max_age_days']}." + (f" {reason}" if reason else "")
        hs = dates.get(s.get("holdings_source") or ("SEC N-PORT" if s["id"] == "sec-nport-filings" else ""))
        if hs:
            detail = (detail + "; " if detail else "") + f"{hs['funds']} funds, positions dated {hs['oldest']:%d %b} to {hs['newest']:%d %b %Y}"
            if s.get("data_max_age_days") and (TODAY - hs["newest"]).days > s["data_max_age_days"] and status == "ok":
                status, reason = "stale", f"Newest positions are {(TODAY - hs['newest']).days} days old; expected within {s['data_max_age_days']}."
        if status == "partial" and s.get("expected_failures"):
            status, reason, detail = "ok", "", f"{detail}. {s['expected_failures']}"
        row.update(status=status, reason=str(reason)[:300], detail=detail)
        rows.append(row)
    return rows


# ---------- output ----------
FIX = {
    "Forbidden": "The source refused our requests (HTTP 403). It may block cloud servers or need a different day; it is retried on the next run.",
    "Connection reset": "The source dropped the connection. Usually temporary; retried on the next run.",
    "timed out": "The source did not answer in time. Usually temporary.",
    "ECIRCUITBREAKER": "The database is not responding and Supabase's connection pooler has stopped trying. If this repeats, restart the database in Supabase (Project Settings, General, Restart project): the website is down too.",
    "connection to database not available": "The database did not answer. If this happens two runs in a row, restart it in Supabase (Project Settings, General, Restart project): the website is likely down too.",
    "lock timeout": "The database was busy serving the website, so the load stopped rather than make visitors wait. It runs again with the next job.",
    "KeyError": "A file changed shape or a column is missing: the script needs a fix.",
    "404": "The file or page was not found at its address: the source moved it or the fund closed.",
}


def hint(lines):
    """The explanation for the last recognisable error line: the one closest to the failure."""
    for line in reversed(lines if isinstance(lines, list) else [lines or ""]):
        for k, v in FIX.items():
            if k.lower() in line.lower(): return v
    return ""


def fmt_day(iso):
    d = as_date(iso)
    return f"{d:%a %d %b}" if d else "—"


def site_health():
    """Whether the website answers and can read its database, when SITE_URL is set (a repository variable)."""
    site = (os.environ.get("SITE_URL") or "").rstrip("/")
    if not site or os.environ.get("REPORT_OFFLINE"): return None
    out = {"site": site}
    for name, path in (("home", "/"), ("database", "/api/v1/health")):
        try:
            with urllib.request.urlopen(urllib.request.Request(site + path, headers={"User-Agent": "etf-refresh-report"}), timeout=60) as r:
                out[name] = r.status
        except urllib.error.HTTPError as e: out[name] = e.code
        except Exception as e: out[name] = f"{type(e).__name__}"
    out["ok"] = out.get("home") == 200 and out.get("database") == 200
    return out


def render(jobs, sources, site=None):
    problems = [j for j in jobs if j.get("result") not in ("success", "skipped", "never ran", "running") or j.get("overdue") or j.get("soft_failures")]
    bad_src = [s for s in sources if s["status"] in ("failed", "stale", "partial", "unknown")]
    title = f"Data refresh report, {NOW:%d %b %Y %H:%M} UTC"
    head = "All jobs and sources refreshed as expected." if not problems and not bad_src else f"{len(problems)} job(s) and {len(bad_src)} source(s) need attention."
    if site and not site["ok"]: head = "THE WEBSITE IS DOWN. " + head
    L = [f"## {title}", "", f"**{head}**", ""]
    if site:
        L += [f"Website: {'up' if site['ok'] else 'DOWN'} (home page HTTP {site.get('home')}, database check HTTP {site.get('database')}).", ""]
        if not site["ok"] and site.get("database") != 200:
            L += ["- The site cannot read its database. Restart it in Supabase: Project Settings, General, Restart project.", ""]
    if problems or bad_src:
        L += ["### Needs attention", ""]
        for j in problems:
            what = "overdue" if j.get("overdue") and j.get("result") == "success" else j.get("result")
            L.append(f"- **{j['workflow']}**: {what} on {fmt_day(j.get('started'))}" + (f" ([run]({j['url']}))" if j.get("url") else ""))
            if j.get("overdue"): L.append(f"  - Last run {j['age_days']} days ago; it should run every {j['every_days']} day(s).")
            if j.get("failed_steps"): L.append(f"  - Failed step: {', '.join(j['failed_steps'])}")
            if j.get("soft_failures"): L.append(f"  - Step that failed without stopping the job: {', '.join(j['soft_failures'])}")
            for e in j.get("errors", [])[-3:]: L.append(f"  - `{e}`")
            h = hint(j.get("errors", []))
            if h: L.append(f"  - Why: {h}")
        for s in bad_src:
            L.append(f"- **{s['source']}**: {s['status']}" + (f" (last refreshed {fmt_day(s['refreshed'])})" if s.get("refreshed") else ""))
            if s.get("reason"): L.append(f"  - {s['reason']}")
            h = hint(s.get("reason", ""))
            if h: L.append(f"  - Why: {h}")
        L.append("")
    L += ["### Jobs", "", "| Job | Last run | Result |", "|---|---|---|"]
    for j in jobs:
        res = j.get("result", "?") + (" (overdue)" if j.get("overdue") else "")
        L.append(f"| {j['workflow']} | {fmt_day(j.get('started'))} | " + (f"[{res}]({j['url']})" if j.get("url") else res) + " |")
    L += ["", "### Sources", "", "| Source | Refreshed | Status | Detail |", "|---|---|---|---|"]
    for s in sources:
        if s["status"] == "blocked": continue
        L.append(f"| {s['source']} | {fmt_day(s.get('refreshed'))} | {s['status']} | {(s.get('detail') or '').replace('|', '/')} |")
    q = OUT / "quality.json"
    if q.exists():
        try: qd = json.loads(q.read_text())
        except ValueError: qd = None
        if qd:
            names = {"fee_implausible": "Fee not plausible (units error at source), not shown", "fee_high": "Fee unusually high, check",
                     "synthetic": "Holdings are mostly Treasury bills held against derivatives, split not shown",
                     "ex_us_has_us": "Ex-US fund showing US companies", "us_index_not_us": "US index fund with few US companies",
                     "emerging_has_us": "Emerging markets fund showing US companies", "europe_has_us": "European fund showing US companies",
                     "single_country": "Single-country fund mostly elsewhere", "printed_split_over_100": "Printed split misread (over 100%)"}
            def label(cid):
                return next((v for k, v in names.items() if cid.startswith(k)), cid)
            cov = qd.get("coverage") or {}
            L += ["", "### Data checks", "", f"Funds with holdings: {cov.get('funds', '?')}; country split shown for {cov.get('country_ok', '?')}, "
                  f"sector split for {cov.get('sector_ok', '?')} (the rest state a country or sector for less than half the fund).", "",
                  "| Check | Action | Funds |", "|---|---|---|"]
            merged = {}
            for c in qd.get("counts", []):
                if c["check_id"].startswith("synthetic_sector"): continue  # the same funds as synthetic_country
                k = (label(c["check_id"]), "held back" if c["severity"] == "block" else "warning")
                merged[k] = merged.get(k, 0) + c["n"]
            for (lab, sev), n in merged.items(): L.append(f"| {lab} | {sev} | {n} |")
            ex = [e for e in qd.get("examples", []) if e["severity"] == "block"][:10] + [e for e in qd.get("examples", []) if e["severity"] == "warn"][:5]
            if ex: L += [""] + [f"- {e.get('name') or e['etf_key']}: {e['detail']}" for e in ex]
    blocked = [s for s in sources if s["status"] == "blocked"]
    if blocked:
        L += ["", "### Not collected (by design)", ""] + [f"- {s['source']}: {s['reason']}" for s in blocked]
    L += ["", "_Generated by scripts/ops/refresh_report.py from the jobs' logs and reports. No AI model involved._"]
    return title, "\n".join(L), problems, bad_src


def append_log(jobs, sources, run_url):
    p = OUT / "log.csv.gz"
    old = []
    if p.exists(): old = list(csv.reader(gzip.open(p, "rt", encoding="utf-8")))[1:]
    keep_from = (TODAY - dt.timedelta(days=400)).isoformat()
    old = [r for r in old if r and r[0] >= keep_from]
    new = [[NOW.isoformat(), "job", j["workflow"], j.get("result", ""), "overdue" if j.get("overdue") else "", " | ".join(j.get("errors", []))[:500], j.get("url", "")] for j in jobs]
    new += [[NOW.isoformat(), "source", s["source"], s["status"], s.get("detail", "")[:200], s.get("reason", "")[:500], run_url] for s in sources if s["status"] != "blocked"]
    buf = io.StringIO(); w = csv.writer(buf); w.writerow(["checked_at", "kind", "name", "status", "detail", "reason", "url"]); w.writerows(old + new)
    p.write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), mtime=0))


def post(title, body, alert):
    issues = gh(f"/issues?labels={LABEL}&state=open&per_page=5")
    if issues: number = issues[0]["number"]
    else:
        try: gh("/labels", "POST", {"name": LABEL, "color": "1a8cff", "description": "Automatic data refresh reports"})
        except Exception: pass
        number = gh("/issues", "POST", {"title": ISSUE_TITLE, "labels": [LABEL], "body": "Every data refresh posts its report here as a comment, so GitHub notifies you by email and in the GitHub app. Keep this issue open."})["number"]
    gh(f"/issues/{number}/comments", "POST", {"body": ("⚠️ " if alert else "✅ ") + body})
    return number


def main():
    cfg = json.loads((ROOT / "data/sources.json").read_text())
    workflows = cfg["workflows"]
    if os.environ.get("FAILED_WORKFLOW"):
        workflows = [w for w in workflows if w["name"] == os.environ["FAILED_WORKFLOW"]] or workflows
    jobs = latest_runs(workflows) if TOKEN or os.environ.get("REPORT_OFFLINE") != "1" else []
    sources = [] if os.environ.get("FAILED_WORKFLOW") else check_sources(cfg)
    site = site_health()
    title, body, problems, bad = render(jobs, sources, site)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "latest.md").write_text(body + "\n")
    (OUT / "latest.json").write_text(json.dumps({"checked_at": NOW.isoformat(), "site": site, "jobs": jobs, "sources": sources}, indent=1, default=str))
    run_url = f"https://github.com/{REPO}/actions/runs/{os.environ['GITHUB_RUN_ID']}" if os.environ.get("GITHUB_RUN_ID") else ""
    if not os.environ.get("FAILED_WORKFLOW"): append_log(jobs, sources, run_url)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as fh: fh.write(body + "\n")
    if TOKEN and os.environ.get("REPORT_POST", "1") == "1":
        n = post(title, body, bool(problems or bad or (site and not site["ok"])))
        print(f"Posted to issue #{n}")
    print(body)


if __name__ == "__main__":
    main()
