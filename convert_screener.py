r"""Convert the daily NEPSE stock-screener Excel export into screener_public.json and save a compact daily snapshot.

Usage (Windows):
    python convert_screener.py "C:\path\screener.xlsx"
    python convert_screener.py "C:\path\screener.xlsx" 2026-11-26      <- only if the data is for another day

What it writes (next to this script, which sits next to nepse_news_hub.py):
    screener_public.json                 the data the website shows
    history\screener_YYYY-MM-DD.json     a small copy (15 columns) used for the Breadth trend. One file per day.
                                         It is skipped when the prices are identical to the previous snapshot
                                         (market closed / holiday) so a closed day does not create a fake data point.
"""
import json
import math
import re
import sys
from datetime import datetime
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
HISTORY_DIR = HERE / "history"
# columns kept in the daily snapshot (enough for breadth and RS history; keeps the repository small)
HISTORY_COLS = ["Company", "LTP", "% Change", "1M", "3M", "6M", "1Y", "% Below 52 Wk H", "% Above 52 Wk L",
                "SMA20", "SMA50", "EMA20", "EMA50", "MACD", "RSI"]


def find_header_row(path):
    """The export has a title block above the table; find the row that contains 'Company'."""
    raw = pd.read_excel(path, header=None, nrows=40)
    for i in range(len(raw)):
        if raw.iloc[i].astype(str).str.strip().eq("Company").any():
            return i
    raise ValueError("Could not find a header row containing 'Company'")


def clean(v):
    if v is None:
        return None
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if hasattr(v, "item"):                      # numpy scalar -> python
        v = v.item()
    if isinstance(v, float) and not math.isfinite(v):
        return None
    return v


def _norm(c):
    c = re.sub(r"\s+", " ", str(c)).strip()
    return "LTP" if c == "Close" else c


def archive_snapshot(data, history_dir=HISTORY_DIR):
    """Save history/screener_<date>.json (compact). Returns a short message."""
    date = data.get("date", "")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", date):
        return "Archive skipped: bad date."
    cols = [_norm(c) for c in data["cols"]]
    keep = [c for c in HISTORY_COLS if c in cols]
    if "Company" not in keep or "LTP" not in keep:
        return "Archive skipped: Company/Close columns not found."
    idx = [cols.index(c) for c in keep]
    rows = []
    for r in data["rows"]:
        company, ltp = r[cols.index("Company")], r[cols.index("LTP")]
        if isinstance(company, str) and company.strip() and isinstance(ltp, (int, float)):
            rows.append([r[i] for i in idx])
    if not rows:
        return "Archive skipped: no priced rows."
    history_dir.mkdir(exist_ok=True)
    # identical prices to the latest earlier snapshot -> market was closed; do not archive a duplicate day
    prev = sorted(f for f in history_dir.glob("screener_*.json") if f.stem[9:] < date)
    if prev:
        try:
            p = json.loads(prev[-1].read_text(encoding="utf-8"))
            pm = {x[0]: x[p["cols"].index("LTP")] for x in p["rows"]}
            cm = {x[0]: x[keep.index("LTP")] for x in rows}
            if pm == cm:
                return f"Archive skipped: prices are identical to {prev[-1].stem[9:]} (market closed or data not refreshed)."
        except Exception:
            pass
    out = history_dir / f"screener_{date}.json"
    out.write_text(json.dumps({"date": date, "cols": keep, "rows": rows}, ensure_ascii=False, allow_nan=False,
                              separators=(",", ":")), encoding="utf-8")
    return f"Archived {out.name} ({len(rows)} companies, {out.stat().st_size // 1024} KB)."


def convert(excel_file, out_file=HERE / "screener_public.json", date=None):
    df = pd.read_excel(excel_file, header=find_header_row(excel_file))
    df = df.dropna(how="all")
    for col in df.columns:                      # numeric where possible, text columns stay text
        try:
            df[col] = pd.to_numeric(df[col])
        except (ValueError, TypeError):
            pass
    rows = [[clean(v) for v in row] for row in df.astype(object).values.tolist()]
    # drop the 'Average' row and the 'Printed/Exported by <email>' footer so no personal data is published
    ci = list(df.columns).index("Company")
    rows = [r for r in rows
            if isinstance(r[ci], str) and r[ci].strip()
            and r[ci].strip().lower() != "average"
            and not r[ci].lower().startswith(("printed", "exported"))]
    date = date or datetime.now().strftime("%Y-%m-%d")
    data = {"date": date, "cols": [str(c) for c in df.columns], "rows": rows}
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, allow_nan=False)
    print(f"Successfully generated {Path(out_file).name} ({len(rows)} companies, {len(df.columns)} columns, date {date})")
    if datetime.strptime(date, "%Y-%m-%d").weekday() >= 5:
        print("NOTE: this date is a Saturday or Sunday. If the data is for a trading day, run again with the date, e.g. ... 2026-11-26")
    print(archive_snapshot(data))
    return data


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        print('Usage: python convert_screener.py "<path_to_excel_file>" [YYYY-MM-DD]')
        sys.exit(2)
    when = None
    if len(args) > 1:
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", args[1]):
            print("Error: the second value must be a date like 2026-11-26")
            sys.exit(2)
        when = args[1]
    try:
        convert(args[0], date=when)
    except Exception as e:
        print(f"Error: {e}")
        sys.exit(1)
