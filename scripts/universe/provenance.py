"""Provenance for every holdings snapshot (Data Acquisition Blueprint, sections 3.1, 3.2 and 8.3).

Each fund's holdings carry, next to the effective date (as_of):
  published_at  when the source published them, if known (an SEC filing date; issuers rarely say)
  retrieved_at  when we fetched them, UTC
  frequency     how often the source publishes: daily, quarterly, monthly
  data_status   official_daily (a file published each business day, at most 7 days old when read) or
                official_delayed (an official disclosure published with a lag, such as N-PORT). We never
                estimate holdings, so there is no estimated status here; a fund without a file has no snapshot.
  raw_sha256    SHA-256 of the file exactly as downloaded.

Snapshots are immutable: data/holdings/snapshots.csv.gz is an append-only index with one row per fund and
distinct content (effective date + SHA-256 of the normalised rows). Running a job twice adds nothing
(idempotent). The normalised rows of every snapshot, and the raw issuer files when RAW_DIR is set, are attached
to a GitHub Release by the workflow (data-archive tag per run), so earlier compositions stay retrievable.
"""
import csv, datetime as dt, gzip, hashlib, io, os
from pathlib import Path

H = Path("data/holdings")
INDEX = H / "snapshots.csv.gz"
PROV_FIELDS = ["published_at", "retrieved_at", "frequency", "data_status", "raw_sha256"]
INDEX_FIELDS = ["etf_key", "effective_date", "source", "source_url", "published_at", "retrieved_at", "frequency", "data_status",
                "n_rows", "content_sha256", "raw_sha256", "archive"]
RUN_AT = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
RETRIEVED_AT = RUN_AT.isoformat().replace("+00:00", "Z")
ARCHIVE = os.environ.get("ARCHIVE_TAG", "")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class RawStore:
    """Keeps each downloaded file under RAW_DIR, named by its hash, with a manifest of where it came from."""
    def __init__(self):
        self.dir = Path(os.environ["RAW_DIR"]) if os.environ.get("RAW_DIR") else None
        self.by_url = {}
        if self.dir: self.dir.mkdir(parents=True, exist_ok=True)

    def keep(self, url: str, data: bytes) -> str:
        digest = sha256(data)
        self.by_url[url] = digest
        if self.dir:
            path = self.dir / digest
            if not path.exists(): path.write_bytes(gzip.compress(data, mtime=0))
            with open(self.dir / "manifest.tsv", "a", encoding="utf-8") as fh: fh.write(f"{digest}\t{RETRIEVED_AT}\t{url}\n")
        return digest


def status_for(as_of: str, frequency: str) -> str:
    """official_daily only for a source that publishes every business day and a file at most 7 days old."""
    if frequency != "daily" or not as_of: return "official_delayed"
    try: age = (RUN_AT.date() - dt.date.fromisoformat(as_of)).days
    except ValueError: return "official_delayed"
    return "official_daily" if age <= 7 else "official_delayed"


def content_sha(rows) -> str:
    """SHA-256 of a fund's normalised holdings rows, independent of row order."""
    lines = sorted("|".join(str(v) for v in (r if isinstance(r, (list, tuple)) else [r[k] for k in sorted(r)])) for r in rows)
    return sha256("\n".join(lines).encode("utf-8"))


def append_snapshots(summary: dict, holdings: dict) -> list:
    """Adds one index row per fund whose (effective date, content) is new, and writes those snapshots for the
    release archive when SNAPSHOT_DIR is set. Returns the keys added."""
    seen, existing = set(), []
    if INDEX.exists():
        with gzip.open(INDEX, "rt", encoding="utf-8") as fh:
            for r in csv.DictReader(fh):
                existing.append(r); seen.add((r["etf_key"], r["effective_date"], r["content_sha256"]))
    added = []
    for key, s in summary.items():
        rows = holdings.get(key)
        if not rows: continue
        c = content_sha(rows)
        if (key, s.get("as_of", ""), c) in seen: continue
        seen.add((key, s.get("as_of", ""), c))
        added.append({"etf_key": key, "effective_date": s.get("as_of", ""), "source": s.get("source", ""), "source_url": s.get("source_url", ""),
                      "published_at": s.get("published_at", ""), "retrieved_at": s.get("retrieved_at", ""), "frequency": s.get("frequency", ""),
                      "data_status": s.get("data_status", ""), "n_rows": len(rows), "content_sha256": c, "raw_sha256": s.get("raw_sha256", ""), "archive": ARCHIVE})
    if added:
        buf = io.StringIO(); w = csv.DictWriter(buf, INDEX_FIELDS); w.writeheader(); w.writerows(existing + added)
        INDEX.write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), mtime=0))
        keys = {a["etf_key"] for a in added}
        write_snapshot_files({k: summary[k] for k in keys}, {k: holdings[k] for k in keys})
    return [a["etf_key"] for a in added]


def write_snapshot_files(summary: dict, holdings: dict, out_dir: str | None = None) -> None:
    """Writes this run's normalised snapshots for the release archive (SNAPSHOT_DIR), one gzipped CSV per source file."""
    target = out_dir or os.environ.get("SNAPSHOT_DIR")
    if not target: return
    d = Path(target); d.mkdir(parents=True, exist_ok=True)
    for key, rows in holdings.items():
        s = summary.get(key)
        if not s or not rows: continue
        buf = io.StringIO(); w = csv.writer(buf)
        first = rows[0]
        if isinstance(first, dict): w.writerow(list(first)); w.writerows([list(r.values()) for r in rows])
        else: w.writerows(rows)
        name = f"{key.replace('/', '_')}_{s.get('as_of') or 'undated'}.csv.gz"
        (d / name).write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), mtime=0))
