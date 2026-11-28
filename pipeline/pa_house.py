#!/usr/bin/env python3
"""Pennsylvania 2024 U.S. House races: does campaign spending explain what looks unusual?

Run after pa_convert.py and pa_features.py. Writes docs/data/pa-2024-study/house.json, which the
"PA 2024 study" page reads (section "House races and campaign spending").

Campaign spending comes from the FEC candidate summary file for the 2023-2024 cycle (weball24.txt):
total disbursements by each general-election nominee's campaign. Spending is known for a whole
district, not for a precinct, so it is used in two ways:

1. Between districts. How far a House candidate ran ahead of or behind the presidential ticket of
   the same party, in the same precincts (the "candidate effect"), compared with the two campaigns'
   spending and incumbency, across the 16 contested districts.
2. Within districts. The same models as for President (county effects, + precinct history, + now
   spending and incumbency) are fitted to House turnout and vote share, and the precincts that
   survive the standard checks on the "PA 2024 House" tab are tested as before: a precinct is
   explained when its z-score falls below 3 once the extra information is in the model.
"""
import argparse
import csv
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pa_eforensics as pe  # noqa: E402
import pa_study as ps  # noqa: E402
import run_pipeline  # noqa: E402

ROOT = HERE.parent
PA = ROOT / "raw" / "pa-2024"
WEBALL_COLS = ["CAND_ID", "CAND_NAME", "CAND_ICI", "PTY_CD", "CAND_PTY_AFFILIATION", "TTL_RECEIPTS", "TRANS_FROM_AUTH",
               "TTL_DISB", "TRANS_TO_AUTH", "COH_BOP", "COH_COP", "CAND_CONTRIB", "CAND_LOANS", "OTHER_LOANS",
               "CAND_LOAN_REPAY", "OTHER_LOAN_REPAY", "DEBTS_OWED_BY", "TTL_INDIV_CONTRIB", "CAND_OFFICE_ST",
               "CAND_OFFICE_DISTRICT", "SPEC_ELECTION", "PRIM_ELECTION", "RUN_ELECTION", "GEN_ELECTION",
               "GEN_ELECTION_PRECENT", "OTHER_POL_CMTE_CONTRIB", "POL_PTY_CONTRIB", "CVG_END_DT", "INDIV_REFUNDS",
               "CMTE_REFUNDS"]
SPEND = ["spend_dem_log", "spend_rep_log", "incumbency"]
LABELS = dict(ps.LABELS, **{
    "spend_dem_log": "Democratic House campaign spending (log $)",
    "spend_rep_log": "Republican House campaign spending (log $)",
    "incumbency": "Incumbent's party (+1 Democratic, -1 Republican)",
})
PARTY_NAME = {"DEM": "Democratic", "REP": "Republican"}


def read_weball(path):
    rows = []
    with open(path, encoding="latin-1", newline="") as f:
        for r in csv.reader(f, delimiter="|"):
            if len(r) < 20:
                continue
            rows.append(dict(zip(WEBALL_COLS, r)))
    return rows


def _tokens(name):
    return {t for t in re.split(r"[^A-Z]+", name.upper()) if len(t) > 2}


def match_nominees(nominees, weball):
    """Attach FEC totals to each nominee: House candidates filed in PA whose last name matches."""
    pa = [w for w in weball if w["CAND_ID"].startswith("H") and w["CAND_OFFICE_ST"] == "PA"]
    out = []
    for n in nominees:
        last = _tokens(n["name"].split(" ", 1)[1] if " " in n["name"] else n["name"])
        cands = [w for w in pa if _tokens(w["CAND_NAME"].split(",")[0]) & last
                 and w["CAND_PTY_AFFILIATION"][:3] == n["party"]]
        same = [w for w in cands if w["CAND_OFFICE_DISTRICT"].lstrip("0") == str(n["district"])]
        pick = max(same or cands, key=lambda w: float(w["TTL_DISB"] or 0), default=None)
        out.append(dict(n, fec_id=pick["CAND_ID"] if pick else None, fec_name=pick["CAND_NAME"] if pick else None,
                        status={"I": "incumbent", "C": "challenger", "O": "open seat"}.get(pick["CAND_ICI"], "") if pick else "",
                        disbursements=float(pick["TTL_DISB"] or 0) if pick else None,
                        receipts=float(pick["TTL_RECEIPTS"] or 0) if pick else None))
    return out


