#!/usr/bin/env python3
"""Simulated Pennsylvania 2024 elections: legitimate campaign effects and planted fraud of known size.

Run after pa_convert.py, pa_features.py and pa_study.py. Writes docs/data/pa-2024-study/sim.json,
which the "PA 2024 study" page reads (section "Simulated elections"). eforensics fits are slow
(about 5 minutes each, 8 in all) and cached in raw/pa-2024/sim-cache/. The fits use a lot of
memory, so on a small machine run one scenario per process first, e.g.
    for s in clean_none clean_moderate clean_strong fraud; do python3 pipeline/pa_sim.py --only $s; done
    python3 pipeline/pa_sim.py

How a simulated election is made
--------------------------------
The real precincts (registered voters, county, 2020 history, campaign-event exposure) are kept.
Each precinct's turnout and Democratic share of the two-party vote are drawn around what the
"history" model of pa_study.py predicts for it, with the model's own spread, so the election is
clean by construction: no precinct is an outlier except by chance.

Campaign effects (legitimate). A precinct's exposure to each side's events is scaled so that 1 is
the 95th percentile. Turnout rises by `strength` points x average exposure, and the vote tilts by
half that many points toward the side whose events were closer. Levels: none, 5 and 10 points.

Planted fraud (on the 5-point campaign election), 20 precincts for each type and size:
    add       ballot stuffing / paid turnout: extra ballots for the leader, 5, 10 or 20% of registered voters
    switch    votes moved from the runner-up to the leader: 5, 10 or 20% of the precinct's votes
    discard   runner-up ballots thrown away (e.g. mail ballots): 5, 10 or 20% of the precinct's votes

Each election is then checked four ways:
    ours           the standard pipeline (same code and settings as the PA 2024 tab; no second race)
    ours_full      + the study's history and campaign rule-out checks
    eforensics     county effects (as in Mebane 2025, Table 2)
    eforensics_c   county effects + campaign-event covariates (the same model told about campaigns)
"""
import argparse
import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import eforensics as ef  # noqa: E402
import pa_eforensics as pe  # noqa: E402
import pa_study as ps  # noqa: E402
import run_pipeline  # noqa: E402

ROOT = HERE.parent
PA = ROOT / "raw" / "pa-2024"
CACHE = PA / "sim-cache"
TYPES = {
    "add": "Ballot stuffing or paid turnout: extra ballots for the leader",
    "switch": "Vote switching: ballots moved from the runner-up to the leader",
    "discard": "Discarding ballots: runner-up ballots thrown away (for example mail ballots)",
}
SIZES = [0.05, 0.10, 0.20]
PER_CELL = 20
SCENARIOS = [
    ("clean_none", "Clean election, no campaign effect", 0.0, False),
    ("clean_moderate", "Clean election, moderate campaign effect (up to about 5 points)", 5.0, False),
    ("clean_strong", "Clean election, strong campaign effect (up to about 10 points)", 10.0, False),
    ("fraud", "Moderate campaign effect plus 180 precincts with planted fraud", 5.0, True),
]


def expit(x):
    return 1 / (1 + np.exp(-x))


def logit(x):
    x = np.clip(x, 1e-4, 1 - 1e-4)
    return np.log(x / (1 - x))


def template():
    """Usable precincts with 2020 history, and the history-model expectation and spread for each."""
    u = pe.load_units()
    u = u[u["usable"] & (u["no_baseline"] == 0)].reset_index(drop=True)
    u["log_registered"] = np.log(u["registered"].clip(lower=1))
    counties = np.unique(u["county"], return_inverse=True)[1]
    two = (u["pres_dem"] + u["pres_rep"]).to_numpy(float)
    N, V = u["registered"].to_numpy(float), u["votes"].to_numpy(float)
    specs = (("history", ps.HISTORY),)
    _, ft = ps.fit_models(u, V, N, counties, 0.15, specs=specs)
    _, fs = ps.fit_models(u, u["pres_dem"].to_numpy(float), two, counties, 0.15, specs=specs)
    u["t_hat"], u["s_hat"] = ft["history"]["pred"], fs["history"]["pred"]
    u["other_frac"] = (u["pres_other"] / u["votes"]).clip(0, 0.2)
    sd = {"turnout": ft["history"]["resid_sd"], "share": fs["history"]["resid_sd"]}
    for side in ("dem", "rep"):
        x = u[f"events_{side}_log"].to_numpy(float)
        u[f"exp_{side}"] = np.clip(x / np.percentile(x, 95), 0, 1.5)
    return u, counties, sd


