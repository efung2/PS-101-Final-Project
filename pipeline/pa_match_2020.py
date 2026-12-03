#!/usr/bin/env python3
"""Link Pennsylvania's 2020 and 2024 precincts, using the state's own files for both years.

Inputs (raw/pa-2020/, from the PA Department of State "Election Data" page, 2020 General):
    pa2020_general_returns.txt      Election Returns Precinct Data
    pa2020_voter_registration.txt   Voter Registration Precinct Data
plus the 2024 files in raw/pa-2024/ (see pa_convert.py).

Output: raw/pa-2024/pa-2020-2024-matched.csv and pa-2020-2024-match-report.json.

How precincts are linked
------------------------
Both years are first merged into whole precincts exactly as pa_convert.py does for 2024 (pieces of a
precinct split by a district line are put back together). A 2024 piece is linked to the 2020 piece
with the same county and precinct code when the municipality and precinct name also agree; failing
that, to the only 2020 piece in the county with the same municipality and name. Linked precincts are
then grouped so that each group covers exactly the same pieces in both years (a precinct split into
two since 2020 becomes one group with its two successors). Groups with any piece that could not be
linked are left out, so every group compares like with like.
"""
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pa_convert as pc  # noqa: E402

ROOT = HERE.parent
P20, P24 = ROOT / "raw" / "pa-2020", ROOT / "raw" / "pa-2024"
OFFICIAL_2020 = {"DEM": 3458229, "REP": 3377674}  # certified 2020 presidential totals


def load(year_dir, ret, reg):
    info, votes, _ = pc.read_returns(year_dir / ret)
    regs = pc.read_registration(year_dir / reg)
    units, _ = pc.build_units(info, votes, regs)
    return info, votes, regs, units


def unit_totals(u):
    v = u["votes"]
    return {"registered": u["reg_total"], "votes": sum(n for (o, _), n in v.items() if o == "USP"),
            "dem": v.get(("USP", "DEM"), 0), "rep": v.get(("USP", "REP"), 0)}


def main():
    i20, v20, r20, u20 = load(P20, "pa2020_general_returns.txt", "pa2020_voter_registration.txt")
    i24, v24, r24, u24 = load(P24, "pa2024_general_returns.txt", "pa2024_voter_registration.txt")
    name = lambda i: (i["mcd"], pc.base_name(i["name"]))  # noqa: E731

    by_name20 = defaultdict(list)
    for k, i in i20.items():
        by_name20[(k[0],) + name(i)].append(k)
    link, how = {}, Counter()
    for k, i in i24.items():
        if k in i20 and name(i20[k]) == name(i):
            link[k] = k
            how["code and name"] += 1
        elif len(by_name20.get((k[0],) + name(i), [])) == 1:
            link[k] = by_name20[(k[0],) + name(i)][0]
            how["name only"] += 1
        else:
            how["not linked"] += 1

    # piece -> unit index, per year
    p2u24 = {(u["county_code"], int(c)): n for n, u in enumerate(u24) for c in u["piece_codes"].split()}
    p2u20 = {(u["county_code"], int(c)): n for n, u in enumerate(u20) for c in u["piece_codes"].split()}

    # union-find over ("a", unit24) and ("b", unit20)
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        parent[find(a)] = find(b)

    for n in range(len(u24)):
        find(("a", n))
    for n in range(len(u20)):
        find(("b", n))
    for k24, k20 in link.items():
        if k24 in p2u24 and k20 in p2u20:
            union(("a", p2u24[k24]), ("b", p2u20[k20]))
    groups = defaultdict(lambda: {"a": [], "b": []})
    for x in list(parent):
        groups[find(x)][x[0]].append(x[1])

    linked24 = {p for p in p2u24 if p in link}
    linked20 = set(link.values())
    rows, dropped = [], Counter()
    for g in groups.values():
        if not g["a"] or not g["b"]:
            dropped["only in one year"] += 1
            continue
        pieces24 = [p for p, n in p2u24.items() if n in g["a"]]
        pieces20 = [p for p, n in p2u20.items() if n in g["b"]]
        if any(p not in linked24 for p in pieces24) or any(p not in linked20 for p in pieces20):
            dropped["has an unlinked piece"] += 1
            continue
        t24, t20 = Counter(), Counter()
        for n in g["a"]:
            t24.update(unit_totals(u24[n]))
        for n in g["b"]:
            t20.update(unit_totals(u20[n]))
        lead = max(g["a"], key=lambda n: u24[n]["reg_total"])
        rows.append({
            "county": pc.COUNTY[u24[lead]["county_code"]],
            "precinct": " + ".join(sorted(u24[n]["label"] for n in g["a"])),
            "units_2024": " ".join(f"{u24[n]['county_code']}-{u24[n]['precinct_code']}" for n in sorted(g["a"])),
            "n_2024": len(g["a"]), "n_2020": len(g["b"]),
            **{f"{k}_2024": t24[k] for k in ("registered", "votes", "dem", "rep")},
            **{f"{k}_2020": t20[k] for k in ("registered", "votes", "dem", "rep")},
        })
    m = pd.DataFrame(rows)
    m["usable"] = (m["registered_2020"] > 0) & (m["registered_2024"] > 0) & (m["votes_2020"] <= m["registered_2020"]) \
        & (m["votes_2024"] <= m["registered_2024"])
    m.to_csv(P24 / "pa-2020-2024-matched.csv", index=False)

    tot = lambda units, k: sum(unit_totals(u)[k] for u in units)  # noqa: E731
    report = {
        "pieces_2024": len(i24), "pieces_2020": len(i20), "piece_links": dict(how),
        "units_2024": len(u24), "units_2020": len(u20), "groups": len(m), "groups_usable": int(m["usable"].sum()),
        "groups_dropped": dict(dropped),
        "groups_split_or_merged": int(((m["n_2024"] > 1) | (m["n_2020"] > 1)).sum()),
        "coverage": {
            "registered_2024": [int(m["registered_2024"].sum()), tot(u24, "registered")],
            "registered_2020": [int(m["registered_2020"].sum()), tot(u20, "registered")],
            "votes_2024": [int(m["votes_2024"].sum()), tot(u24, "votes")],
            "votes_2020": [int(m["votes_2020"].sum()), tot(u20, "votes")],
        },
        "president_2020_file_vs_certified": {"biden": [tot(u20, "dem"), OFFICIAL_2020["DEM"]],
                                             "trump": [tot(u20, "rep"), OFFICIAL_2020["REP"]]},
    }
    (P24 / "pa-2020-2024-match-report.json").write_text(json.dumps(report, indent=1))
    c = report["coverage"]
    print(f"2020 file: Biden {report['president_2020_file_vs_certified']['biden'][0]:,} (certified {OFFICIAL_2020['DEM']:,}), "
          f"Trump {report['president_2020_file_vs_certified']['trump'][0]:,} (certified {OFFICIAL_2020['REP']:,}); "
          f"registered {c['registered_2020'][1]:,}")
    print(f"pieces linked: {dict(how)}")
    print(f"{len(m):,} matched precincts ({report['groups_split_or_merged']} split or merged since 2020), "
          f"{int(m['usable'].sum()):,} usable; dropped {dict(dropped)}")
    for k, (a, b) in c.items():
        print(f"  coverage {k}: {a:,} of {b:,} ({a / b:.1%})")
    print(f"wrote {P24 / 'pa-2020-2024-matched.csv'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