def ols(y, X):
    """Ordinary least squares with an intercept; classical standard errors."""
    X1 = np.column_stack([np.ones(len(y)), X])
    b, *_ = np.linalg.lstsq(X1, y, rcond=None)
    r = y - X1 @ b
    dof = len(y) - X1.shape[1]
    s2 = float(r @ r / dof)
    se = np.sqrt(np.diag(np.linalg.inv(X1.T @ X1)) * s2)
    r2 = 1 - float(r @ r) / float(((y - y.mean()) ** 2).sum())
    return b, se, r2, dof


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--house", default=str(PA / "pa-2024-house.csv"))
    ap.add_argument("--president", default=str(PA / "pa-2024-president.csv"))
    ap.add_argument("--weball", default=str(PA / "weball24.txt"))
    ap.add_argument("--out", default=str(ROOT / "docs" / "data" / "pa-2024-study"))
    a = ap.parse_args(argv)
    for f in (a.house, a.weball):
        if not Path(f).exists():
            raise SystemExit(f"File not found: {f}\nSee README, 'Pennsylvania 2024'.")

    build = json.loads((PA / "pa-2024-build-report.json").read_text())
    nominees = [c for c in build["house"]["candidates"] if c["party"] in ("DEM", "REP")]
    noms = match_nominees(nominees, read_weball(a.weball))
    missing = [n["name"] for n in noms if n["fec_id"] is None]
    if missing:
        print("WARNING: no FEC record found for " + ", ".join(missing))
    by = {(n["district"], n["party"]): n for n in noms}

    r = run_pipeline.analyse(a.house, a.president, log=lambda *_: None)
    p, chain = r["p"], r["chain"]
    p["district_n"] = p["district"].astype(int)

    # ------------------------------------------------------------------ district table
    dist_rows = []
    for d in sorted(p["district_n"].unique()):
        sel = p["district_n"] == d
        m = sel & (p["cross_status"].isin(["matched", "matched_by_name"]))
        hd, hr = p.loc[m, "dem"].sum(), p.loc[m, "rep"].sum()
        pd_, pr = p.loc[m, "comp_dem"].sum(), p.loc[m, "comp_rep"].sum()
        regd = sel & p["reg_reported"] & (p["registered"] > 0)
        D, R = by.get((d, "DEM")), by.get((d, "REP"))
        contested = bool(D and R)
        h_share = hd / (hd + hr) if contested and hd + hr > 0 else None
        p_share = pd_ / (pd_ + pr) if pd_ + pr > 0 else None
        dist_rows.append({
            "district": int(d), "contested": contested,
            "dem": None if not D else {k: D[k] for k in ("name", "votes", "status", "disbursements", "receipts", "fec_id")},
            "rep": None if not R else {k: R[k] for k in ("name", "votes", "status", "disbursements", "receipts", "fec_id")},
            "precincts": int(sel.sum()), "precincts_matched": int(m.sum()),
            "house_dem_share": h_share, "president_dem_share": p_share,
            "candidate_effect": (h_share - p_share) if (h_share is not None and p_share is not None) else None,
            "house_turnout": float(p.loc[regd, "ballots"].sum() / p.loc[regd, "registered"].sum()),
            "dropoff": float(1 - p.loc[m, "ballots"].sum() / (p.loc[m, "comp_dem"] + p.loc[m, "comp_rep"]).sum())
            if contested else None,
            "remain": int((sel & (p["remain"] != "")).sum()), "screened": int((sel & (p["screened"] != "")).sum()),
        })

    # between districts: candidate effect ~ spending ratio (+ incumbency)
    cd = [x for x in dist_rows if x["contested"] and x["dem"]["disbursements"] and x["rep"]["disbursements"]]
    y = np.array([100 * x["candidate_effect"] for x in cd])
    ratio = np.array([np.log(x["dem"]["disbursements"] / x["rep"]["disbursements"]) for x in cd])
    inc = np.array([(1 if x["dem"]["status"] == "incumbent" else 0) - (1 if x["rep"]["status"] == "incumbent" else 0)
                    for x in cd], float)
    b1, se1, r21, dof1 = ols(y, ratio[:, None])
    b2, se2, r22, dof2 = ols(y, np.column_stack([ratio, inc]))
    between = {
        "n": len(cd), "outcome": "House Democratic share minus Harris share in the same precincts (points)",
        "spending_only": {"slope_per_doubling": float(b1[1] * np.log(2)), "se_per_doubling": float(se1[1] * np.log(2)),
                          "r2": r21, "dof": dof1},
        "spending_and_incumbency": {"slope_per_doubling": float(b2[1] * np.log(2)), "se_per_doubling": float(se2[1] * np.log(2)),
                                    "incumbency": float(b2[2]), "incumbency_se": float(se2[2]), "r2": r22, "dof": dof2},
        "points": [{"district": x["district"], "log_ratio": float(lr), "effect": float(e), "incumbency": int(i)}
                   for x, lr, e, i in zip(cd, ratio, y, inc)],
    }

    # ------------------------------------------------------------------ within districts: precinct models
    u = pe.load_units()
    u["log_registered"] = np.log(u["registered"].clip(lower=1))
    u["key"] = u["county"].str.upper() + "|" + u["precinct"]
    p["key"] = p["county_name"] + "|" + p["precinct"]
    feat = u.drop_duplicates("key").set_index("key")
    hist = feat.reindex(p["key"])  # rows from precincts split by a district line have no match: no history
    has_base = (hist["no_baseline"] == 0).to_numpy()
    for party, col in (("DEM", "spend_dem_log"), ("REP", "spend_rep_log")):
        p[col] = [np.log(max(by[(d, party)]["disbursements"] or 0, 0) + 1) if (d, party) in by else 0.0 for d in p["district_n"]]
    p["incumbency"] = [(1.0 if by.get((d, "DEM"), {}).get("status") == "incumbent" else 0.0)
                       - (1.0 if by.get((d, "REP"), {}).get("status") == "incumbent" else 0.0) for d in p["district_n"]]
    X = pd.concat([hist[ps.HISTORY].reset_index(drop=True), p[SPEND].reset_index(drop=True)], axis=1)
    counties_all = np.unique(p["county_name"], return_inverse=True)[1]
    specs = (("county", []), ("history", ps.HISTORY), ("spending", ps.HISTORY + SPEND))

    signals, zcols = {}, {}
    for m in ("turnout", "share"):
        res = chain[m]
        mask = np.asarray(res["mask"], bool) & has_base
        idx = np.flatnonzero(mask)
        d = X.iloc[idx].reset_index(drop=True)
        num, den = np.asarray(res["num"], float)[idx], np.asarray(res["den"], float)[idx]
        _, fits = ps.fit_models(d, num, den, counties_all[idx], 0.15, specs=specs, labels=LABELS)
        for name, f in fits.items():
            z = np.full(len(p), np.nan)
            z[idx] = f["z"]
            zcols[(m, name)] = z
        signals[m] = {"in_models": int(len(idx)),
                      "models": {name: {k: v for k, v in f.items() if k not in ("z", "pred")} for name, f in fits.items()}}

    rows = []
    stage = {"pipeline": 0, "history": 0, "spending": 0}
    for i in np.flatnonzero(p["remain"].to_numpy(dtype=object) != ""):
        rem = p["remain"].iat[i]
        ev = {}
        for m, letter in (("turnout", "R"), ("share", "S")):
            if letter not in rem:
                continue
            zh, zs = zcols[(m, "history")][i], zcols[(m, "spending")][i]
            ev[m] = "N" if not np.isfinite(zh) else "H" if abs(zh) < ps.EXPLAIN_Z else "F" if abs(zs) < ps.EXPLAIN_Z else "P"
        x_flag = "X" in rem
        remH = x_flag or any(v in ("F", "P", "N") for v in ev.values())
        remS = x_flag or any(v in ("P", "N") for v in ev.values())
        stage["pipeline"] += 1
        stage["history"] += int(remH)
        stage["spending"] += int(remS)
        reg = float(p["registered"].iat[i]) if p["reg_reported"].iat[i] else 0.0
        two = float(p["dem"].iat[i] + p["rep"].iat[i])
        rows.append({
            "county": p["county_name"].iat[i].title(), "precinct": p["precinct"].iat[i], "district": int(p["district_n"].iat[i]),
            "signals": rem, "registered": int(reg) if reg > 0 else None,
            "turnout": float(p["ballots"].iat[i] / reg) if reg > 0 else None,
            "turnout_peer": None if not np.isfinite(p["turnout_peer"].iat[i]) else float(p["turnout_peer"].iat[i]),
            "dem_share": float(p["dem"].iat[i] / two) if two > 0 else None,
            "president_dem_share": None if not np.isfinite(p["comp_share"].iat[i]) else float(p["comp_share"].iat[i]),
            "cross_z": None if not np.isfinite(p["cross_z"].iat[i]) else round(float(p["cross_z"].iat[i]), 2),
            "z": {m: {name: (None if not np.isfinite(zcols[(m, name)][i]) else round(float(zcols[(m, name)][i]), 2))
                      for name, _ in specs} for m in ("turnout", "share")},
            "extra": ev, "remains_after_history": bool(remH), "remains_after_spending": bool(remS),
        })
    rows.sort(key=lambda x: (x["remains_after_spending"] is False, x["district"], x["precinct"]))

    s = json.loads((ROOT / "docs" / "data" / "pa-2024-house" / "summary.json").read_text()) \
        if (ROOT / "docs" / "data" / "pa-2024-house" / "summary.json").exists() else None
    out = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "FEC candidate summary, 2023-2024 (weball24): total disbursements of each nominee's campaign committee(s)",
        "districts": dist_rows, "between": between, "signals": signals, "review": rows,
        "stages": stage, "screened": int((p["screened"] != "").sum()), "explain_z": ps.EXPLAIN_Z,
        "precincts": int(len(p)), "split_rows": int(p["precinct"].str.contains(r"\(USC \d+\)$").sum()),
        "pipeline_funnel": s["totals"]["funnel"] if s else None,
        "labels": LABELS,
    }
    dest = Path(a.out)
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "house.json").write_text(json.dumps(ps_clean(out), separators=(",", ":"), allow_nan=False))
    print(f"House: {len(p):,} precinct rows, {out['screened']} screened, {stage['pipeline']} remain after standard checks, "
          f"{stage['history']} after history, {stage['spending']} after spending")
    print(f"between districts (n={len(cd)}): candidate effect per doubling of the D/R spending ratio "
          f"{between['spending_only']['slope_per_doubling']:+.2f} pts (se {between['spending_only']['se_per_doubling']:.2f}), "
          f"R2 {r21:.2f}; with incumbency R2 {r22:.2f}")
    for m in signals:
        print(f"  {m}: " + "; ".join(f"{k} |z|>=4: {v['n_abs_z_ge_4']}, within-R2 {v['r2_within']:.3f}"
                                     for k, v in signals[m]["models"].items()))
    print(f"wrote {dest / 'house.json'}")
    return 0


def ps_clean(o):
    if isinstance(o, dict):
        return {k: ps_clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [ps_clean(v) for v in o]
    if isinstance(o, np.integer):
        return int(o)
    if isinstance(o, (np.floating, float)):
        return None if not np.isfinite(o) else float(o)
    if isinstance(o, np.bool_):
        return bool(o)
    return o


if __name__ == "__main__":
    raise SystemExit(main())
