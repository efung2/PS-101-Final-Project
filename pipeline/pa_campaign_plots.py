#!/usr/bin/env python3
"""Turnout against campaign-event exposure in Pennsylvania 2024: six scatter plots.

Run after pa_convert.py and pa_features.py. Writes docs/data/pa-campaigns/campaign-turnout.png
(and a .csv with the plotted county values).

Exposure is the measure used in the PA 2024 study (pa_features.py): for each precinct, the sum over
a side's campaign event venues (FEC venue rentals, located by ZIP code) of exp(-distance / 15 km).
A venue next door counts about 1, one 15 km away about 0.37, one 45 km away about 0.05.

Columns: all votes for President vs both sides' exposure; Harris votes vs Democratic-side exposure;
Trump votes vs Republican-side exposure. Each is divided by registered voters, so the three y-values
are turnout, "turnout for Harris" and "turnout for Trump" (the last two add up to about the first).
Rows: counties (registered-voter totals; exposure is the registered-voter-weighted mean of the
county's precincts) and precincts.
"""
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
from scipy.stats import spearmanr  # noqa: E402

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import pa_eforensics as pe  # noqa: E402

ROOT = HERE.parent
OUT = ROOT / "docs" / "data" / "pa-campaigns" / "campaign-turnout.png"

INK, INK2, GRID, SURFACE = "#1B1B1B", "#5F5E5A", "#E6E5E1", "#FFFFFF"
COLS = [
    ("all", "Turnout (all votes for President)", "Campaign events nearby, both sides", "#12325C"),
    ("dem", "Harris votes ÷ registered voters", "Democratic-side campaign events nearby", "#2A78D6"),
    ("rep", "Trump votes ÷ registered voters", "Republican-side campaign events nearby", "#D2502A"),
]


def frames():
    u = pe.load_units()
    u = u[u["usable"]].copy()
    u["x_all"] = u["events_dem"] + u["events_rep"]
    u["x_dem"], u["x_rep"] = u["events_dem"], u["events_rep"]
    u["n_all"], u["n_dem"], u["n_rep"] = u["votes"], u["pres_dem"], u["pres_rep"]
    p = u.copy()
    for k in ("all", "dem", "rep"):
        p[f"y_{k}"] = p[f"n_{k}"] / p["registered"]
    g = u.assign(**{f"wx_{k}": u[f"x_{k}"] * u["registered"] for k in ("all", "dem", "rep")}).groupby("county")
    c = g[["registered", "n_all", "n_dem", "n_rep", "wx_all", "wx_dem", "wx_rep"]].sum().reset_index()
    for k in ("all", "dem", "rep"):
        c[f"x_{k}"] = c[f"wx_{k}"] / c["registered"]
        c[f"y_{k}"] = c[f"n_{k}"] / c["registered"]
    return c, p


def binned_median(x, y, bins=18):
    edges = np.quantile(np.log10(x), np.linspace(0, 1, bins + 1))
    idx = np.clip(np.digitize(np.log10(x), edges[1:-1]), 0, bins - 1)
    xs = np.array([np.median(x[idx == b]) for b in range(bins)])
    ys = np.array([np.median(y[idx == b]) for b in range(bins)])
    return xs, ys


def style(ax):
    ax.set_facecolor(SURFACE)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(GRID)
    ax.tick_params(colors=INK2, labelsize=9, length=0)
    ax.grid(True, color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)
    ax.yaxis.set_major_formatter(matplotlib.ticker.PercentFormatter(1.0, decimals=0))
    ax.set_xscale("log")
    ax.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f"{v:g}"))


def main():
    c, p = frames()
    plt.rcParams.update({"font.family": "DejaVu Sans", "text.color": INK, "axes.labelcolor": INK2})
    fig, axes = plt.subplots(2, 3, figsize=(15, 9.6), facecolor=SURFACE)
    for j, (k, ylab, xlab, color) in enumerate(COLS):
        # counties
        ax = axes[0, j]
        style(ax)
        sz = 12 + 260 * c["registered"] / c["registered"].max()
        ax.scatter(c[f"x_{k}"], c[f"y_{k}"], s=sz, color=color, alpha=0.8, edgecolor=SURFACE, linewidth=1.2, zorder=3)
        for name in ("Philadelphia", "Allegheny"):
            r = c[c["county"] == name].iloc[0]
            ax.annotate(name, (r[f"x_{k}"], r[f"y_{k}"]), xytext=(-12, -3), textcoords="offset points", fontsize=9,
                        color=INK2, ha="right")
        rho = spearmanr(c[f"x_{k}"], c[f"y_{k}"])[0]
        ax.set_title(f"Counties · {ylab}", loc="left", fontsize=11.5, fontweight="bold", color=INK)
        ax.set_xlabel(f"{xlab} (county average)\n67 counties · Spearman ρ = {rho:+.2f}", fontsize=9.5)
        # precincts
        ax = axes[1, j]
        style(ax)
        x, y = p[f"x_{k}"].to_numpy(), p[f"y_{k}"].to_numpy()
        ax.scatter(x, y, s=4, color=color, alpha=0.22, linewidth=0, zorder=2, rasterized=True)
        bx, by = binned_median(x, y)
        ax.plot(bx, by, color=INK, linewidth=2, zorder=4, solid_capstyle="round")
        rho = spearmanr(x, y)[0]
        ax.set_title(f"Precincts · {ylab}", loc="left", fontsize=11.5, fontweight="bold", color=INK)
        ax.set_xlabel(f"{xlab}\n{len(p):,} precincts · Spearman ρ = {rho:+.2f}", fontsize=9.5)
        lo, hi = np.percentile(y, [0.2, 99.8])
        ax.set_ylim(max(0, lo - 0.03), min(1.05, hi + 0.03))
    axes[1, 0].plot([], [], color=INK, linewidth=2, label="median within exposure bands")
    axes[1, 0].legend(loc="upper left", frameon=False, fontsize=9)
    fig.suptitle("Pennsylvania 2024: turnout against nearby campaign events", x=0.01, ha="left", fontsize=15,
                 fontweight="bold", color=INK, y=0.995)
    fig.text(0.01, 0.948, "Exposure = sum over a side's FEC-recorded event venues of exp(−distance ÷ 15 km), log scale. "
             "y = votes ÷ registered voters. Raw associations only: no controls for urban/rural, history or demographics.",
             fontsize=9.5, color=INK2)
    fig.text(0.01, 0.005, "Sources: Pennsylvania Department of State (2024 precinct returns and registration); FEC 2023-24 "
             "operating expenditures and committee file; U.S. Census Bureau 2020 voting districts. Dot size (top row) = registered voters.",
             fontsize=8.5, color=INK2)
    fig.tight_layout(rect=(0, 0.02, 1, 0.94), h_pad=2.2, w_pad=2.0)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(OUT, dpi=160, facecolor=SURFACE)
    c[["county", "registered", "n_all", "n_dem", "n_rep", "x_all", "x_dem", "x_rep", "y_all", "y_dem", "y_rep"]].round(5) \
        .to_csv(OUT.with_suffix(".csv"), index=False)
    for k in ("all", "dem", "rep"):
        print(k, "county rho %+.2f" % spearmanr(c[f"x_{k}"], c[f"y_{k}"])[0],
              "precinct rho %+.2f" % spearmanr(p[f"x_{k}"], p[f"y_{k}"])[0])
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
