#!/usr/bin/env python3
"""Numbers and tables behind the "Campaigns & turnout" section of the Pennsylvania 2024 page.

Run after pa_match_2020.py, pa_campaign_plots.py and pa_campaign_change_plots.py. Writes, in
docs/data/pa-campaigns/:

    campaign.json                        every figure quoted on the page, plus the exposure-fifths chart
    pa-2020-2024-precinct-change.csv     one row per linked precinct used in the change plots
    pa-2020-2024-matched.csv             all 2020-2024 precinct links (copied from raw/pa-2024/)
    pa-2020-2024-match-report.json       how many precincts and voters were linked (copied)
    source-2020/                         the state's original 2020 General files (copied from raw/pa-2020/)

Exposure fifths. Precincts are split into five equal groups by campaign-event exposure (both sides).
For each group the page shows the change since 2020 in turnout, in Harris (2024) vs Biden (2020) votes
and in Trump votes, each as points of registered voters, averaged with registered voters as weights.
"All Pennsylvania" uses exposure as measured. "Within the same county" uses exposure relative to the
precinct's own county (log exposure minus the county's registered-voter-weighted mean) and the change
relative to the county's own change, so differences between counties drop out.
"""
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pa_campaign_change_plots as cc  # noqa: E402
import pa_campaign_plots as cp  # noqa: E402

ROOT = HERE.parent
OUT = ROOT / "docs" / "data" / "pa-campaigns"
KEYS = ("all", "dem", "rep")
SOURCE_2020 = ("pa2020_general_returns.txt", "pa2020_er_readme.txt", "pa2020_voter_registration.txt", "pa2020_vr_readme.txt")
FILES = [
    ("campaign-turnout.png", "Step 1 figure: 2024 turnout, Harris votes and Trump votes per registered voter against nearby campaign events"),
    ("campaign-turnout.csv", "Step 1 county values: registered voters, votes, exposure and rates for all 67 counties"),
    ("campaign-change.png", "Step 2 figure: change from 2020 to 2024 against nearby campaign events"),
    ("campaign-change.csv", "Step 2 county values: 2020 and 2024 registered voters and votes, exposure and change"),
    ("pa-2020-2024-precinct-change.csv", "Every precinct used in Steps 2 and 3: both years' registered voters and votes, campaign exposure and change"),
    ("pa-2020-2024-matched.csv", "All precincts linked between 2020 and 2024, including those left out of the graphs"),
    ("pa-2020-2024-match-report.json", "How many precincts, voters and votes were linked, and 2020 totals checked against the certified result"),
    ("campaign.json", "Every number quoted in this section, including the five exposure groups in Step 3"),
    ("source-2020/pa2020_general_returns.txt", "Original file: PA Department of State, 2020 General Election Returns Precinct Data (extracted October 6, 2021)"),
    ("source-2020/pa2020_er_readme.txt", "Field layout and codes for the 2020 returns file"),
    ("source-2020/pa2020_voter_registration.txt", "Original file: PA Department of State, 2020 General Voter Registration Precinct Data (extracted May 7, 2021)"),
    ("source-2020/pa2020_vr_readme.txt", "Field layout and codes for the 2020 registration file"),
]


def rho(a, b):
    return round(float(spearmanr(a, b)[0]), 3)


def fifths(p, xcol, prefix):
    q = pd.qcut(p[xcol], 5, labels=False)
    rows = []
    for g in range(5):
        d = p[q == g]
        w = d["registered_2024"]
        rows.append({
            "fifth": g + 1,
            "precincts": int(len(d)),
            "registered_2024": int(w.sum()),
            "median_exposure": round(float(d["x_all"].median()), 3),
            "share_philadelphia": round(float((d["county"] == "Philadelphia").mean()), 3),
            **{k: round(100 * float(np.average(d[prefix + k], weights=w)), 2) for k in KEYS},
        })
    return rows