def draw(u, sd, strength, rng):
    """One clean election; returns registered, votes, dem, rep, other and the campaign effect in points."""
    N = u["registered"].to_numpy(int)
    ed, er = u["exp_dem"].to_numpy(), u["exp_rep"].to_numpy()
    camp_t = strength / 100 * (ed + er) / 2
    camp_s = strength / 200 * (ed - er) / 1.5
    t = np.clip(expit(logit(u["t_hat"].to_numpy()) + rng.normal(0, sd["turnout"], len(u))) + camp_t, 0.02, 0.98)
    s = np.clip(expit(logit(u["s_hat"].to_numpy()) + rng.normal(0, sd["share"], len(u))) + camp_s, 0.01, 0.99)
    V = rng.binomial(N, t)
    two = rng.binomial(V, 1 - u["other_frac"].to_numpy())
    D = rng.binomial(two, s)
    return N, V, D, two - D, V - two, camp_t, camp_s


def plant(N, V, D, R, O, rng, eligible):
    """Plant the three fraud types at three sizes; leader = Republican (as in 2024)."""
    V, D, R = V.copy(), D.copy(), R.copy()
    kind = np.full(len(N), "", dtype=object)
    size = np.zeros(len(N))
    true_votes = np.zeros(len(N))
    pool = rng.permutation(np.flatnonzero(eligible))
    k = 0
    for t in TYPES:
        for f in SIZES:
            for i in pool[k:k + PER_CELL]:
                if t == "add":
                    m = int(min(round(f * N[i]), N[i] - V[i]))
                    R[i] += m
                    V[i] += m
                elif t == "switch":
                    m = int(min(round(f * V[i]), D[i]))
                    D[i] -= m
                    R[i] += m
                else:
                    m = int(min(round(f * V[i]), D[i]))
                    D[i] -= m
                    V[i] -= m
                kind[i], size[i], true_votes[i] = t, f, m
            k += PER_CELL
    return V, D, R, kind, size, true_votes


