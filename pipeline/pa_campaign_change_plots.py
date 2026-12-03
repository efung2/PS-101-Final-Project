#!/usr/bin/env python3
"""Companion to pa_campaign_plots.py: change from 2020 to 2024 against campaign-event exposure.

Run after pa_convert.py, pa_features.py and pa_match_2020.py. Writes
docs/data/pa-campaigns/campaign-change.png (and a .csv with the plotted county values).

The 2024 plots mostly show where Democratic and Republican voters already lived. Taking the change
since 2020 in the same precinct removes each place's long-standing lean. Both years use the state's
own precinct returns and registration counts, so every panel is in the same units as the 2024 plots:

    total       turnout 2024 - turnout 2020                     (votes for President / registered voters)
    Democratic  Harris / registered 2024 - Biden / registered 2020
    Republican  Trump / registered 2024 - Trump / registered 2020

measured in percentage points. Precincts are linked across years by pa_match_2020.py (99% of
registered voters and votes in both years). Precincts whose registered voters changed by more than a
third (registered 2024 / 2020 outside 0.75-1.33, about 80) were probably redrawn and are left out, as
are precincts with fewer than 100 registered voters in either year.
"""
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pa_campaign_plots as cp  # noqa: E402

ROOT = HERE.parent
PA = ROOT / "raw" / "pa-2024"
OUT = ROOT / "docs" / "data" / "pa-campaigns" / "campaign-change.png"
MIN_REG = 100
RATIO = (0.75, 1.33)
COLS = [
    ("all", "Change in turnout", "Campaign events nearby, both sides", cp.COLS[0][3]),
    ("dem", "Harris 2024 vs Biden 2020", "Democratic-side campaign events nearby", cp.COLS[1][3]),
    ("rep", "Trump 2024 vs Trump 2020", "Republican-side campaign events nearby", cp.COLS[2][3]),
]
NUM = {"all": "votes", "dem": "dem", "rep": "rep"}


def frames():
    m = pd.read_csv(PA / "pa-2020-2024-matched.csv")
    f = pd.read_csv(PA / "pa-2024-features.csv", usecols=["unit_id", "events_dem", "events_rep"]).set_index("unit_id")
    ids = m["units_2024"].str.split(" ")
    for side in ("dem", "rep"):
        m[f"x_{side}"] = [f.loc[i, f"events_{side}"].mean() if all(x in f.index for x in i) else np.nan for i in ids]
    m["x_all"] = m["x_dem"] + m["x_rep"]
    ratio = m["registered_2024"] / m["registered_2020"].where(m["registered_2020"] > 0)
    keep = m["usable"] & m["x_all"].notna()
    redrawn = keep & ~ratio.between(*RATIO)
    small = keep & ~redrawn & ((m["registered_2020"] < MIN_REG) | (m["registered_2024"] < MIN_REG))
    p = m[keep & ~redrawn & ~small].copy()
    for k, n in NUM.items():
        p[f"y_{k}"] = p[f"{n}_2024"] / p["registered_2024"] - p[f"{n}_2020"] / p["registered_2020"]
    sums = ["registered_2020", "registered_2024", "votes_2020", "votes_2024", "dem_2020", "dem_2024", "rep_2020", "rep_2024"]
    q = p.assign(**{f"wx_{k}": p[f"x_{k}"] * p["registered_2024"] for k in ("all", "dem", "rep")})
    c = q.groupby("county")[sums + [f"wx_{k}" for k in ("all", "dem", "rep")]].sum().reset_index()
    for k, n in NUM.items():
        c[f"x_{k}"] = c[f"wx_{k}"] / c["registered_2024"]
        c[f"y_{k}"] = c[f"{n}_2024"] / c["registered_2024"] - c[f"{n}_2020"] / c["registered_2020"]
    counts = {"matched": int(len(m)), "used": int(len(p)), "redrawn": int(redrawn.sum()), "small": int(small.sum()),
              "unusable": int((~m["usable"]).sum())}
    return c, p, counts