def main():
    OUT.mkdir(parents=True, exist_ok=True)

    # 2024 levels (same frames as campaign-turnout.png)
    c24, p24 = cp.frames()
    levels = {k: {"county_rho": rho(c24[f"x_{k}"], c24[f"y_{k}"]), "precinct_rho": rho(p24[f"x_{k}"], p24[f"y_{k}"])}
              for k in KEYS}

    # 2020 -> 2024 change (same frames as campaign-change.png)
    c, p, counts = cc.frames()
    change = {k: {"county_rho": rho(c[f"x_{k}"], c[f"y_{k}"]), "precinct_rho": rho(p[f"x_{k}"], p[f"y_{k}"])} for k in KEYS}
    statewide = {k: round(100 * (c[f"{n}_2024"].sum() / c["registered_2024"].sum()
                                 - c[f"{n}_2020"].sum() / c["registered_2020"].sum()), 2) for k, n in cc.NUM.items()}
    counties = {name: {k: round(100 * float(c.loc[c["county"] == name, f"y_{k}"].iloc[0]), 2) for k in KEYS}
                for name in ("Philadelphia", "Allegheny")}
    rates = {}
    for yr in ("2020", "2024"):
        rates[yr] = {k: round(100 * c[f"{n}_{yr}"].sum() / c[f"registered_{yr}"].sum(), 2) for k, n in cc.NUM.items()}

    # within-county versions
    p["lx"] = np.log(p["x_all"])
    cmean = {k: np.average(g["lx"], weights=g["registered_2024"]) for k, g in p.groupby("county")}
    p["lx_rel"] = p["lx"] - p["county"].map(cmean)
    cy = c.set_index("county")
    for k in KEYS:
        p[f"yr_{k}"] = p[f"y_{k}"] - p["county"].map(cy[f"y_{k}"])
    within_rho = {k: rho(p["lx_rel"], p[f"yr_{k}"]) for k in KEYS}
    raw_fifths = fifths(p, "lx", "y_")
    rel_fifths = fifths(p, "lx_rel", "yr_")

    report = json.loads((ROOT / "raw" / "pa-2024" / "pa-2020-2024-match-report.json").read_text())
    out = {
        "levels_2024": {"counties": int(len(c24)), "precincts": int(len(p24)), **levels},
        "change": {"counts": counts, "precincts": int(len(p)), "counties": int(len(c)), "min_registered": cc.MIN_REG,
                   "ratio_kept": list(cc.RATIO), "statewide": statewide, "rates": rates, "counties_named": counties,
                   **change, "within_county_precinct_rho": within_rho},
        "fifths": {"all": raw_fifths, "within": rel_fifths},
        "match": {"groups": report["groups"], "coverage": report["coverage"],
                  "president_2020_file_vs_certified": report["president_2020_file_vs_certified"]},
    }
    (OUT / "campaign.json").write_text(json.dumps(out, indent=1))

    cols = ["county", "precinct", "units_2024", "registered_2020", "registered_2024", "votes_2020", "votes_2024", "dem_2020",
            "dem_2024", "rep_2020", "rep_2024", "x_dem", "x_rep", "x_all", "y_all", "y_dem", "y_rep"]
    p[cols].rename(columns={"dem_2020": "biden_2020", "dem_2024": "harris_2024", "rep_2020": "trump_2020", "rep_2024": "trump_2024",
                            "x_dem": "exposure_dem", "x_rep": "exposure_rep", "x_all": "exposure_both",
                            "y_all": "change_turnout", "y_dem": "change_dem", "y_rep": "change_rep"}) \
        .round(5).to_csv(OUT / "pa-2020-2024-precinct-change.csv", index=False)
    for f in ("pa-2020-2024-matched.csv", "pa-2020-2024-match-report.json"):
        shutil.copy(ROOT / "raw" / "pa-2024" / f, OUT / f)
    (OUT / "source-2020").mkdir(exist_ok=True)
    for f in SOURCE_2020:
        shutil.copy(ROOT / "raw" / "pa-2020" / f, OUT / "source-2020" / f)

    # list of downloadable files for the page
    out["files"] = [{"path": f, "about": about, "bytes": (OUT / f).stat().st_size} for f, about in FILES]
    (OUT / "campaign.json").write_text(json.dumps(out, indent=1))

    print(json.dumps({"statewide": statewide, "within_rho": within_rho}, indent=1))
    for name, rows in (("all", raw_fifths), ("within", rel_fifths)):
        print(name, [(r["fifth"], r["all"], r["dem"], r["rep"]) for r in rows])
    print(f"wrote {OUT / 'campaign.json'}")


if __name__ == "__main__":
    main()