def our_checks(u, N, V, D, R, O, counties):
    """Standard pipeline on a simulated election, then the study's history and campaign rule-outs."""
    rows = []
    for col, party, name, vals in (("dem", "DEMOCRATIC", "DEM SIM", D), ("rep", "REPUBLICAN", "REP SIM", R),
                                   ("oth", "OTHER", "OTH SIM", O)):
        rows.append(pd.DataFrame({
            "precinct": u["precinct"], "office": "US PRESIDENT", "party_detailed": party,
            "party_simplified": {"DEMOCRATIC": "DEMOCRAT", "REPUBLICAN": "REPUBLICAN", "OTHER": "OTHER"}[party],
            "mode": "TOTAL", "votes": vals, "county_name": u["county"].str.upper(), "county_fips": u["county_fips"],
            "jurisdiction_name": u["county"].str.upper(), "jurisdiction_fips": u["county_fips"], "candidate": name,
            "district": "statewide", "dataverse": "PRESIDENT", "year": 2024, "stage": "GEN", "state": "PENNSYLVANIA",
            "special": "FALSE", "writein": "FALSE", "state_po": "PA", "registered_voters": N}))
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "sim.csv"
        pd.concat(rows).to_csv(f, index=False)
        r = run_pipeline.analyse(str(f), None, log=lambda *_: None)
    p, chain = r["p"], r["chain"]
    key = u["county"].str.upper() + "|" + u["precinct"]
    pos = pd.Series(np.arange(len(p)), index=p["county_name"] + "|" + p["precinct"])
    order = pos.reindex(key).to_numpy()
    assert not np.isnan(order.astype(float)).any(), "simulated precincts do not line up"
    remain = (p["remain"].to_numpy(dtype=object) != "")[order]
    screened = (p["screened"].to_numpy(dtype=object) != "")[order]
    # history / campaign rule-outs for the precincts that remain (same rule as pa_study.py)
    explained = np.zeros(len(u), bool)
    zs = {}
    for m, num, den in (("turnout", V, N), ("share", D, D + R)):
        ok = den > 0
        idx = np.flatnonzero(ok)
        _, fits = ps.fit_models(u.iloc[idx].reset_index(drop=True), num[idx].astype(float), den[idx].astype(float),
                                counties[idx], 0.15, specs=(("history", ps.HISTORY), ("campaign", ps.HISTORY + ps.CAMPAIGN)))
        for name in ("history", "campaign"):
            z = np.full(len(u), np.nan)
            z[idx] = fits[name]["z"]
            zs[(m, name)] = z
    rem_letters = p["remain"].to_numpy(dtype=object)[order]
    full = remain.copy()
    for i in np.flatnonzero(remain):
        still = False
        for m, letter in (("turnout", "R"), ("share", "S")):
            if letter in rem_letters[i]:
                zh, zc = zs[(m, "history")][i], zs[(m, "campaign")][i]
                if not (abs(zh) < ps.EXPLAIN_Z or abs(zc) < ps.EXPLAIN_Z):
                    still = True
        full[i] = still
    return remain, full, screened


