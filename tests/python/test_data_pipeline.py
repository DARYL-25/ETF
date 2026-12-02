"""Data pipeline tests without network access: provenance, snapshots, bond classification, N-PORT parsing,
and the refresh report's judgements. Run: python3 -m unittest discover -s tests/python"""
import gzip, importlib, io, os, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/universe"))
sys.path.insert(0, str(ROOT / "scripts/ops"))


def merge_rules():
    src = (ROOT / "scripts/universe/merge.py").read_text()
    ns = {}
    exec(src[: src.index("issuers = {")], ns)  # the classification rules only, not the file merge
    return ns["asset_class"]


class Provenance(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.cwd = os.getcwd(); os.chdir(self.tmp.name)
        os.makedirs("data/holdings")
        import provenance; self.p = importlib.reload(provenance)

    def tearDown(self):
        os.chdir(self.cwd); self.tmp.cleanup()

    def test_status(self):
        today = self.p.RUN_AT.date().isoformat()
        self.assertEqual(self.p.status_for(today, "daily"), "official_daily")
        self.assertEqual(self.p.status_for("2020-01-31", "daily"), "official_delayed")
        self.assertEqual(self.p.status_for(today, "quarterly"), "official_delayed")
        self.assertEqual(self.p.status_for("", "daily"), "official_delayed")

    def test_content_hash_ignores_row_order(self):
        a = [["X", "AAPL", 5.0], ["X", "MSFT", 4.0]]
        self.assertEqual(self.p.content_sha(a), self.p.content_sha(list(reversed(a))))
        self.assertNotEqual(self.p.content_sha(a), self.p.content_sha([["X", "AAPL", 5.1], ["X", "MSFT", 4.0]]))

    def test_snapshots_are_append_only_and_idempotent(self):
        summary = {"F1": {"as_of": "2026-11-27", "source": "Test", "data_status": "official_daily"}}
        holdings = {"F1": [{"holding_key": "A", "weight": 50}, {"holding_key": "B", "weight": 50}]}
        self.assertEqual(self.p.append_snapshots(summary, holdings), ["F1"])
        self.assertEqual(self.p.append_snapshots(summary, holdings), [])  # same run twice: nothing new
        holdings2 = {"F1": [{"holding_key": "A", "weight": 60}, {"holding_key": "B", "weight": 40}]}
        summary2 = {"F1": {**summary["F1"], "as_of": "2026-11-30"}}
        self.assertEqual(self.p.append_snapshots(summary2, holdings2), ["F1"])
        rows = gzip.open(self.p.INDEX, "rt").read().strip().splitlines()
        self.assertEqual(len(rows), 3)  # header + two snapshots: the first is kept, not replaced

    def test_raw_store_hashes_files(self):
        store = self.p.RawStore()
        digest = store.keep("https://example.test/f.csv", b"a,b\n1,2\n")
        self.assertEqual(len(digest), 64)
        self.assertEqual(store.by_url["https://example.test/f.csv"], digest)


class BondClassification(unittest.TestCase):
    def test_bond_names(self):
        ac = merge_rules()
        for name in ["iShares iBonds Oct 2030 Term TIPS ETF", "JPMorgan Mortgage-Backed Securities ETF", "Invesco Senior Loan ETF",
                     "iShares Euro AAA CLO Active UCITS ETF", "Amundi Euro Corporates UCITS ETF", "Xtrackers II EUR Overnight Rate Swap",
                     "iShsII-US Aggregate Bd U.ETF Reg.Shares EUR (Acc) Hdgd oN", "Lyxor BTP Monthly -1x Inverse", "Vanguard Total Treasury ETF"]:
            self.assertIn(ac(name), ("fixed_income", "money_market"), name)

    def test_not_bonds(self):
        ac = merge_rules()
        for name in ["Vanguard Australian Shares High Yield ETF", "Return Stacked Global Stocks & Bonds ETF", "Invesco High Yield Equity Dividend Achievers ETF",
                     "7RCC Spot Bitcoin and Carbon Credit Futures ETF", "iShares Core MSCI World UCITS ETF"]:
            self.assertNotEqual(ac(name), "fixed_income", name)


class NportParsing(unittest.TestCase):
    XML = b'''<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><headerData><filerInfo><seriesClassInfo><seriesId>S000004310</seriesId></seriesClassInfo></filerInfo></headerData>
<formData><genInfo><seriesId>S000004310</seriesId><repPdDate>2026-09-30</repPdDate></genInfo><fundInfo><netAssets>1000.5</netAssets></fundInfo><invstOrSecs>
<invstOrSec><name>US Treasury N/B</name><title>T 4 1/4 11/15/34</title><pctVal>2.5</pctVal><assetCat>DBT</assetCat><issuerCat>UST</issuerCat><invCountry>US</invCountry></invstOrSec>
<invstOrSec><name>N/A</name><title>FNMA pool</title><pctVal>1.0</pctVal><assetCat>ABS-MBS</assetCat><issuerConditional issuerCat="OTHER" desc="x"/><invCountry>US</invCountry></invstOrSec>
</invstOrSecs></formData></edgarSubmission>'''

    def test_parse_and_bond_types(self):
        src = (ROOT / "scripts/universe/nport_live.py").read_text()
        ns = {}
        exec("import io, re\nimport xml.etree.ElementTree as ET\n" + src[src.index("def local(tag)"): src.index("# 3-4.")], ns)
        rep = ns["parse"](self.XML)
        self.assertEqual((rep["series"], rep["date"], rep["net_assets"]), ("S000004310", "2026-09-30", 1000.5))
        from nport_common import fund_rows
        rows, n, covered = fund_rows("K", rep["positions"])
        self.assertEqual({r[2]: r[5] for r in rows}, {"US Treasury N/B": "Government bonds", "FNMA pool": "Securitised"})


class ReportJudgement(unittest.TestCase):
    def test_judge(self):
        import refresh_report as r
        self.assertEqual(r.judge({"ok": True, "rows": 10})[0], "ok")
        self.assertEqual(r.judge({"ok": False, "error": "HTTPError 403"})[0], "failed")
        self.assertEqual(r.judge({"ok": 100, "failed": 2})[0], "ok")         # a couple of closed funds is normal
        self.assertEqual(r.judge({"ok": 50, "failed": 40})[0], "partial")
        self.assertEqual(r.judge({"ok": 0, "failed": 15})[0], "failed")

    def test_hint_uses_the_last_error(self):
        import refresh_report as r
        self.assertIn("column", r.hint(["india: HTTP Error 403: Forbidden", "KeyError: 'ticker'"]))


if __name__ == "__main__":
    unittest.main()