def main():
    c, p, counts = frames()
    plt.rcParams.update({"font.family": "DejaVu Sans", "text.color": cp.INK, "axes.labelcolor": cp.INK2})
    fig, axes = plt.subplots(2, 3, figsize=(15, 9.6), facecolor=cp.SURFACE)
    pts = matplotlib.ticker.FuncFormatter(lambda v, _: "0" if abs(v) < 1e-9 else f"{v * 100:+g}")

    def yfmt(ax):
        ax.yaxis.set_major_locator(matplotlib.ticker.MaxNLocator(nbins=7, steps=[1, 2, 2.5, 5, 10]))
        ax.yaxis.set_major_formatter(pts)
        ax.axhline(0, color=cp.INK2, linewidth=1, zorder=1)

    for j, (k, ylab, xlab, color) in enumerate(COLS):
        ax = axes[0, j]
        cp.style(ax)
        yfmt(ax)
        sz = 12 + 260 * c["registered_2024"] / c["registered_2024"].max()
        ax.scatter(c[f"x_{k}"], c[f"y_{k}"], s=sz, color=color, alpha=0.8, edgecolor=cp.SURFACE, linewidth=1.2, zorder=3)
        offsets = {("all", "Allegheny"): (-14, 22), ("all", "Philadelphia"): (-10, -26),
                   ("rep", "Philadelphia"): (-8, 30)}
        for name in ("Philadelphia", "Allegheny"):
            r = c[c["county"] == name].iloc[0]
            off = offsets.get((k, name))
            ax.annotate(name, (r[f"x_{k}"], r[f"y_{k}"]), xytext=off or (-12, -3), textcoords="offset points",
                        fontsize=9, color=cp.INK2, ha="right", va="center",
                        arrowprops={"arrowstyle": "-", "color": cp.INK2, "lw": 0.8, "shrinkB": 6} if off else None)
        rho = spearmanr(c[f"x_{k}"], c[f"y_{k}"])[0]
        ax.set_title(f"Counties · {ylab}", loc="left", fontsize=11.5, fontweight="bold", color=cp.INK)
        ax.set_ylabel("points of registered voters", fontsize=9)
        ax.set_xlabel(f"{xlab} (county average)\n67 counties · Spearman ρ = {rho:+.2f}", fontsize=9.5)

        ax = axes[1, j]
        cp.style(ax)
        yfmt(ax)
        x, y = p[f"x_{k}"].to_numpy(), p[f"y_{k}"].to_numpy()
        ax.scatter(x, y, s=4, color=color, alpha=0.22, linewidth=0, zorder=2, rasterized=True)
        bx, by = cp.binned_median(x, y)
        ax.plot(bx, by, color=cp.INK, linewidth=2, zorder=4, solid_capstyle="round")
        rho = spearmanr(x, y)[0]
        ax.set_title(f"Precincts · {ylab}", loc="left", fontsize=11.5, fontweight="bold", color=cp.INK)
        ax.set_ylabel("points of registered voters", fontsize=9)
        ax.set_xlabel(f"{xlab}\n{len(p):,} precincts · Spearman ρ = {rho:+.2f}", fontsize=9.5)
        lo, hi = np.percentile(y, [0.5, 99.5])
        pad = 0.08 * (hi - lo)
        ax.set_ylim(lo - pad, hi + pad)
    axes[1, 0].plot([], [], color=cp.INK, linewidth=2, label="median within exposure bands")
    axes[1, 0].legend(loc="upper left", frameon=False, fontsize=9)
    fig.suptitle("Pennsylvania, 2020 → 2024: change in turnout against nearby campaign events", x=0.01, ha="left",
                 fontsize=15, fontweight="bold", color=cp.INK, y=0.995)
    fig.text(0.01, 0.948, "y = 2024 minus 2020, in percentage points of registered voters (0 = no change). Same precinct "
             "in both years, so each place's long-standing lean drops out. Exposure as in the 2024 plots, log scale.",
             fontsize=9.5, color=cp.INK2)
    fig.text(0.01, 0.005, "Sources: PA Department of State, 2020 and 2024 General precinct returns and registration; FEC 2023-24. "
             f"Left out: {counts['redrawn']} probably redrawn precincts, {counts['small']} with under {MIN_REG} registered voters.",
             fontsize=8.5, color=cp.INK2)
    fig.tight_layout(rect=(0, 0.02, 1, 0.94), h_pad=2.2, w_pad=2.0)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT, dpi=160, facecolor=cp.SURFACE)
    c[["county", "registered_2020", "registered_2024", "votes_2020", "votes_2024", "dem_2020", "dem_2024", "rep_2020",
       "rep_2024", "x_all", "x_dem", "x_rep", "y_all", "y_dem", "y_rep"]].round(5).to_csv(OUT.with_suffix(".csv"), index=False)
    print(counts)
    for k, n in NUM.items():
        s = c[f"{n}_2024"].sum() / c["registered_2024"].sum() - c[f"{n}_2020"].sum() / c["registered_2020"].sum()
        print(k, "county rho %+.2f" % spearmanr(c[f"x_{k}"], c[f"y_{k}"])[0],
              "precinct rho %+.2f" % spearmanr(p[f"x_{k}"], p[f"y_{k}"])[0], "statewide change %+.2f pts" % (100 * s))
    for name in ("Philadelphia", "Allegheny"):
        r = c[c["county"] == name].iloc[0]
        print(name, {k: round(100 * r[f"y_{k}"], 2) for k in NUM})
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