def run_ef(u, N, V, R, counties, campaign, seed, args, label):
    X = pe.design(u, ps.CAMPAIGN) if campaign else None
    s, post = ef.run_units(N, N - V, R, seed=seed, warmup=args.warmup, samples=args.samples, chains=args.chains,
                           log=lambda *a: None, label=label, X=X, groups=counties)
    return {"pfraud": np.round(post["pfraud"], 4).tolist(), "fraud_votes_unit": np.round(post["fraud_votes"], 2).tolist(),
            "flag_05": s["flag_05"], "fraud_votes": s["fraud_votes_mean"], "fraud_votes_lo": s["fraud_votes_lo"],
            "fraud_votes_hi": s["fraud_votes_hi"], "converged": s["converged"], "rhat_pi_max": float(np.nanmax(s["rhat_pi"])),
            "pi_mean": s["pi_mean"], "seconds": s["seconds"]}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--warmup", type=int, default=400)
    ap.add_argument("--samples", type=int, default=250)
    ap.add_argument("--chains", type=int, default=4)
    ap.add_argument("--skip-eforensics", action="store_true", help="only our checks (fast)")
    ap.add_argument("--only", nargs="+", choices=[x[0] for x in SCENARIOS],
                    help="fit only these scenarios (fills the cache; sim.json is written only by a full run)")
    ap.add_argument("--out", default=str(ROOT / "docs" / "data" / "pa-2024-study"))
    a = ap.parse_args(argv)
    CACHE.mkdir(parents=True, exist_ok=True)

    u, counties, sd = template()
    print(f"template: {len(u):,} precincts; model spread (logit) turnout {sd['turnout']:.3f}, share {sd['share']:.3f}", flush=True)
    results = []
    for k, (key, desc, strength, fraud) in enumerate(SCENARIOS):
        if a.only and key not in a.only:
            continue
        rng = np.random.default_rng(a.seed + k)
        N, V, D, R, O, ct, cs = draw(u, sd, strength, rng)
        kind = np.full(len(N), "", dtype=object)
        size = np.zeros(len(N))
        truth_votes = np.zeros(len(N))
        if fraud:
            V, D, R, kind, size, truth_votes = plant(N, V, D, R, O, rng, eligible=V >= 100)
        truth = kind != ""
        remain, full, screened = our_checks(u, N, V, D, R, O, counties)
        res = {"key": key, "description": desc, "strength": strength, "units": int(len(N)), "planted": int(truth.sum()),
               "true_fraud_votes": float(truth_votes.sum()),
               "campaign_turnout_points": {"mean": float(100 * ct.mean()), "p95": float(100 * np.percentile(ct, 95)),
                                           "max": float(100 * ct.max())},
               "campaign_share_points": {"p05": float(100 * np.percentile(cs, 5)), "p95": float(100 * np.percentile(cs, 95))}}
        for name, flag in (("ours", remain), ("ours_full", full)):
            res[name] = {"flag": int(flag.sum()), "false": int((flag & ~truth).sum()), "caught": int((flag & truth).sum())}
        res["ours"]["screened"] = int(screened.sum())
        if not a.skip_eforensics:
            for name, camp in (("eforensics", False), ("eforensics_c", True)):
                cf = CACHE / f"{key}_{name}.json"
                meta = {"seed": a.seed + k, "n": int(len(N)), "votes": int(V.sum()), "leader": int(R.sum()),
                        "warmup": a.warmup, "samples": a.samples, "chains": a.chains}
                cached = json.loads(cf.read_text()) if cf.exists() else None
                if cached and cached.get("meta") == meta:
                    e = cached
                else:
                    print(f"  {key}: fitting {name} ...", flush=True)
                    e = run_ef(u, N, V, R, counties, camp, a.seed + 50 + k, a, f"{key} {name}")
                    e["meta"] = meta
                    cf.write_text(json.dumps(e))
                pf = np.asarray(e["pfraud"])
                f05 = pf > 0.5
                res[name] = {"flag": int(f05.sum()), "false": int((f05 & ~truth).sum()), "caught": int((f05 & truth).sum()),
                             "fraud_votes": e["fraud_votes"], "fraud_votes_lo": e["fraud_votes_lo"],
                             "fraud_votes_hi": e["fraud_votes_hi"], "converged": e["converged"],
                             "rhat_pi_max": e["rhat_pi_max"]}
                if fraud:
                    res[name]["by_cell"] = {}
        if fraud:
            cells = []
            pfs = {n: (np.asarray(json.loads((CACHE / f"{key}_{n}.json").read_text())["pfraud"]) > 0.5)
                   for n in ("eforensics", "eforensics_c") if (CACHE / f"{key}_{n}.json").exists() and not a.skip_eforensics}
            for t in TYPES:
                for f in SIZES:
                    sel = (kind == t) & (size == f)
                    c = {"type": t, "size": f, "planted": int(sel.sum()), "true_votes": float(truth_votes[sel].sum()),
                         "ours": int((remain & sel).sum()), "ours_full": int((full & sel).sum()),
                         "ours_screened": int((screened & sel).sum())}
                    for n, fl in pfs.items():
                        c[n] = int((fl & sel).sum())
                    cells.append(c)
            res["cells"] = cells
            for n in pfs:
                del res[n]["by_cell"]
        results.append(res)
        msg = f"  {key}: ours remain {res['ours']['flag']} (false {res['ours']['false']}, caught {res['ours']['caught']}); " \
              f"full {res['ours_full']['flag']} (false {res['ours_full']['false']})"
        if "eforensics" in res:
            msg += f"; eforensics {res['eforensics']['flag']} (false {res['eforensics']['false']}, caught " \
                   f"{res['eforensics']['caught']}, votes {res['eforensics']['fraud_votes']:,.0f}); with campaign " \
                   f"{res['eforensics_c']['flag']} (votes {res['eforensics_c']['fraud_votes']:,.0f})"
        print(msg, flush=True)

    if a.only:
        print("partial run (--only): cache filled, sim.json not written")
        return 0
    out = {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "units": int(len(u)),
           "per_cell": PER_CELL, "sizes": SIZES, "types": TYPES, "scenarios": results,
           "spread": sd, "settings": {"seed": a.seed, "warmup": a.warmup, "samples": a.samples, "chains": a.chains}}
    dest = Path(a.out)
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "sim.json").write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {dest / 'sim.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
