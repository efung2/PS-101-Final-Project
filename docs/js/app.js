/* Precinct Review: static viewer for precomputed anomaly checks. No build step, no dependencies. */
(function () {
  "use strict";

  const $ = (s, el) => (el || document).querySelector(s);
  const app = $("#app");
  const tip = $("#tip");
  const cache = new Map();
  const S = { datasets: [], ds: null, summary: null, calib: null, state: null, stateData: null, contest: null,
              metric: "share", q: "", qmode: "remain", fsig: "share" };

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nf = new Intl.NumberFormat("en-US");
  const fmt = (n) => (n == null ? "–" : nf.format(n));
  const pct = (x, d = 1) => (x == null ? "–" : (x * 100).toFixed(d) + "%");
  const zf = (z) => (z == null ? "–" : (z > 0 ? "+" : "") + z.toFixed(2));
  const qf = (q) => (q == null ? "–" : q < 1e-6 ? "< 0.000001" : q < 0.001 ? q.toExponential(1) : q.toFixed(3));
  const cssv = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  const SIG = {
    share: { label: "Vote share", letter: "S" },
    under: { label: "Under-votes", letter: "U" },
    mode: { label: "Voting mode", letter: "M" },
    turnout: { label: "Turnout", letter: "R" },
    cross: { label: "Cross-race gap", letter: "X" },
  };
  const LETTER2SIG = { S: "share", U: "under", M: "mode", R: "turnout", X: "cross" };
  const SIGNALS = ["share", "under", "mode", "turnout", "cross"];
  const VERDICT = {
    P: { short: "Remains", long: "Remains for human review" },
    T: { short: "Multiple testing", long: "Ruled out: not significant once the number of precincts tested is accounted for" },
    E: { short: "Ordinary variation", long: "Ruled out: within the normal spread of real precincts (empirical null)" },
    C: { short: "Cluster", long: "Ruled out: part of a group of similar precincts" },
    L: { short: "Same in other race", long: "Explained: the precinct shows the same pattern in the other race" },
  };

  async function getJSON(path) {
    if (cache.has(path)) return cache.get(path);
    const p = fetch(path).then((r) => { if (!r.ok) throw new Error(path + " (" + r.status + ")"); return r.json(); });
    cache.set(path, p);
    try { return await p; } catch (e) { cache.delete(path); throw e; }
  }

  /* ---------------------------------------------------------------- theme */
  const root = document.documentElement;
  try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch (e) {}
  $("#theme").addEventListener("click", () => {
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try { localStorage.setItem("theme", root.dataset.theme); } catch (e) {}
    route(true);
  });

  /* ---------------------------------------------------------------- tooltip */
  function showTip(html, ev) {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
    if (y + h > innerHeight - 8) y = ev.clientY - h - 14;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  const hideTip = () => { tip.hidden = true; };

  /* ---------------------------------------------------------------- bootstrap */
  async function init() {
    try {
      const idx = await getJSON("data/datasets.json");
      S.datasets = idx.datasets || [];
      if (!S.datasets.length) throw new Error("No datasets found. Run the pipeline first (see README).");
      renderTabs();
      addEventListener("hashchange", () => route());
      route();
    } catch (e) {
      app.innerHTML = '<div class="panel"><h2>No data yet</h2><p class="muted">' + esc(e.message) + "</p></div>";
    }
  }

  function renderTabs() {
    $("#tabs").innerHTML = S.datasets.map((d) =>
      '<button class="tab" role="tab" data-id="' + esc(d.id) + '" aria-selected="false" title="' + esc(d.label) + '">' + esc(d.short) + "</button>").join("");
    $("#tabs").onclick = (e) => {
      const b = e.target.closest(".tab");
      if (!b) return;
      setDataset(b.dataset.id).then(() => {
        const v = (location.hash.replace(/^#\/?/, "") || "start").split("/")[0];
        const next = v === "explore" || v === "reliability" ? "#/" + v : "#/results";
        if (location.hash === next) route(); else location.hash = next;
      });
    };
  }

  async function setDataset(id) {
    const d = S.datasets.find((x) => x.id === id) || S.datasets[0];
    if (S.ds && S.ds.id === d.id && S.summary) return;
    S.ds = d;
    [S.summary, S.calib] = await Promise.all([getJSON(d.path + "/summary.json"), getJSON(d.path + "/calibration.json")]);
    S.state = null; S.stateData = null; S.contest = null;
    document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.id === d.id)));
  }

  async function loadState(code) {
    if (S.state === code && S.stateData) return;
    S.stateData = await getJSON(S.ds.path + "/states/" + code + ".json");
    S.state = code;
  }

  /* ---------------------------------------------------------------- router */
  async function route(keep) {
    hideTip();
    const parts = (location.hash.replace(/^#\/?/, "") || "start").split("/");
    const view = parts[0] === "overview" ? "results" : parts[0];
    const RES = view === "results" || view === "explore" || view === "reliability";
    const navKey = RES ? "results" : ["findings", "pa2024", "eforensics", "method"].includes(view) ? view : "start";
    document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.r === navKey));
    $("#tabsrow").hidden = !RES;
    try {
      if (parts[0] === "race" && parts[1]) { await setDataset(parts[1]); history.replaceState(null, "", "#/results"); return route(keep); }
      if (!S.summary) await setDataset(S.datasets[0].id);
      if (view === "explore") {
        const st = parts[1] && S.summary.states.some((s) => s.code === parts[1]) ? parts[1]
          : (S.summary.states.find((s) => s.analyzed_contests) || S.summary.states[0]).code;
        await loadState(st);
        const keys = Object.keys(S.stateData.contests);
        S.contest = parts[2] && S.stateData.contests[decodeURIComponent(parts[2])] ? decodeURIComponent(parts[2])
          : (keys.find((k) => S.stateData.contests[k].rows) || keys[0]);
        renderExplore(parts[3] ? decodeURIComponent(parts[3]) : null);
      } else if (view === "eforensics") await renderEforensics();
      else if (view === "pa2024") await renderPA2024(parts[1]);
      else if (view === "reliability") renderReliability();
      else if (view === "method") { renderMethod(); if (parts[1] === "sources") { const el = $("#sources"); if (el) { el.scrollIntoView(); keep = true; } } }
      else if (view === "results") renderOverview();
      else if (view === "findings") await renderFindings();
      else await renderStart();
    } catch (e) {
      app.innerHTML = '<div class="panel"><h2>Could not load this page</h2><p class="muted">' + esc(e.message) + "</p></div>";
    }
    if (keep !== true) scrollTo(0, 0);
  }

  /* ---------------------------------------------------------------- page furniture */
  const TAG = {
    data: ["Data only", "Numbers and graphs straight from official files. No model, no judgement about anomalies."],
    ours: ["Our checks", "Our model: each precinct is compared with comparable precincts and must survive several checks before it is listed."],
    ef: ["eforensics", "Walter Mebane's fraud model: his published numbers, or our Python re-implementation of it."],
    sim: ["Simulated fraud", "Elections we generated ourselves, with fraud planted on purpose, to measure false alarms and catches."],
  };
  function tags() {
    return '<div class="tags">' + Array.from(arguments).map((k) => '<span class="tag t-' + k + '" title="' + esc(TAG[k][1]) + '">' + esc(TAG[k][0]) + "</span>").join("") + "</div>";
  }
  function subnav(items, cur, base, label) {
    return '<nav class="subnav" aria-label="' + esc(label) + '">' + items.map(([k, l]) => '<a href="' + base + k + '"' + (k === cur ? ' class="on" aria-current="page"' : "") + ">" + esc(l) + "</a>").join("") + "</nav>";
  }
  function pager(items, cur, base) {
    const i = items.findIndex(([k]) => k === cur), prev = items[i - 1], next = items[i + 1];
    return '<div class="pager">' + (prev ? '<a href="' + base + prev[0] + '">← ' + esc(prev[1]) + "</a>" : "<span></span>") +
      (next ? '<a href="' + base + next[0] + '">' + esc(next[1]) + " →</a>" : "<span></span>") + "</div>";
  }

  const RACE = {
    "pa-2024": { what: "Pennsylvania's 2024 presidential race (Harris vs Trump), rebuilt from the state's own precinct files, with registered voters so turnout can be checked and the U.S. Senate race as the second race on the ballot.", t: ["ours", "sim"],
      more: 'The <a href="#/pa2024">Pennsylvania 2024</a> tab adds precinct history, campaign activity, eforensics and head-to-head simulations for this race.' },
    "pa-2024-house": { what: "Pennsylvania's 17 U.S. House races in 2024, from the same state files, with the presidential race as the second race on the ballot.", t: ["ours", "sim"],
      more: 'Campaign spending for these races is on <a href="#/pa2024/house">Pennsylvania 2024 → House &amp; spending</a>.' },
    "house-2018": { what: "Every 2018 U.S. House race with one Democrat and one Republican, from MIT Election Lab precinct returns.", t: ["ours", "sim"] },
    "senate-2018": { what: "The 2018 U.S. Senate races, from MIT Election Lab precinct returns, with the 2018 House race as the second race on the ballot.", t: ["ours", "sim"] },
    "senate-2020": { what: "The 2020 U.S. Senate races, from MIT Election Lab precinct returns.", t: ["ours", "sim"] },
    "senate-2020-vtd": { what: "The 2020 U.S. Senate races on Census voting districts (ALARM Project and VEST), the same units eforensics was run on.", t: ["ours", "sim"],
      more: 'The two methods are compared on <a href="#/eforensics">eforensics 2020</a>.' },
  };
  function resultsHead(cur) {
    const d = S.ds, info = RACE[d.id] || { what: d.label, t: ["ours"] };
    return subnav([["results", "Summary"], ["explore", "Explore precincts"], ["reliability", "Reliability"]], cur, "#/", "Results views") +
      '<div class="racenote">' + tags.apply(null, info.t) + "<p><b>" + esc(d.short) + ":</b> " + esc(info.what) + " " + fmt(d.precincts) + " precincts" + (d.states > 1 ? " in " + fmt(d.states) + " states" : "") + "." + (info.more ? " " + info.more : "") + "</p></div>";
  }

  /* ---------------------------------------------------------------- final results */
  async function renderFindings() {
    const J = async (p) => { try { return await getJSON(p); } catch (e) { return null; } };
    const [D, SM, HS, CP, EF] = await Promise.all([J("data/pa-2024-study/study.json"), J("data/pa-2024-study/sim.json"), J("data/pa-2024-study/house.json"),
      J("data/pa-campaigns/campaign.json"), J("data/eforensics-senate-2020/comparison.json")]);
    if (!D || !SM) { app.innerHTML = '<div class="panel"><h2>Could not load the results</h2></div>'; return; }
    const M = D.mebane, st = {}; D.ours.stages.forEach((s) => (st[s.key] = s));
    const sc = (k) => SM.scenarios.find((s) => s.key === k), c0 = sc("clean_none"), fr = sc("fraud");
    const ef = [Math.round(M.table3.fraud_votes), Math.round(M.table2.fraud_votes)];
    const phlLeft = D.review.filter((r) => r.county === "Philadelphia" && r.remains_after_campaign).length;
    const r2 = (x) => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(2);
    const slide = (a, b) => '<a href="slides.html#' + a + '">' + (b ? "slides " + a + "–" + b : "slide " + a) + "</a>";
    const F = (n, title, t, body, src) => '<div class="finding"><div class="fn">' + n + '</div><div><h3>' + title + "</h3>" + tags.apply(null, t) + body + '<p class="src">' + src + "</p></div></div>";

    let h = "<h1>Final results</h1>" +
      "<p class='lead'>Everything we found, on one page. Our <a href=\"slides.html\">slides</a> walk through the data sources and method; this page brings together the results from the website's model, the simulations and the campaign data we examined.</p>";

    h += '<div class="grid2">' +
      '<div class="panel verdict"><div class="vh"><span class="hb">H1</span><span class="vtag part">Partly supported</span></div>' +
      "<p><b>Hypothesis:</b> accounting for legitimate campaign activity explains some of eforensics' \"fraudulent votes\", so predicted fraud is lower.</p>" +
      "<p><b>Result:</b> the votes called into question fell from " + fmt(ef[0]) + "–" + fmt(ef[1]) + " to about " + fmt(Math.round(st.campaign.votes_above)) + ". But it was each precinct's own <b>history</b> (its 2020 result and turnout, population and registration) that did the explaining. Campaign events, measured from FEC records, added almost nothing.</p></div>" +
      '<div class="panel verdict"><div class="vh"><span class="hb">H2</span><span class="vtag yes">Supported</span></div>' +
      "<p><b>Hypothesis:</b> even a better model can only point to places worth checking; small fraud in a single precinct stays hard to identify.</p>" +
      "<p><b>Result:</b> in a simulated election with " + fr.planted + " planted frauds, our checks caught " + fr.ours.caught + " with " + fr.ours.false + " false alarms. eforensics caught " + fmt(fr.eforensics.caught) + " but also flagged " + fmt(fr.eforensics.false) + " clean precincts. Neither found small frauds reliably.</p></div></div>";

    h += '<div class="panel"><h2>The numbers in brief</h2><div class="kv">' +
      "<div><div class='k'>eforensics, as published</div><div class='v hot'>" + fmt(ef[0]) + "–" + fmt(ef[1]) + "</div><div class='n'>\"fraudulent\" votes in PA 2024 (Mebane 2025); the margin was " + fmt(M.margin) + "</div></div>" +
      "<div><div class='k'>Our checks</div><div class='v'>" + fmt(Math.round(st.campaign.votes_above)) + "</div><div class='n'>leader votes above expectation, in " + fmt(st.campaign.precincts) + " precincts</div></div>" +
      "<div><div class='k'>Clean simulated election</div><div class='v'>" + fmt(c0.eforensics.flag) + " <span class='vs2'>vs</span> " + fmt(c0.ours.flag) + "</div><div class='n'>precincts flagged by eforensics vs our checks, with no fraud at all</div></div>" +
      "<div><div class='k'>" + fr.planted + " planted frauds</div><div class='v'>" + fmt(fr.eforensics.caught) + " <span class='vs2'>vs</span> " + fmt(fr.ours.caught) + "</div><div class='n'>caught by eforensics (" + fmt(fr.eforensics.false) + " false alarms) vs ours (" + fr.ours.false + " false alarms)</div></div>" +
      "</div></div>";

    h += '<div class="panel"><h2>Finding by finding</h2>';
    h += F(1, "Far fewer votes are called into question", ["ours", "ef"],
      "<p>eforensics put " + fmt(M.table3.fraud_precincts) + "–" + fmt(M.table2.fraud_precincts) + " of Pennsylvania's precincts in a fraud class and estimated " + fmt(ef[0]) + "–" + fmt(ef[1]) + " \"fraudulent\" votes, larger than the " + fmt(M.margin) + "-vote margin. Our checks left " + fmt(st.pipeline.precincts) + " precincts after the standard steps and " + fmt(st.campaign.precincts) + " after accounting for history and campaign activity, with about " + fmt(Math.round(st.campaign.votes_above)) + " leader votes above expectation. These are leads for checking records, not evidence of fraud.</p>",
      'Website: <a href="#/pa2024/summary">Pennsylvania 2024 → Summary</a>');
    h += F(2, "Precinct history, not campaigning, did the explaining", ["ours"],
      "<p>Adding each precinct's history removed " + (st.pipeline.precincts - st.history.precincts) + " of the " + fmt(st.pipeline.precincts) + " precincts (" + fmt(st.pipeline.precincts) + " → " + fmt(st.history.precincts) + "). Adding nearby campaign events on top changed nothing (" + fmt(st.history.precincts) + " → " + fmt(st.campaign.precincts) + "). A place that always votes a certain way is not suspicious for doing so again.</p>",
      'Website: <a href="#/pa2024/campaigns">Campaigns &amp; turnout → Step 4</a>');
    if (CP) {
      const L = CP.levels_2024, C = CP.change;
      h += F(3, "Campaign events did not line up with extra turnout", ["data"],
        "<p>In 2024, Harris did better where Democrats held events (precinct rank correlation " + r2(L.dem.precinct_rho) + ") and Trump worse where Republicans did (" + r2(L.rep.precinct_rho) + "). That reflects geography: events cluster in cities. Comparing each precinct with itself in 2020, statewide turnout changed by " + sg(C.statewide.all, 2) + " points, and it rose <i>less</i> where campaigns held more events (" + r2(C.all.precinct_rho) + "). Within the same county the link is close to zero (" + r2(C.within_county_precinct_rho.all) + ").</p>",
        'Website: <a href="#/pa2024/campaigns">Pennsylvania 2024 → Campaigns &amp; turnout</a>');
    }
    h += F(4, "TV ads follow each side's supporters", ["data"],
      "<p>In the five TV markets with both AdImpact spending and Wesleyan Media Project ad counts (Philadelphia, Pittsburgh, Harrisburg, Wilkes-Barre–Scranton and Johnstown–Altoona), a market's balance of pro-Harris ads tracked Harris votes per registered voter (r = +0.75), and pro-Trump ads tracked Trump votes (r = +0.70). Against Trump votes per registered <i>Republican</i> the link nearly vanishes (r = +0.08), and total ad airings showed no relation to turnout.</p>" +
      "<p>Our reading: campaigns aim ads at people already likely to vote for them. That raises the leader's vote share, the same signal eforensics treats as \"stolen votes\". With only five markets this is suggestive, not proof, so ad data was left out of the model.</p>",
      "Slides: " + slide(5, 11));
    h += F(5, "FEC records give usable event locations", ["data"],
      "<p>Most large FEC payments (such as a $43.3 million media buy paid to a firm in Atlanta) say nothing about where campaigning happened. But venue rentals do: a $1,750 Harris campaign site rental at the Community College of Philadelphia matches a voter-registration event reported by the <i>Philadelphia Inquirer</i>. Because FEC filings are official and cover the whole state, they became the campaign data in our model (79 venues).</p>",
      "Slides: " + slide(12, 14) + ' · Website: <a href="#/pa2024/campaigns">Campaigns &amp; turnout</a>');
    h += F(6, "Campaign event counts barely relate to county turnout", ["data"],
      "<p>FairVote's list of 62 Pennsylvania campaign events (August 23 – November 4, 2024) shows little relation between events per registered voter and turnout across counties. Among the counties eforensics singles out, three stand out: Philadelphia (low turnout), Butler (where Trump was shot at a July 2024 rally) and Bedford (the most events per person in the state).</p>",
      "Slides: " + slide(16, 17));
    h += F(7, "Counties with small precincts look riskier", ["data"],
      "<p>Seven of the nine counties eforensics singles out have smaller precincts than the state average of 1,003 registered voters: Huntingdon (495), Bradford (644), Philadelphia (656), Wyoming (658), Venango (756), Northumberland (771) and Bedford (845). Only Butler (1,518) and Franklin (1,438) are above average. Small precincts swing more by chance, so more of them look extreme to a model that hunts for unusual turnout and vote shares.</p>",
      "Slides: " + slide(18));
    h += F(8, "Philadelphia's \"fraud\" has ordinary explanations", ["ef", "ours", "data"],
      "<p>eforensics placed 118 of Philadelphia's roughly 1,700 precincts (about 7%) in its incremental-fraud class, estimating about 8,300 manufactured and 14,400 stolen votes (Mebane 2025, p. 10). Both signals have plain explanations: a very high leader share in the state's most urban, most Democratic county, and a wide spread of turnout among unusually small precincts. Mebane himself says only some of these may stem from malevolent distortions. After our checks, " + (phlLeft === 1 ? "one Philadelphia precinct remains" : phlLeft + " Philadelphia precincts remain") + " on the review list.</p>",
      "Slides: " + slide(15) + ", " + slide(19) + ' · Website: <a href="#/pa2024/data">Precincts &amp; data</a>');
    if (HS && HS.between) {
      const b = HS.between.spending_only;
      h += F(9, "In the House races, spending explains little", ["data", "ours"],
        "<p>Across " + HS.between.n + " contested districts, doubling a Democrat's spending relative to the Republican moved the House-versus-Harris gap by " + sg(b.slope_per_doubling, 2) + " points (± " + b.se_per_doubling.toFixed(2) + "; R² " + b.r2.toFixed(2) + "). Unusual House precincts went from " + HS.stages.pipeline + " to " + HS.stages.history + " after history and " + HS.stages.spending + " after spending.</p>",
        'Website: <a href="#/pa2024/house">Pennsylvania 2024 → House &amp; spending</a>');
    }
    if (EF && EF.census) {
      const T = EF.census.totals, g = EF.sim && EF.sim.scenarios ? EF.sim.scenarios.find((s) => s.planted === 0) : null;
      h += F(10, "The same pattern nationally", ["ours", "ef", "sim"],
        "<p>On " + fmt(T.units) + " Census voting districts in " + T.states + " states (2020 U.S. Senate), our version of eforensics put " + fmt(T.flag_05) + " (" + Math.round(100 * T.flag_05 / T.units) + "%) in a fraud class; our checks left " + T.ours_remain + ", and only " + T.ef05_and_ours_remain + " of those overlap." +
        (g ? " In a simulated Georgia election with no fraud, eforensics flagged " + fmt(g.eforensics.flag_05) + " of " + fmt(g.units) + " districts and our checks " + g.ours.remain + "." : "") + "</p>",
        'Website: <a href="#/eforensics">eforensics 2020</a>');
    }
    h += "</div>";

    h += '<div class="callout"><b>What this means.</b> eforensics\' fraud classes pick up ordinary features of elections: partisan geography, turnout that differs from place to place, small precincts and campaigns targeting their own supporters. Its vote totals should not be read as estimates of fraud. Comparing each precinct with similar precincts and with its own history gives a short list that officials could actually check. Neither approach can prove fraud, or its absence; canvasses, audits and recounts do that.</div>';

    h += '<div class="panel"><h2>Limits and next steps</h2><ul class="tight muted">' +
      "<li><b>Campaign data is partial.</b> FEC venue rentals miss canvassing, field offices and outside groups. Field-office locations (Whyard and Darr 2025) and detailed AdImpact data were requested but not received; ad data covers only five TV markets.</li>" +
      "<li><b>Our eforensics is a re-implementation.</b> We did not run the authors' R package, and some of our eforensics runs did not fully converge, so its figures are not Mebane's statistics.</li>" +
      "<li><b>Simulations rest on our assumptions</b> about clean elections, campaign effects and how fraud is committed.</li>" +
      "<li><b>Next steps:</b> run the authors' R package; add field-office and market-level ad data; repeat the 2020 → 2024 comparison in other states; and test Mebane's July 2026 revision, which shifted emphasis from Huntingdon to Bradford County (" + slide(15) + ").</li></ul></div>";

    h += '<div class="panel"><h2>Where to dig deeper</h2><div class="digs">' +
      '<a href="#/pa2024"><b>Pennsylvania 2024</b><span>The full study, section by section</span></a>' +
      '<a href="#/pa2024/sims"><b>Simulated fraud</b><span>Every scenario, type and size</span></a>' +
      '<a href="#/results"><b>Results by race</b><span>Any race, any precinct</span></a>' +
      '<a href="slides.html"><b>Slides</b><span>Data sources and method</span></a>' +
      '<a href="#/method/sources"><b>Sources</b><span>Every dataset and paper</span></a></div></div>';
    app.innerHTML = h;
  }

  /* ---------------------------------------------------------------- start here */
  async function renderStart() {
    let D = null, SM = null;
    try { D = await getJSON("data/pa-2024-study/study.json"); } catch (e) { D = null; }
    try { SM = await getJSON("data/pa-2024-study/sim.json"); } catch (e) { SM = null; }
    const ck = (on, k) => (on ? '<td class="mk"><span class="tick t-' + k + '" role="img" aria-label="' + esc(TAG[k][0]) + '">✓</span></td>' : '<td class="mk"><span class="sr">–</span></td>');
    const row = (href, name, what, t) => "<tr><td><a href=\"" + href + "\">" + name + "</a></td><td class='wrap-ok'>" + what + "</td>" + ["data", "ours", "ef", "sim"].map((k) => ck(t.includes(k), k)).join("") + "</tr>";
    const grp = (label) => '<tr class="grp"><td colspan="6">' + label + "</td></tr>";

    let h = "<h1>Can we flag election anomalies without crying fraud?</h1>" +
      "<p class='lead'>This site looks for unusual precincts in U.S. election results and asks how many of them have ordinary explanations. Its main case is Pennsylvania's 2024 presidential election, where Walter Mebane's <i>eforensics</i> model estimated more than 200,000 \"fraudulent\" votes. We test whether legitimate campaign activity and each precinct's own history explain those patterns instead.</p>";

    h += '<div class="grid2"><div class="panel"><h2>Research question</h2><p class="q">How does legitimate campaign activity affect predictions of voter fraud?</p>' +
      '<div class="hyp"><span class="hb">H1</span><div><b>Campaign activity explains some "fraud".</b> If proxies for campaigning are in the model, some "fraudulent votes" turn out to be legitimate, so predicted fraud is lower than in eforensics. In symbols: D = F + C + ε (deviation = fraud + campaigning + noise).</div></div>' +
      '<div class="hyp"><span class="hb">H2</span><div><b>Fraud stays hard to prove from vote counts.</b> Even a better model can only point to places worth checking; small fraud in one precinct will remain hard to identify.</div></div></div>';
    if (D) {
      const st = {}; D.ours.stages.forEach((s) => (st[s.key] = s));
      const M = D.mebane, c0 = SM && SM.scenarios ? SM.scenarios.find((s) => s.planted === 0 && s.eforensics) : null;
      h += '<div class="panel"><h2>What we found</h2><div class="kv one">' +
        "<div><div class='k'>eforensics, as published (Mebane 2025)</div><div class='v hot'>" + fmt(Math.round(M.table3.fraud_votes)) + "–" + fmt(Math.round(M.table2.fraud_votes)) + "</div><div class='n'>\"fraudulent\" votes in Pennsylvania 2024</div></div>" +
        "<div><div class='k'>Our checks, with precinct history and campaigns</div><div class='v'>" + fmt(Math.round(st.campaign.votes_above)) + "</div><div class='n'>votes for the leader above expectation, in " + fmt(st.campaign.precincts) + " precincts</div></div>" +
        (c0 ? "<div><div class='k'>Simulated election with no fraud at all</div><div class='v'>" + fmt(c0.eforensics.flag) + " <span class='vs2'>vs</span> " + fmt(c0.ours.flag) + "</div><div class='n'>precincts flagged by eforensics vs by our checks (all false alarms)</div></div>" : "") +
        "</div><p class='small' style='margin-top:10px'><b>H1:</b> partly supported: far fewer questioned votes, but precinct history, not campaign activity, did the explaining. <b>H2:</b> supported: neither method reliably caught small planted fraud.</p><p style='margin:10px 0 0'><a class='more-link' href=\"#/findings\">Read the Final results →</a></p></div>";
    }
    h += "</div>";

    h += '<div class="panel"><h2>How to use this site</h2><ol class="howto">' +
      '<li><b>Read <a href="#/findings">Final results</a></b> for every finding on one page, with links to the evidence.</li>' +
      '<li><b>Go deeper in <a href="#/pa2024">Pennsylvania 2024</a>.</b> Its Summary has the main result. The other sections, in order, cover campaigns and turnout (including the 2020 → 2024 graphs), House races and spending, simulated fraud, the eforensics re-run, and the precinct list with data notes. Use the buttons under the title, or the arrows at the bottom of each section.</li>' +
      '<li><b>Browse any race in <a href="#/results">Results by race</a>.</b> Pick a race in the row of buttons that appears under the menu. <i>Summary</i> shows how many precincts were screened and how many survived every check; click a row to open that precinct. <i>Explore precincts</i> plots every precinct against its peers. <i>Reliability</i> shows how the checks did on simulated elections.</li>' +
      '<li><b>See the two methods side by side in <a href="#/eforensics">eforensics 2020</a>:</b> both run on the same 73,678 census districts in 30 states, plus a simulation with known truth.</li>' +
      '<li><b>Check how anything was done in <a href="#/method">Method &amp; sources</a>,</b> which also lists every data source.</li>' +
      '<li><b>See our presentation in <a href="slides.html">Slides</a>:</b> the deck we presented in class, on the data sources we examined and our method. It can be downloaded as PowerPoint or PDF.</li></ol>' +
      "<p class='small'>Hover over (or tap) dots and bars for details. The Theme button switches between light and dark.</p></div>";

    h += '<div class="panel"><h2>What each page is based on</h2><p class="small">Every page and race is one or more of four kinds of evidence. The same labels appear at the top of each section.</p>' +
      '<div class="tagdefs">' +
      '<div><span class="tag t-data">Data only</span><p>Numbers and graphs straight from official files, such as the 2020 → 2024 campaign graphs and the House spending table. No model and no judgement about anomalies.</p></div>' +
      '<div><span class="tag t-ours">Our checks</span><p>The model we designed. Each precinct is compared with comparable precincts in its county. Anything unusual must survive multiple-testing control, the real spread of precincts, a cluster check and the other race on the ballot. In the Pennsylvania study it must also not be explained by its own history or nearby campaigning.</p></div>' +
      '<div><span class="tag t-ef">eforensics</span><p>Walter Mebane\'s fraud model, in two forms: <b>his published numbers</b> (Pennsylvania 2024 Summary) and <b>our Python re-implementation</b> (eforensics 2020, the Pennsylvania re-run and simulations). We did not run his R package, so our eforensics numbers are not the same statistics as his.</p></div>' +
      '<div><span class="tag t-sim">Simulated fraud</span><p>Elections we generated, where we know the truth. <b>Reliability</b> (every race) shifts single precincts by 5–30 points to test our checks. <b>Head-to-head</b> tests run both methods on the same fake elections: 180 planted frauds of three kinds in Pennsylvania, and planted fraud on Georgia\'s census districts.</p></div></div>' +
      '<div class="tw"><table class="guide"><tr><th>Where</th><th>What it answers</th><th class="mk">Data only</th><th class="mk">Our checks</th><th class="mk">eforensics</th><th class="mk">Simulated fraud</th></tr>' +
      row("#/findings", "Final results", "Every finding on one page: the hypotheses, the model, the simulations and the campaign data from our slides.", ["data", "ours", "ef", "sim"]) +
      grp('<a href="#/results">Results by race</a> <span class="small">(pick a race in the row of buttons; each has Summary, Explore and Reliability views)</span>') +
      S.datasets.map((d) => { const info = RACE[d.id] || { what: d.label, t: ["ours"] }; return row("#/race/" + encodeURIComponent(d.id), esc(d.short), esc(info.what), info.t); }).join("") +
      grp('<a href="#/pa2024">Pennsylvania 2024</a> <span class="small">(the main study)</span>') +
      row("#/pa2024/summary", "Summary", "How many votes eforensics calls into question, as published, against what survives our checks.", ["ours", "ef"]) +
      row("#/pa2024/campaigns", "Campaigns &amp; turnout", "Where the campaigns held events, how 2024 votes and the 2020 → 2024 change line up with them, and what campaign activity adds to our models.", ["data", "ours"]) +
      row("#/pa2024/house", "House &amp; spending", "Whether campaign spending explains unusual precincts in the 17 House races.", ["data", "ours"]) +
      row("#/pa2024/sims", "Simulated fraud", "Clean and fraudulent elections built on Pennsylvania's real precincts, run through both methods.", ["ours", "ef", "sim"]) +
      row("#/pa2024/eforensics", "eforensics re-run", "Our version of eforensics on the rebuilt data, with and without legitimate explanations.", ["ef"]) +
      row("#/pa2024/data", "Precincts &amp; data", "The precincts that survived our standard checks, and how the data were built.", ["data", "ours"]) +
      grp("Other pages") +
      row("#/eforensics", "eforensics 2020", "eforensics and our checks on the same 2020 Senate census districts, plus a simulation with known truth.", ["ours", "ef", "sim"]) +
      '<tr><td><a href="#/method">Method &amp; sources</a></td><td class="wrap-ok">How our checks work, step by step, and full data citations.</td><td colspan="4" class="small">Reference</td></tr>' +
      '<tr><td><a href="slides.html">Slides</a></td><td class="wrap-ok">Our class presentation: goal, hypothesis and the advertising, FEC, FairVote and precinct-size data we examined.</td><td colspan="4" class="small">Presentation</td></tr>' +
      "</table></div></div>";

    h += '<div class="panel"><h2>Words used on this site</h2><dl class="gloss">' +
      "<dt>Precinct</dt><dd>The smallest area for which votes are reported. Some datasets use Census voting districts, which closely follow precincts.</dd>" +
      "<dt>Peers</dt><dd>Comparable precincts: same race and county (or district), so each precinct is judged against its neighbours, not the whole state.</dd>" +
      "<dt>z-score</dt><dd>How many standard deviations a precinct sits from its peers. Beyond about 4 is very unusual by chance alone.</dd>" +
      "<dt>Screened</dt><dd>Flagged as unusual by the first test, before any cross-check.</dd>" +
      "<dt>Remains for review</dt><dd>Survived every check. A lead for checking official records, not a finding of fraud.</dd>" +
      "<dt>Turnout</dt><dd>Votes cast ÷ registered voters (or ÷ voting-age population where registration is not available).</dd>" +
      "<dt>Campaign exposure</dt><dd>For each precinct, a weighted count of nearby campaign-event venues from FEC spending records; a venue next door counts about 1, one 15 km away about 0.37.</dd>" +
      "<dt>\"Fraudulent\" votes</dt><dd>eforensics' own term for votes its model attributes to a fraud class. Mebane himself says many may reflect ordinary voter behaviour.</dd>" +
      "<dt>False alarm</dt><dd>A precinct flagged in a simulated election where we know no fraud happened.</dd></dl></div>";

    h += '<div class="callout"><b>Unusual is not the same as fraudulent.</b> Every flag on this site is a prompt to check official records. Neither our checks nor eforensics can show that anything improper happened; canvasses, audits and recounts are how results are verified.</div>';
    app.innerHTML = h;
  }

  /* ---------------------------------------------------------------- campaign exposure fifths */
  function drawFifths() {
    const el = $("#fifths"), CP = PA.camp; if (!el || !CP) return;
    const key = PA.fk === "within" ? "within" : "all", rows = CP.fifths[key];
    const SER = [["all", "Turnout", "--ink2"], ["dem", key === "within" ? "Democratic vote vs 2020" : "Harris 2024 vs Biden 2020", "--s1"], ["rep", "Trump 2024 vs 2020", "--flag"]];
    $("#fiflegend").innerHTML = SER.map(([k, l, c]) => '<span><i class="sq" style="background:var(' + c + ')"></i>' + esc(l) + "</span>").join("");
    const lim = Math.ceil(Math.max(...["all", "within"].flatMap((g) => CP.fifths[g].flatMap((r) => SER.map(([k]) => Math.abs(r[k]))))) * 2) / 2 + 0.5;
    const { w } = size(el), h = 300, pad = { l: 44, r: 10, t: 12, b: 48 };
    const Y = (v) => pad.t + ((lim - v) / (2 * lim)) * (h - pad.t - pad.b);
    const gw = (w - pad.l - pad.r) / 5, bw = Math.min(26, (gw - 14) / 3);
    let g = "";
    for (let v = -lim; v <= lim + 1e-9; v += lim > 2 ? 1 : 0.5) g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + (v === 0 ? "0" : sg(v, 1)) + "</text>";
    g += '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="' + cssv("--ink2") + '" stroke-width="1"/>';
    const lab = key === "within" ? ["Least vs county", "", "", "", "Most vs county"] : ["Least campaigned", "", "", "", "Most campaigned"];
    let bars = "";
    rows.forEach((r, i) => {
      const x0 = pad.l + i * gw + (gw - 3 * bw - 4) / 2;
      SER.forEach(([k, l, c], j) => {
        const v = r[k], y = Math.min(Y(v), Y(0)), hh = Math.max(1, Math.abs(Y(v) - Y(0)));
        bars += '<rect x="' + (x0 + j * (bw + 2)) + '" y="' + y + '" width="' + bw + '" height="' + hh + '" rx="2" fill="' + cssv(c) + '" data-t="' + esc("<b>Fifth " + r.fifth + "</b> (" + fmt(r.precincts) + " precincts, " + Math.round(100 * r.share_philadelphia) + "% in Philadelphia)<br>" + l + ": " + sg(v, 2) + " points" + (key === "within" ? " vs its county" : "")) + '"/>';
      });
      g += '<text x="' + (pad.l + i * gw + gw / 2) + '" y="' + (h - pad.b + 16) + '" text-anchor="middle">' + (i + 1) + "</text>" + (lab[i] ? '<text x="' + (pad.l + i * gw + gw / 2) + '" y="' + (h - pad.b + 30) + '" text-anchor="middle" class="sm">' + lab[i] + "</text>" : "");
    });
    g += '<text x="' + (pad.l - 34) + '" y="' + (pad.t + (h - pad.t - pad.b) / 2) + '" text-anchor="middle" transform="rotate(-90 ' + (pad.l - 34) + " " + (pad.t + (h - pad.t - pad.b) / 2) + ')">points</text>';
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 2) + '" text-anchor="middle">' + (key === "within" ? "Campaign exposure compared with the rest of the county, in fifths" : "Campaign exposure, in fifths of precincts") + "</text>";
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="Bar chart: change from 2020 to 2024 by fifth of campaign exposure">' + g + bars + "</svg>";
    const svg = $("svg", el);
    svg.onmousemove = (e) => { const r = e.target.closest("rect"); r ? showTip(r.dataset.t, e) : hideTip(); };
    svg.onmouseleave = hideTip;
    $("#fifseg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; PA.fk = b.dataset.k;
      document.querySelectorAll("#fifseg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); drawFifths(); };
  }

  /* ---------------------------------------------------------------- shared bits */
  function card(k, v, n, cls) { return '<div class="card' + (cls ? " " + cls : "") + '"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="n">' + n + "</div></div>"; }

  function verdictBadges(row) {
    const out = [];
    SIGNALS.forEach((m) => {
      const v = row[m + "_v"];
      if (!v) return;
      out.push('<span class="badge ' + (v === "P" ? "" : "ok") + '" title="' + esc(SIG[m].label + ": " + VERDICT[v].long) + '">' +
        esc(SIG[m].label) + ' · ' + esc(VERDICT[v].short) + "</span>");
    });
    return out.join(" ");
  }

  function expectedPersist() {
    const ce = S.summary.totals.chain_expected || {};
    let t = 0, any = false;
    Object.values(ce).forEach((v) => { if (v && v.persist != null) { t += v.persist; any = true; } });
    return any ? t : null;
  }

  /* ---------------------------------------------------------------- overview */
  function renderOverview() {
    const s = S.summary, t = s.totals, f = t.funnel || {};
    const any = f.any || { screened: 0, persist: 0 };
    const exp = expectedPersist();
    const hb = t.hb_assessed ? t.hb_assessed.share : t.assessed.share;
    app.innerHTML = resultsHead("results") +
      "<h1>" + esc(s.label) + "</h1>" +
      '<p class="muted">Every precinct is compared with comparable precincts. Anything unusual is screened, then has to survive several independent checks before it is listed for human review.</p>' +
      '<div class="cards">' +
      card("Precincts in file", fmt(t.precincts), fmt(t.states) + (t.states === 1 ? " state, " : " states, ") + fmt(t.analyzed_contests) + (t.analyzed_contests === 1 ? " race analysed" : " races analysed")) +
      card("Precincts assessed", fmt(hb), "vote-share comparison") +
      card("Screened as unusual", fmt(any.screened), "by any signal, before cross-checks") +
      card("Remain after all checks", fmt(any.persist), exp != null ? "about " + exp.toFixed(1) + " would remain in a clean simulated election" : "–", "accent") +
      "</div>" +
      '<div class="callout"><b>Unusual is not the same as fraudulent.</b> Most screened precincts are explained by the size of the test (many precincts, so some extremes by chance), by the ordinary diversity of real places, by groups of similar precincts, or by the same pattern appearing in another race on the same ballot. Precincts that remain still have everyday explanations to rule out first: special populations, merged or split precincts, reporting errors.</div>' +
      '<div class="panel"><h2>From screen to review list</h2><p class="small">How many precincts each check removes. Each bar is the number still standing after that check.</p>' +
      '<div class="controls"><div class="seg" role="group" aria-label="Signal" id="fseg"></div></div><div id="funnel"></div></div>' +
      '<div class="panel"><h2>Review queue</h2><p class="small">Click a row to open the precinct in Explore.</p>' +
      '<div class="controls"><div class="seg" role="group" aria-label="Show" id="qseg">' +
      '<button data-q="remain" aria-pressed="' + (S.qmode === "remain") + '">Remaining (' + fmt(any.persist) + ')</button>' +
      '<button data-q="all" aria-pressed="' + (S.qmode === "all") + '">All screened</button></div>' +
      '<input id="qf" type="search" placeholder="Filter by state, county or precinct" value="' + esc(S.q) + '"></div>' +
      '<div class="tw" style="max-height:540px"><table id="qt"></table></div></div>' +
      '<div class="panel"><h2>By state</h2><div class="tw"><table id="st"></table></div></div>';
    drawFunnelSeg(); drawFunnel(); drawQueue(); drawStates();
    $("#qf").addEventListener("input", (e) => { S.q = e.target.value; drawQueue(); });
    $("#qseg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.qmode = b.dataset.q;
      document.querySelectorAll("#qseg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); drawQueue(); };
  }

  function drawFunnelSeg() {
    const f = S.summary.totals.funnel || {};
    const sigs = SIGNALS.filter((m) => f[m] && (f[m].screened || (S.summary.totals.hb_assessed || {})[m] || m === "share"));
    if (!sigs.includes(S.fsig)) S.fsig = sigs[0];
    $("#fseg").innerHTML = sigs.map((m) => '<button data-m="' + m + '" aria-pressed="' + (m === S.fsig) + '">' + SIG[m].label + "</button>").join("");
    $("#fseg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; S.fsig = b.dataset.m; drawFunnelSeg(); drawFunnel(); };
  }

  function drawFunnel() {
    const f = (S.summary.totals.funnel || {})[S.fsig];
    if (!f) { $("#funnel").innerHTML = '<p class="empty">No data for this signal.</p>'; return; }
    const ce = (S.summary.totals.chain_expected || {})[S.fsig];
    const stages = [
      ["Screened as unusual", f.screened, "peer z-score of 4+, or significant in the hierarchical model"],
      ["Survive multiple-testing control", f.after_T, "Benjamini-Hochberg q < " + S.summary.params.fdr_q],
      ["Survive the empirical null", f.after_E, "still unusual against the real spread of precincts"],
      ["Not part of a cluster", f.after_C, "no excess of similar precincts nearby"],
    ];
    if (S.fsig === "share" && f.after_L != null) stages.push(["Not explained by the other race", f.after_L, "the other race on the ballot does not show the same pattern"]);
    stages.push(["Remain for review", f.persist, ce && ce.persist != null ? "clean simulated election: " + ce.persist.toFixed(1) : ""]);
    const mx = Math.max(1, f.screened);
    $("#funnel").innerHTML = '<div class="funnel">' + stages.map((s, i) =>
      '<div class="fr"><div class="fl">' + esc(s[0]) + '<span class="small">' + esc(s[2]) + '</span></div>' +
      '<div class="fb"><div class="bar' + (i === stages.length - 1 ? " last" : "") + '" style="width:' + Math.max(0.4, 100 * s[1] / mx) + '%"></div></div>' +
      '<div class="fv">' + fmt(s[1]) + "</div></div>").join("") + "</div>";
  }

  function drawQueue() {
    const q = S.q.trim().toLowerCase();
    let rows = S.summary.queue.filter((r) => (S.qmode === "all" || r.remain) &&
      (!q || (r.state + " " + r.county + " " + r.precinct + " " + r.contest_label).toLowerCase().includes(q)));
    const total = rows.length; rows = rows.slice(0, 300);
    $("#qt").innerHTML = rows.length
      ? "<tr><th>State</th><th>Race</th><th>Precinct</th><th>County</th><th>Outcome by signal</th><th class='num'>Evidence (max |z|)</th><th class='num'>Two-party votes</th><th class='num'>Dem share</th><th class='num'>Peers</th>" + (S.summary.has_cross ? "<th class='num'>Other race</th>" : "") + "</tr>" +
        rows.map((r) => '<tr class="click" data-h="#/explore/' + esc(r.state) + "/" + encodeURIComponent(r.contest) + "/" + encodeURIComponent(r.precinct) + '"><td>' + esc(r.state) + "</td><td>" + esc(r.contest_label) + "</td><td>" + esc(r.precinct) + "</td><td>" + esc(r.county) + "</td><td>" + verdictBadges(r) + '</td><td class="num">' + r.evidence.toFixed(1) + '</td><td class="num">' + fmt(r.two_party) + '</td><td class="num">' + pct(r.share) + '</td><td class="num">' + pct(r.share_peer) + "</td>" + (S.summary.has_cross ? '<td class="num">' + pct(r.comp_share) + "</td>" : "") + "</tr>").join("") +
        (total > rows.length ? '<tr><td colspan="10" class="small">Showing 300 of ' + fmt(total) + ". Use the filter to narrow down.</td></tr>" : "")
      : '<tr><td class="empty">' + (q ? "Nothing matches that filter." : S.qmode === "remain" ? "No precinct survived every check." : "No precinct was screened.") + "</td></tr>";
    $("#qt").onclick = (e) => { const tr = e.target.closest("tr.click"); if (tr) location.hash = tr.dataset.h; };
  }

  function drawStates() {
    const rows = S.summary.states;
    const mx = Math.max(1, ...rows.map((r) => (r.funnel && r.funnel.any ? r.funnel.any.screened : 0)));
    $("#st").innerHTML = "<tr><th>State</th><th class='num'>Races analysed</th><th class='num'>Precincts</th><th class='num'>Screened</th><th class='num'>Remain</th><th style='min-width:140px'>Screened <span class='small'>vs</span> remain</th></tr>" +
      rows.map((r) => { const a = (r.funnel && r.funnel.any) || { screened: 0, persist: 0 };
        return '<tr class="click" data-h="#/explore/' + esc(r.code) + '"><td>' + esc(r.name) + '</td><td class="num">' + r.analyzed_contests + "/" + r.contests + '</td><td class="num">' + fmt(r.precincts) + '</td><td class="num">' + fmt(a.screened) + '</td><td class="num">' + fmt(a.persist) + '</td><td><div class="duo"><div class="bar muted" style="width:' + (100 * a.screened / mx) + '%"></div><div class="bar last" style="width:' + (100 * a.persist / mx) + '%"></div></div></td></tr>'; }).join("");
    $("#st").onclick = (e) => { const tr = e.target.closest("tr.click"); if (tr) location.hash = tr.dataset.h; };
  }

  /* ---------------------------------------------------------------- explore */
  const MET = {
    share: { label: "Vote share", y: "Democratic share of two-party vote", p: "share", peer: "share_peer", z: "share_z", v: "share_v" },
    under: { label: "Under-votes", y: "Under-vote rate (share of ballots)", p: "under_rate", peer: "under_peer", z: "under_z", v: "under_v" },
    mode: { label: "Voting mode", y: "Early/absentee share of votes", p: "mode_share", peer: "mode_peer", z: "mode_z", v: "mode_v" },
    turnout: { label: "Turnout", y: "Turnout (votes cast ÷ registered voters)", p: "turnout", peer: "turnout_peer", z: "turnout_z", v: "turnout_v" },
    cross: { label: "Cross-race gap", y: "Democratic share, this race vs the other race", p: "share", peer: "cross_peer", z: "cross_z", v: "cross_v" },
  };

  function renderExplore(focus) {
    const sd = S.stateData, c = sd.contests[S.contest];
    const stOpts = S.summary.states.map((s) => '<option value="' + esc(s.code) + '"' + (s.code === sd.state_po ? " selected" : "") + ">" + esc(s.name) + "</option>").join("");
    const cOpts = Object.keys(sd.contests).map((k) => '<option value="' + esc(k) + '"' + (k === S.contest ? " selected" : "") + ">" + esc(sd.contests[k].label) + (sd.contests[k].rows ? "" : " (not analysed)") + "</option>").join("");
    let html = resultsHead("explore") + "<h1>" + esc(sd.state) + " · " + esc(c.label) + "</h1>" +
      '<div class="controls"><select id="selS" aria-label="State">' + stOpts + '</select><select id="selC" aria-label="Race">' + cOpts + "</select></div>";

    if (!c.rows) {
      html += '<div class="panel"><h2>Not analysed</h2><p class="muted">' + esc(c.reason || "") + "</p><p class='small'>" + esc(c.dem) + (c.dem && c.rep ? " vs " : "") + esc(c.rep) + " · " + fmt(c.n_precincts) + " precincts</p></div>";
      app.innerHTML = html; wireSelects(); return;
    }

    const f = sd.fields;
    const rows = c.rows.map((r) => { const o = {}; f.forEach((n, i) => (o[n] = r[i])); return o; });
    const hasCross = !!(c.cross && c.cross.assessed);
    const avail = Object.keys(MET).filter((m) => m === "cross" ? hasCross : (c.hb_assessed || c.assessed)[m] > 0);
    if (!avail.includes(S.metric)) S.metric = avail[0] || "share";
    const m = MET[S.metric];
    const fa = (c.funnel && c.funnel.any) || { screened: 0, persist: 0 };

    html += '<div class="cards">' +
      card("Precincts", fmt(c.n_precincts), esc(c.dem) + " vs " + esc(c.rep)) +
      card("Assessed", fmt((c.hb_assessed || c.assessed).share), "vote share; " + fmt(c.assessed.share) + " also have 50+ peers") +
      card("Screened as unusual", fmt(fa.screened), "any signal") +
      card("Remain after all checks", fmt(fa.persist), hasCross ? "other race matched for " + fmt(c.cross.matched) + " precincts" : "no other race loaded", "accent") + "</div>";

    if (!avail.length) {
      html += '<div class="callout">No precinct in this race could be assessed: there are too few comparable precincts. Data-quality notes are listed below.</div>';
    } else {
      html += '<div class="controls"><div class="seg" role="group" aria-label="Signal">' +
        Object.keys(MET).filter((k) => (k !== "cross" || hasCross) && (k !== "turnout" || S.summary.has_turnout)).map((k) => '<button data-m="' + k + '" aria-pressed="' + (k === S.metric) + '"' + (avail.includes(k) ? "" : " disabled style='opacity:.4'") + ">" + MET[k].label + "</button>").join("") + "</div></div>" +
        '<div class="grid2"><div class="panel"><h2>' + (S.metric === "cross" ? "This race against the other race" : "Precincts against their peers") + '</h2><p class="small">' + esc(m.y) + (S.metric === "cross" ? ". Dashed line (when all precincts share one peer group): the typical gap." : " by precinct size. Dashed line (when all precincts share one peer group): peer median.") + '</p><div id="sc"></div>' +
        '<div class="legend"><span><i style="background:var(--s1)"></i>Not screened</span><span><i class="ring"></i>Screened, then ruled out</span><span><i style="background:var(--flag)"></i>Remains for review</span></div></div>' +
        '<div class="panel"><h2>How unusual are precincts?</h2><p class="small">' + (S.metric === "cross" ? "Gap" : "Peer") + ' z-scores. The curve is what chance alone gives; bars past the dashed lines are screened.</p><div id="hs"></div></div></div>';
    }

    html += '<div class="panel"><h2>Screened precincts and data notes</h2><p class="small">Click a row for the reasoning behind each verdict.</p><div class="tw" style="max-height:520px"><table id="rt"></table></div>' +
      '<p class="small" style="margin-top:8px">Data notes: <b>Z</b> zero votes · <b>N</b> not a geographic precinct (absentee pool, county total, adjustment) · <b>T</b> too few votes · <b>D</b> identical counts to another precinct · <b>C</b> extreme but clustered · <b>V</b> more votes than registered voters (not compared on turnout).</p></div>';
    app.innerHTML = html;
    wireSelects();
    document.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => { S.metric = b.dataset.m; renderExplore(); }));
    if (avail.length) { drawScatter(rows, m); drawHist(rows, m); }
    drawReview(rows, c, focus);
  }

  function wireSelects() {
    $("#selS").onchange = (e) => { location.hash = "#/explore/" + e.target.value; };
    $("#selC").onchange = (e) => { location.hash = "#/explore/" + S.stateData.state_po + "/" + encodeURIComponent(e.target.value); };
  }

  function size(el, h) { const w = Math.max(280, el.clientWidth || 480); return { w, h: h || 300 }; }

  function dotStyle(r, vkey) {
    const v = r[vkey];
    if (v === "P") return { r: 6, fill: cssv("--flag"), op: 1, stroke: cssv("--surface"), sw: 2, rank: 2 };
    if (v) return { r: 5, fill: "none", op: 1, stroke: cssv("--ink2"), sw: 1.6, rank: 1 };
    return { r: 3.4, fill: cssv("--s1"), op: 0.5, stroke: "none", sw: 0, rank: 0 };
  }

  function drawScatter(rows, m) {
    const el = $("#sc"); const { w, h } = size(el, 320);
    const pad = { l: 46, r: 12, t: 10, b: 36 };
    const cross = S.metric === "cross";
    const pts = rows.filter((r) => cross ? (r.cross_z != null && r.comp_share != null) : (r[m.p] != null && (r[m.z] != null || r[m.v])));
    if (!pts.length) { el.innerHTML = '<p class="empty">Nothing to plot.</p>'; return; }
    const vkey = cross ? "cross_v" : m.v;
    let X, Y, xt = [], yt = [];
    const den = (r) => (S.metric === "turnout" ? r.registered : S.metric === "under" ? r.dem + r.rep + r.other + r.writein + r.over + r.under : r.dem + r.rep);
    const unit = S.metric === "turnout" ? "registered voters" : S.metric === "under" ? "ballots" : "votes";
    if (cross) {
      X = (v) => pad.l + v * (w - pad.l - pad.r); Y = (v) => h - pad.b - v * (h - pad.t - pad.b);
      for (let i = 0; i <= 4; i++) { xt.push([i / 4, pct(i / 4, 0)]); yt.push([i / 4, pct(i / 4, 0)]); }
    } else {
      const xs = pts.map(den), xmin = Math.max(1, Math.min(...xs)), xmax = Math.max(...xs, xmin + 1);
      const lx = (v) => Math.log10(Math.max(v, 1));
      X = (v) => pad.l + ((lx(v) - lx(xmin)) / Math.max(1e-9, lx(xmax) - lx(xmin))) * (w - pad.l - pad.r);
      let ymax = Math.max(...pts.map((r) => r[m.p]), 0.0001) * 1.08; if (S.metric !== "under") ymax = 1;
      Y = (v) => h - pad.b - (v / ymax) * (h - pad.t - pad.b);
      for (let e = Math.ceil(lx(xmin)); e <= Math.floor(lx(xmax)); e++) xt.push([Math.pow(10, e), fmt(Math.pow(10, e))]);
      for (let i = 0; i <= 4; i++) { const v = (ymax * i) / 4; yt.push([v, v === 0 ? "0%" : pct(v, v < 0.1 ? 1 : 0)]); }
    }
    let g = "";
    yt.forEach(([v, l]) => (g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + l + "</text>"));
    xt.forEach(([v, l]) => (g += '<text x="' + X(v) + '" y="' + (h - 16) + '" text-anchor="middle">' + l + "</text>"));
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 2) + '" text-anchor="middle">' + (cross ? "Democratic share in the other race" : unit + " in precinct (log scale)") + "</text>";
    const peers = new Set(pts.map((r) => r[m.peer]).filter((v) => v != null));
    const ref = peers.size === 1 ? pts.find((r) => r[m.peer] != null) : null;  // one shared peer group only
    if (ref) {
      if (cross) { const gp = ref.cross_peer; g += '<line x1="' + X(Math.max(0, -gp)) + '" y1="' + Y(Math.max(0, gp)) + '" x2="' + X(Math.min(1, 1 - gp)) + '" y2="' + Y(Math.min(1, 1 + gp)) + '" stroke="' + cssv("--ink3") + '" stroke-dasharray="4 4"/>'; }
      else g += '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(ref[m.peer]) + '" y2="' + Y(ref[m.peer]) + '" stroke="' + cssv("--ink3") + '" stroke-dasharray="4 4"/>';
    }
    const dots = pts.map((r) => [r, dotStyle(r, vkey)]).sort((a, b) => a[1].rank - b[1].rank).map(([r, d]) =>
      '<circle cx="' + (cross ? X(r.comp_share) : X(den(r))) + '" cy="' + Y(r[m.p]) + '" r="' + d.r + '" fill="' + d.fill + '" fill-opacity="' + d.op + '" stroke="' + d.stroke + '" stroke-width="' + d.sw + '" data-i="' + rows.indexOf(r) + '"/>').join("");
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="Scatter plot: ' + esc(m.y) + '">' + g + dots + "</svg>";
    const svg = $("svg", el);
    svg.onmousemove = (e) => {
      const ci = e.target.closest("circle"); if (!ci) return hideTip();
      const r = rows[+ci.dataset.i], v = r[vkey];
      const body = cross
        ? "This race " + pct(r.share) + " · other race " + pct(r.comp_share) + "<br>gap z = " + zf(r.cross_z)
        : esc(m.label) + ": " + pct(r[m.p]) + " (peers " + pct(r[m.peer]) + ")<br>z = " + zf(r[m.z]) + " · " + fmt(den(r)) + " " + unit;
      showTip("<b>" + esc(r.precinct) + "</b><br>" + esc(r.county) + "<br>" + body + (v ? "<br><b>" + esc(VERDICT[v].long) + "</b>" : ""), e);
    };
    svg.onmouseleave = hideTip;
  }

  function drawHist(rows, m) {
    const el = $("#hs"); const { w, h } = size(el, 320);
    const zs = rows.map((r) => r[m.z]).filter((z) => z != null);
    if (!zs.length) { el.innerHTML = '<p class="empty">No precinct here has enough peers for a z-score; the hierarchical model still assesses them (see table).</p>'; return; }
    const lim = Math.max(6, Math.min(20, Math.ceil(Math.max(...zs.map(Math.abs))))), bins = lim * 4, bw = (2 * lim) / bins;
    const cnt = new Array(bins).fill(0);
    zs.forEach((z) => { const i = Math.min(bins - 1, Math.max(0, Math.floor((z + lim) / bw))); cnt[i]++; });
    const pad = { l: 40, r: 12, t: 10, b: 36 };
    const N = zs.length, exp = (z) => N * bw * Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
    const ymax = Math.max(...cnt, exp(0)) * 1.1;
    const X = (z) => pad.l + ((z + lim) / (2 * lim)) * (w - pad.l - pad.r);
    const Y = (v) => h - pad.b - (v / ymax) * (h - pad.t - pad.b);
    const thr = S.summary.params.z_flag;
    let g = "";
    for (let i = 0; i <= 4; i++) { const v = (ymax * i) / 4; g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + Math.round(v) + "</text>"; }
    const step = lim > 10 ? 4 : 2;
    for (let z = -lim; z <= lim; z += step) g += '<text x="' + X(z) + '" y="' + (h - 16) + '" text-anchor="middle">' + z + "</text>";
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 2) + '" text-anchor="middle">z-score (standard deviations from peers)</text>';
    const bars = cnt.map((c, i) => { if (!c) return ""; const z0 = -lim + i * bw, mid = z0 + bw / 2, bad = Math.abs(mid) >= thr;
      return '<rect x="' + (X(z0) + 1) + '" y="' + Y(c) + '" width="' + Math.max(1, X(z0 + bw) - X(z0) - 2) + '" height="' + (Y(0) - Y(c)) + '" rx="2" fill="' + (bad ? cssv("--ink2") : cssv("--s1")) + '" fill-opacity="' + (bad ? 0.9 : 0.7) + '" data-t="' + c + " precinct(s) with z between " + z0.toFixed(2) + " and " + (z0 + bw).toFixed(2) + '"/>'; }).join("");
    let d = ""; for (let i = 0; i <= 160; i++) { const z = -lim + (2 * lim * i) / 160; d += (i ? "L" : "M") + X(z) + " " + Y(exp(z)); }
    const lines = [-thr, thr].map((t) => '<line x1="' + X(t) + '" x2="' + X(t) + '" y1="' + pad.t + '" y2="' + (h - pad.b) + '" stroke="' + cssv("--ink3") + '" stroke-dasharray="4 4"/>').join("");
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="Histogram of z-scores">' + g + bars + '<path d="' + d + '" fill="none" stroke="' + cssv("--ink2") + '" stroke-width="1.5"/>' + lines + "</svg>";
    const svg = $("svg", el);
    svg.onmousemove = (e) => { const r = e.target.closest("rect"); r ? showTip(esc(r.dataset.t), e) : hideTip(); };
    svg.onmouseleave = hideTip;
  }

  function checkLines(r, m) {
    const p = S.summary.params;
    const L = [];
    const v = r[m + "_v"];
    if (m === "cross") {
      L.push(["Screen", "This race " + pct(r.share) + " vs other race " + pct(r.comp_share) + "; the gap is " + zf(r.cross_z) + " standard deviations from comparable precincts (typical gap " + pct(r.cross_peer) + ")."]);
      L.push(["Multiple testing", "q = " + qf(r.cross_q) + (r.cross_q != null && r.cross_q < p.fdr_q ? " (passes)" : " (does not pass)")]);
      L.push(["Empirical null", "q = " + qf(r.cross_enq) + (r.cross_enq == null ? " (not run)" : r.cross_enq < p.enull_q ? " (passes)" : " (does not pass)")]);
    } else {
      const val = m === "share" ? r.share : m === "under" ? r.under_rate : m === "turnout" ? r.turnout : r.mode_share;
      const peer = r[m + "_peer"];
      L.push(["Screen", SIG[m].label + " " + pct(val, m === "under" ? 2 : 1) + (peer != null ? " vs about " + pct(peer, m === "under" ? 2 : 1) + " for peers (z " + zf(r[m + "_z"]) + ")" : " (too few peers for a z-score; assessed by the hierarchical model)") + "."]);
      L.push(["Multiple testing", "hierarchical model q = " + qf(r[m + "_q"]) + (r[m + "_q"] != null && r[m + "_q"] < p.fdr_q ? " (passes)" : " (does not pass)")]);
      L.push(["Empirical null", "q = " + qf(r[m + "_enq"]) + (r[m + "_enq"] == null ? " (not run)" : r[m + "_enq"] < p.enull_q ? " (passes)" : " (does not pass)")]);
      if (m === "share" && r.cross_z != null) L.push(["Other race", "other race " + pct(r.comp_share) + "; gap z " + zf(r.cross_z) + (Math.abs(r.cross_z) < p.cross_explain_z ? " (same pattern in both races: explained)" : " (patterns differ)")]);
    }
    L.push(["Verdict", VERDICT[v].long]);
    return L;
  }

  function explain(r) {
    let html = "";
    SIGNALS.forEach((m) => {
      if (!r[m + "_v"]) return;
      html += "<h3>" + esc(SIG[m].label) + "</h3><table class='mini'>" + checkLines(r, m).map(([k, v]) => "<tr><td>" + esc(k) + "</td><td>" + esc(v) + "</td></tr>").join("") + "</table>";
    });
    if (r.remain) html += "<p><b>Before drawing conclusions</b>, check the everyday explanations: a campus, nursing home, military base, tribal community or other special population; a merged or split precinct; ballots counted under a different precinct; a data-entry or file error. The county's official canvass is the place to check.</p>";
    if (!html) html = "<p>Not screened. The note letters explain why it was set aside from comparison (see the key below the table).</p>";
    return html;
  }

  function drawReview(rows, c, focus) {
    const rank = (r) => (r.remain ? 2 : r.screened ? 1 : 0);
    const ev = (r) => Math.max(Math.abs(r.share_z || 0), Math.abs(r.under_z || 0), Math.abs(r.mode_z || 0), Math.abs(r.turnout_z || 0), Math.abs(r.cross_z || 0));
    const list = rows.filter((r) => r.screened || r.dq).sort((a, b) => rank(b) - rank(a) || ev(b) - ev(a));
    if (!list.length) { $("#rt").innerHTML = '<tr><td class="empty">No precinct was screened and there are no data-quality notes in this race.</td></tr>'; return; }
    const hc = !!(c.cross && c.cross.assessed), ht = !!S.summary.has_turnout;
    $("#rt").innerHTML = "<tr><th>Precinct</th><th>County</th><th>Outcome by signal</th><th>Notes</th><th class='num'>Dem</th><th class='num'>Rep</th><th class='num'>Dem share</th>" + (ht ? "<th class='num'>Registered</th><th class='num'>Turnout</th>" : "") + (hc ? "<th class='num'>Other race</th>" : "") + "</tr>" +
      list.map((r, i) => '<tr class="click" data-i="' + i + '"><td>' + esc(r.precinct) + "</td><td>" + esc(r.county) + "</td><td>" + verdictBadges(r) + "</td><td>" + (r.dq ? '<span class="badge q">' + esc(r.dq.split("").join(" ")) + "</span>" : "") + '</td><td class="num">' + fmt(r.dem) + '</td><td class="num">' + fmt(r.rep) + '</td><td class="num">' + pct(r.share) + "</td>" + (ht ? '<td class="num">' + fmt(r.registered) + '</td><td class="num">' + pct(r.turnout) + "</td>" : "") + (hc ? '<td class="num">' + pct(r.comp_share) + "</td>" : "") + "</tr>").join("");
    const open = (tr) => {
      const nx = tr.nextElementSibling;
      if (nx && nx.classList.contains("exp")) { nx.remove(); return; }
      const r = list[+tr.dataset.i]; const x = document.createElement("tr"); x.className = "exp";
      x.innerHTML = '<td colspan="10" style="white-space:normal"><div class="why-body">' + explain(r) + "</div></td>";
      tr.after(x);
    };
    $("#rt").onclick = (e) => { const tr = e.target.closest("tr.click"); if (tr) open(tr); };
    if (focus) {
      const i = list.findIndex((r) => r.precinct === focus);
      if (i >= 0) { const tr = $('#rt tr[data-i="' + i + '"]'); open(tr); setTimeout(() => tr.scrollIntoView({ block: "center" }), 50); }
    }
  }

  /* ---------------------------------------------------------------- reliability */
  function renderReliability() {
    const c = S.calib || {}, ch = c.chain || {}, f = S.summary.totals.funnel || {};
    let h = resultsHead("reliability") + "<h1>Reliability: tested with simulated fraud</h1><p class='muted'>Two questions: how often would these checks list a precinct if nothing at all were wrong, and how often do they catch a problem that really is there? Both are answered by simulating elections on this dataset's own precincts.</p>";
    if (!ch.signals) { app.innerHTML = h + '<div class="panel"><p class="muted">This dataset was processed without the calibration step.</p></div>'; return; }
    h += '<div class="panel"><h2>Clean elections versus the real one</h2><p class="small">Clean elections are simulated from the fitted model (' + ch.reps + ' times) and pushed through every check. Real counts well above the clean-election counts mean real precincts are more varied than any model, which is why the later checks matter.</p><div class="tw"><table><tr><th>Signal</th><th class="num">Precincts</th><th class="num">Screened: clean</th><th class="num">Screened: real</th><th class="num">Remain: clean</th><th class="num">Remain: real</th></tr>';
    Object.keys(ch.signals).forEach((m) => { const v = ch.signals[m], r = f[m] || {};
      h += "<tr><td>" + esc(SIG[m].label) + '</td><td class="num">' + fmt(v.assessed) + '</td><td class="num">' + (v.expected_screened != null ? v.expected_screened.toFixed(1) : "–") + '</td><td class="num">' + fmt(r.screened) + '</td><td class="num">' + (v.expected_persist != null ? v.expected_persist.toFixed(2) : "–") + '</td><td class="num"><b>' + fmt(r.persist) + "</b></td></tr>"; });
    h += "</table></div></div>";

    h += '<div class="panel"><h2>Are the hierarchical model\'s p-values honest?</h2><p class="small">Share of clean simulated precincts with a p-value below each level. Honest p-values give the nominal share. Raw tails were heavier than nominal (noisy spread estimates in small counties), so p-values are converted with a Student-t curve fitted to these simulations; the degrees of freedom are shown (∞ = no correction needed).</p><div class="tw"><table><tr><th>Signal</th><th class="num">t df (small / large counties)</th><th class="num">p &lt; 0.01</th><th class="num">p &lt; 0.001</th><th class="num">p &lt; 0.0001</th><th class="num">Small counties, p &lt; 0.001</th></tr>';
    const dfs = (x) => (x == null ? "∞" : x);
    ["share", "under", "mode", "turnout"].forEach((m) => { const v = ch.signals[m]; if (!v || !v.p_below) return; const pb = v.p_below, td = v.tail_df || {};
      const cell = (k) => '<td class="num">' + (pb[k].observed * 100).toFixed(3) + "%</td>";
      h += "<tr><td>" + esc(SIG[m].label) + '</td><td class="num">' + dfs(td.small) + " / " + dfs(td.large) + "</td>" + cell("0.01") + cell("0.001") + cell("0.0001") + '<td class="num">' + (pb["0.001"].observed_small != null ? (pb["0.001"].observed_small * 100).toFixed(3) + "%" : "–") + "</td></tr>"; });
    h += '<tr><td class="small">Nominal</td><td></td><td class="num small">1%</td><td class="num small">0.1%</td><td class="num small">0.01%</td><td class="num small">0.1%</td></tr></table></div><p class="small">These figures are measured AFTER the correction, on fresh simulations.</p></div>';

    const lab = { screened: "Screened", after_T: "After multiple testing", after_E: "After empirical null", after_C: "Remains (after cluster check)" };
    [ch.power, ch.power_turnout].filter(Boolean).forEach((p) => {
      const what = p.metric === "turnout" ? "turnout" : "vote share";
      h += '<div class="panel"><h2>Can it catch a real problem? ' + (p.metric === "turnout" ? "Turnout" : "Vote share") + '</h2><p class="small">One precinct per ' + esc(p.per || "race") + " has the stated number of points of " + what + ' moved. Share of those precincts still listed after each check.</p><div class="tw"><table class="heat"><tr><th>Shift</th>' + p.stages.map((s) => "<th class='num'>" + esc(lab[s] || s) + "</th>").join("") + "</tr>";
      p.shifts.forEach((s, i) => { h += "<tr><td>" + Math.round(s * 100) + " points</td>" + p.stages.map((st) => { const v = p.rate[st][i];
        return '<td style="background:color-mix(in srgb,var(--s1) ' + Math.round((v || 0) * 70) + '%,transparent)">' + (v == null ? "–" : Math.round(v * 100) + "%") + "</td>"; }).join("") + "</tr>"; });
      h += '</table></div><p class="small">' + esc(p.note) + " Trials per shift: " + p.trials.join(", ") + ".</p></div>";
    });

    if (c.null) {
      const thr = c.thresholds || [];
      h += '<details class="panel"><summary><b>Peer z-score alone</b> <span class="small">(the first screen, before any cross-check)</span></summary><div class="tw" style="margin-top:10px"><table><tr><th>Signal</th><th class="num">Precincts</th>' + thr.map((t) => "<th class='num'>|z| ≥ " + t + "</th>").join("") + "</tr>";
      Object.keys(c.null).forEach((k) => { const n = c.null[k];
        h += "<tr><td>" + esc(SIG[k].label) + '</td><td class="num">' + fmt(n.assessed) + "</td>" + thr.map((t) => '<td class="num">' + (n.fpr ? (n.fpr[String(t)] * 100).toFixed(3) + "%" : "–") + "</td>").join("") + "</tr>"; });
      h += "</table></div><p class='small'>Share of precincts screened by the z-score in clean simulated elections. On its own the screen raises many false alarms; that is why nothing is listed on the z-score alone.</p></details>";
    }
    h += '<div class="callout"><b>Limits.</b> The clean elections come from this pipeline\'s own model, so they test that each step is calibrated, not that real precincts behave like the model. Detection of single-precinct shifts is low: a quiet list is not proof that nothing happened, only that nothing stands out against these checks. Official canvasses and audits are where results are verified.</div>';
    app.innerHTML = h;
  }

  /* ---------------------------------------------------------------- method */
  function renderMethod() {
    const s = S.summary, p = s.params, q = s.data_quality || {}, cr = s.cross, en = s.enull_info || {};
    const step = (n, t, b) => '<div class="panel step"><div class="num-badge">' + n + "</div><div><h2>" + t + "</h2>" + b + "</div></div>";
    let h = "<h1>Method &amp; sources</h1><p class='muted'>How <b>our checks</b> work. Each step can raise a precinct or rule it out. A precinct is listed for review only if it is raised and survives every check. Counts on this page are for <b>" + esc(S.ds.label) + "</b> (change the race in <a href=\"#/results\">Results by race</a>). Data sources and citations are <a href=\"#/method/sources\">at the bottom</a>.</p>";
    h += step(1, "What is measured", "<ul class='muted'><li><b>Vote share:</b> Democratic ÷ (Democratic + Republican). Races with one Democrat and one Republican only.</li><li><b>Under-votes:</b> ballots with no choice in this race ÷ ballots, where reported.</li><li><b>Voting mode:</b> early/absentee ÷ all votes, where the file splits votes by mode.</li><li><b>Turnout:</b> votes cast in the race ÷ registered voters, where the file supplies registration" + (s.has_turnout ? "" : " (not available for this dataset)") + ". Precincts reporting more votes than registered voters are set aside as a data problem, not compared.</li><li><b>Cross-race gap:</b> vote share in this race minus vote share in another race on the same ballot (when a second file is loaded).</li></ul>");
    h += step(2, "Screen: peer z-score", "<p class='muted'>Each precinct is compared with precincts in the same race, county and local election authority (or the whole race if fewer than " + p.min_peers + " peers): z = (precinct − peer median) ÷ √(between-precinct spread² + chance noise for its size). |z| ≥ " + p.z_flag + " and isolated from similar precincts puts it on the screen.</p>");
    h += step(3, "Screen: hierarchical Bayesian model", "<p class='muted'>A beta-binomial model with partial pooling: each county's typical value and spread are estimated from its own precincts and pulled toward its district's, more strongly the fewer precincts it has. This assesses precincts in small counties too (races need only " + p.hb_min_district + " precincts) and handles the skew of lopsided areas. Each precinct gets a posterior predictive p-value: how surprising its count is under the fitted model. The p-values are calibrated by simulation (see Reliability).</p>");
    h += step(4, "Check: multiple testing (Benjamini-Hochberg)", "<p class='muted'>With " + fmt(s.totals.hb_assessed ? s.totals.hb_assessed.share : 0) + " precincts tested, a p-value of 0.0001 happens by chance about " + fmt(Math.round((s.totals.hb_assessed ? s.totals.hb_assessed.share : 0) * 1e-4)) + " times. Benjamini-Hochberg q-values control the expected share of false discoveries; a precinct must have q < " + p.fdr_q + ".</p>");
    const enRow = (m) => en[m] && en[m].mu0 != null ? "<tr><td>" + SIG[m].label + '</td><td class="num">' + en[m].mu0.toFixed(2) + '</td><td class="num">' + (en[m].sigma0_fitted != null ? en[m].sigma0_fitted.toFixed(2) : "–") + '</td><td class="num">' + en[m].sigma0.toFixed(2) + '</td><td class="num">' + en[m].pi0.toFixed(2) + "</td></tr>" : "";
    h += step(5, "Check: empirical null (Efron)", "<p class='muted'>Real precincts are more varied than any model. Efron's method estimates the 'nothing unusual' curve from the bulk of the data itself (central matching on a Poisson-spline density estimate) and re-tests every precinct against it (tail-area false discovery rate, q < " + p.enull_q + "). Its null is never allowed to be narrower than the textbook one. Efron's density-based <i>local</i> fdr was tested too, but missed most rare, strong anomalies in simulation, so it is not used for verdicts.</p><div class='tw'><table><tr><th>Signal</th><th class='num'>Null centre</th><th class='num'>Fitted width</th><th class='num'>Width used</th><th class='num'>Null share</th></tr>" + SIGNALS.map(enRow).join("") + "</table></div>");
    h += step(6, "Check: clusters", "<p class='muted'>A precinct with more similar neighbours (within one standard deviation) than chance would put there is part of a group: a campus, a neighbourhood, a community. Groups are diversity, not anomalies.</p>");
    h += step(7, "Check: the other race on the ballot", s.has_cross
      ? "<p class='muted'>Precincts are matched to <b>" + esc(cr.source_file) + "</b> by state, county, jurisdiction and cleaned name; precincts split between districts are skipped. Matched: " + fmt(cr.matched) + " of " + fmt(cr.eligible) + " eligible (" + (cr.match_rate != null ? (cr.match_rate * 100).toFixed(1) + "%" : "–") + "); " + fmt(cr.split) + " split, " + fmt(cr.unmatched) + " unmatched. A vote-share screen is explained when the gap between the two races is ordinary (|gap z| < " + p.cross_explain_z + "): the voters, not the count, make the precinct unusual. Unusual gaps are a signal of their own (candidate home areas and local campaigns are common causes).</p>"
      : "<p class='muted'>Not run for this dataset: load a second office from the same election with <code>--companion</code> (see README).</p>");
    h += '<div class="panel"><h2>Beyond these checks</h2><p class="muted">Two further comparisons have their own pages. <a href="#/eforensics">eforensics 2020</a> runs Walter Mebane\'s fraud model and these checks on the same 2020 census districts. <a href="#/pa2024">Pennsylvania 2024</a> adds precinct history, campaign activity and campaign spending for the 2024 presidential and House elections in Pennsylvania, tests both methods on simulated elections, and compares the result with Mebane\'s published analysis. Spatial-neighbour checks are not part of this version.</p><p class="muted"><b>About the eforensics numbers on this site.</b> Every eforensics result computed here comes from our own Python re-implementation of Mebane\'s model. We did not run his R package (eforensics with JAGS) and did not repeat his exact statistics, so our figures are not the same as his. Where the site quotes his published Pennsylvania figures, they are labelled "as published".</p></div>';
    h += '<div class="panel"><h2>This run: ' + esc(S.ds.short) + '</h2><div class="tw"><table><tr><th>Item</th><th class="num">Count</th></tr>' +
      Object.keys(q).map((k) => "<tr><td>" + esc(k.replace(/_/g, " ")) + '</td><td class="num">' + fmt(q[k]) + "</td></tr>").join("") + '</table></div><p class="small">Generated ' + esc(s.generated) + " from " + esc(s.source_file) + ".</p></div>";
    h += '<div class="panel" id="sources"><h2>Data sources and citations</h2>' +
      "<h3>Election returns and registration</h3><ul class='cite'>" +
      "<li>MIT Election Data and Science Lab (MEDSL). <i>U.S. House precinct-level returns 2018</i>; <i>U.S. Senate precinct-level returns 2018</i>; <i>U.S. Senate precinct-level returns 2020</i>. Harvard Dataverse. <a href=\"https://electionlab.mit.edu/data\">electionlab.mit.edu/data</a>. Used for: Results by race (House 2018, Senate 2018, Senate 2020).</li>" +
      "<li>Pennsylvania Department of State, Bureau of Commissions, Elections and Legislation. <i>2024 General Election: Election Returns Precinct Data</i> (extracted January 2025) and <i>Voter Registration Precinct Data</i> (extracted December 23, 2024). <a href=\"https://www.pa.gov/agencies/dos/resources/voting-and-elections-resources/voting-and-election-statistics/election-data.html\">Election Data</a>. Used for: PA 2024, PA 2024 House and the Pennsylvania 2024 study.</li>" +
      "<li>Pennsylvania Department of State. <i>2020 General Election: Election Returns Precinct Data</i> (extracted October 6, 2021) and <i>Voter Registration Precinct Data</i> (extracted May 7, 2021). Same page. Used for: the 2020 → 2024 change graphs (Pennsylvania 2024 → Campaigns &amp; turnout); the original files can be downloaded there.</li></ul>" +
      "<h3>Census geography and population</h3><ul class='cite'>" +
      "<li>Kenny, Christopher T., and Cory McCartan. <i>census-2020</i>: 2020 Census data by voting district, with election results. ALARM Project. <a href=\"https://github.com/alarm-redist/census-2020\">github.com/alarm-redist/census-2020</a>. Licensed CC BY-SA 4.0. Used for: Senate 2020 (census districts), eforensics 2020, and precinct history in the Pennsylvania study.</li>" +
      "<li>Voting and Election Science Team (VEST). <i>2020 Precinct-Level Election Results</i>. Harvard Dataverse. Source of the election results in the ALARM files.</li>" +
      "<li>U.S. Census Bureau. <i>2020 Census Redistricting Data (P.L. 94-171)</i>, and <i>2020 TIGER/Line Shapefiles: Voting Districts, Pennsylvania</i> (<code>tl_2020_42_vtd20</code>). Used for: precinct locations and voting-age population.</li></ul>" +
      "<h3>Campaign activity and spending</h3><ul class='cite'>" +
      "<li>Federal Election Commission. Bulk data, 2023–2024 cycle: <i>Operating Expenditures</i> (<code>oppexp24</code>), <i>Committee Master</i> (<code>cm24</code>) and <i>All Candidates summary</i> (<code>weball24</code>). <a href=\"https://www.fec.gov/data/browse-data/?tab=bulk-data\">fec.gov bulk data</a>. Used for: campaign-event venues and House campaign spending.</li>" +
      "<li>ZIP-code locations: the open-source <code>zipcodes</code> Python package.</li></ul>" +
      "<h3>Campaign data from our presentation</h3><p class='small'>Used for the advertising, FairVote and precinct-size findings on <a href=\"#/findings\">Final results</a> and in the <a href=\"slides.html\">Slides</a>; not part of the model.</p><ul class='cite'>" +
      "<li>AdImpact. 2024. \"In Review: '24 Pennsylvania Saw a Record-Breaking $1.2B in Election Ads\" and \"The Keystone State Set to See $316M in Future Reservations.\" <a href=\"https://adimpact.com/blogs/blog/in-review-24-pennsylvania-saw-a-record-breaking-1-2b-in-election-ads\">adimpact.com</a>. TV ad spending by media market.</li>" +
      "<li>Wesleyan Media Project. 2024. \"More Than $4.5 Billion in Ad Spending This Cycle\" and the October 31, 2024 interactive advertising map. <a href=\"https://mediaproject.wesleyan.edu/releases-103124/\">mediaproject.wesleyan.edu</a>. Harris and Trump ad airings by media market.</li>" +
      "<li>FairVote. 2024. \"Presidential Campaign Events in 2024.\" <a href=\"https://fairvote.org/presidential-campaign-events-in-2024/\">fairvote.org</a>. 62 Pennsylvania events, August 23 – November 4, 2024.</li>" +
      "<li>Pennsylvania Department of State. 2024. <i>Voter Registration Statistics, November 2024 Election</i>. County registration totals used for precinct sizes.</li>" +
      "<li><i>Philadelphia Inquirer</i>. September 17, 2024. Report of a Harris voter-registration event at the Community College of Philadelphia, used to check an FEC venue record.</li>" +
      "<li>Votebeat. September 3, 2026. Report on Mebane's July 2026 revision of his Pennsylvania analysis. <a href=\"https://www.votebeat.org/national/2026/09/03/election-truth-alliance-walter-mebane-2024-election-fraud-model/\">votebeat.org</a>.</li>" +
      "<li>Whyard and Darr. 2025. \"Breaking New Ground: Field Office Strategies in the 2024 Presidential Election.\" <i>Presidential Studies Quarterly</i>. <a href=\"https://doi.org/10.1111/psq.70004\">doi:10.1111/psq.70004</a>. Examined; field-office data requested but not received.</li></ul>" +
      "<h3>eforensics and related work</h3><ul class='cite'>" +
      "<li>Mebane, Walter R., Jr. 2025. \"eforensics Analysis of the 2024 President Election in Pennsylvania.\" Version of June 2, 2025. University of Michigan. Precinct data in that paper: Lilli McGregor and the Election Truth Alliance. Source of every figure labelled \"as published\".</li>" +
      "<li>Ferrari, Diogo, Kevin McAlister, and Walter R. Mebane Jr. 2018. \"Developments in Positive Empirical Models of Election Frauds: Dimensions and Decisions.\" Summer Meeting of the Society for Political Methodology. The eforensics model re-implemented here. <b>The authors' R package was not run for this project</b>, so our eforensics figures are not the same statistics as Mebane's.</li>" +
      "<li>Klimek, Peter, Yuri Yegorov, Rudolf Hanel, and Stefan Thurner. 2012. \"Statistical Detection of Systematic Election Irregularities.\" <i>PNAS</i> 109(41): 16469–16473. The election-fingerprint idea behind the turnout-versus-share plots.</li>" +
      "<li>Johnson, Ethan. 2021. \"Constraining Localized Vote Tampering in the 2020 US Presidential Election.\" <a href=\"https://arxiv.org/abs/2110.03661\">arXiv:2110.03661</a>.</li></ul>" +
      "<h3>Statistical methods</h3><ul class='cite'>" +
      "<li>Benjamini, Yoav, and Yosef Hochberg. 1995. \"Controlling the False Discovery Rate: A Practical and Powerful Approach to Multiple Testing.\" <i>Journal of the Royal Statistical Society B</i> 57(1): 289–300.</li>" +
      "<li>Efron, Bradley. 2004. \"Large-Scale Simultaneous Hypothesis Testing: The Choice of a Null Hypothesis.\" <i>Journal of the American Statistical Association</i> 99(465): 96–104.</li></ul>" +
      "<p class='small'>Project by Ethan Fung and Leo Wylonis for Political Science 101: Midterm Elections, California Institute of Technology, taught by R. Michael Alvarez, Flintridge Foundation Professor of Political and Computational Social Science. Source code and data: <a href=\"https://github.com/efung2/PS-101-Final-Project\">github.com/efung2/PS-101-Final-Project</a>.</p></div>";
    app.innerHTML = h;
  }

  /* ---------------------------------------------------------------- eforensics comparison */
  const EF = { data: null, st: null };
  const pc = (a, b, d = 1) => (b ? ((100 * a) / b).toFixed(d) + "%" : "–");

  async function renderEforensics() {
    if (!EF.data) EF.data = await getJSON("data/eforensics-senate-2020/comparison.json");
    const D = EF.data, C = D.census, R = D.real, SIM = D.sim;
    if (!C) { app.innerHTML = '<div class="panel"><h2>No eforensics results yet</h2><p class="muted">Run pipeline/run_eforensics.py (see README).</p></div>'; return; }
    const t = C.totals;
    let h = "<h1>eforensics vs. our checks</h1>" + tags("ours", "ef", "sim") + "<p class='muted'>2020 U.S. Senate, " + fmt(t.states) + " states. Both methods are run on the <b>same " + fmt(t.units) + " census voting districts</b>: voting-age population and Senate votes from the ALARM Project's census-2020 files (votes from VEST). eforensics is Walter Mebane's Bayesian finite-mixture model of election frauds (the \"qbl\" model), re-implemented here from his specification.</p>";
    h += '<div class="cards">' +
      card("Census districts analysed", fmt(t.units), fmt(t.states) + " states, same districts for both methods") +
      card("eforensics: P(fraud) > 0.5", fmt(t.flag_05), pc(t.flag_05, t.units) + " of districts; " + fmt(t.flag_05_min_chain) + "–" + fmt(t.flag_05_max_chain) + " across chains", "accent") +
      card("eforensics: P(fraud) > 0.9", fmt(t.flag_09), pc(t.flag_09, t.units) + " of districts") +
      card("Our checks: remain for review", fmt(t.ours_remain), pc(t.ours_remain, t.units, 2) + " of districts; " + fmt(t.ours_screened) + " screened first") + "</div>";
    h += '<div class="callout"><b>Read these eforensics numbers with care.</b> This re-implementation puts ' + pc(t.flag_05, t.units, 0) + ' of districts in a fraud class and attributes ' + fmt(Math.round(t.fraud_votes)) + " of " + fmt(t.leader_votes) + " winners' votes (" + pc(t.fraud_votes, t.leader_votes, 0) + ") to fraud. That is far more than published applications of eforensics report (see below), and the model does the same on simulated elections with no fraud at all. Chains agreed (R-hat ≤ 1.1) in only " + fmt(t.converged_states) + " of " + fmt(t.states) + " states. These figures describe how the model behaves on this data, not how much fraud there was. <b>We did not run the authors' original R package</b> (eforensics with JAGS), so these are not the same statistics as Mebane's published analyses; an R script for that cross-check is in the project but was not run. Do not quote these figures as eforensics results.</div>";
    h += '<div class="panel"><h2>What an eforensics "fraud" classification means</h2><p class="muted">The model assumes that, without fraud, turnout and the winner\'s share vary across precincts independently and symmetrically on the logit scale, with each precinct free to deviate. Precincts that fit better with extra turnout and extra votes for the winner (for example, places where high turnout goes with strong support for the winner) are assigned to a fraud class. Real places produce such patterns for ordinary reasons: partisan geography, mobilisation, age and citizenship (voting-age population includes non-citizens). Mebane himself describes part of what the model labels as fraud as voters\' strategic behaviour.</p></div>';
    if (SIM && SIM.scenarios) {
      h += '<div class="panel"><h2>Test with known truth: simulated elections</h2><p class="small">Elections simulated on ' + esc(SIM.template_state) + "'s " + fmt(SIM.units) + " census districts (real sizes and counties). Both methods see exactly the same simulated counts. In the clean scenarios every flag is a false alarm.</p><div class='tw'><table><tr><th>Scenario</th><th class='num'>Planted frauds</th><th class='num'>eforensics &gt;0.5: false / caught</th><th class='num'>eforensics &gt;0.9: false / caught</th><th class='num'>Ours (remain): false / caught</th>" + (SIM.scenarios[0].ours_turnout ? "<th class='num'>Ours with turnout check: false / caught</th>" : "") + "</tr>" +
        SIM.scenarios.map((s) => "<tr><td style='white-space:normal;min-width:240px'>" + esc(s.description) + (s.eforensics.converged ? "" : " <span class='badge ok'>chains disagree</span>") + '</td><td class="num">' + fmt(s.planted) + '</td><td class="num">' + fmt(s.eforensics.false_05) + " / " + fmt(s.eforensics.caught_05) + '</td><td class="num">' + fmt(s.eforensics.false_09) + " / " + fmt(s.eforensics.caught_09) + '</td><td class="num">' + fmt(s.ours.false_remain) + " / " + fmt(s.ours.caught_remain) + "</td>" + (s.ours_turnout ? '<td class="num">' + fmt(s.ours_turnout.false_remain) + " / " + fmt(s.ours_turnout.caught_remain) + "</td>" : "") + "</tr>").join("") +
        "</table></div><p class='small'>Our checks were run without a second race here (no companion race is simulated), so the cross-race check could not help them. Planted fraud follows eforensics' own definition of incremental fraud (moderate shares of abstainers and opposition votes moved to the leader). <b>Neither method does well:</b> eforensics catches most planted frauds but buries them among more than a thousand false alarms; our checks raise no false alarms but miss this kind of fraud." + (SIM.scenarios[0].ours_turnout ? " The last column repeats our checks with the turnout check switched on (voting-age population as the eligible-voter count). It did not help here: this planted fraud moves a moderate share of votes in each precinct, less than the ordinary turnout differences between neighbouring precincts, and the turnout check only reliably catches large shifts (see Reliability on the PA 2024 tab)." : "") + "</p></div>";
    }

    h += '<div class="panel"><h2>Election fingerprint</h2><p class="small">Each dot is a census district: turnout (votes ÷ voting-age population) against the leader\'s share of the vote. Orange: eforensics P(fraud) &gt; 0.5. Ringed: remains on our review list.</p><div class="controls"><select id="efst" aria-label="State">' +
      C.states.map((s) => '<option value="' + esc(s.state_po) + '">' + esc(s.state) + "</option>").join("") + '</select></div><div id="efsc"></div>' +
      '<div class="legend"><span><i style="background:var(--s1)"></i>Not flagged by eforensics</span><span><i style="background:var(--flag)"></i>eforensics P(fraud) &gt; 0.5</span><span><i class="ring"></i>Remains on our list</span></div></div>';

    h += '<div class="panel"><h2>By state</h2><p class="small">"Chains" shows the range of eforensics flags across four independent sampling chains; a wide range or "no" under Converged means the model\'s answer depends on the run.</p><div class="tw"><table><tr><th>State</th><th class="num">Districts</th><th class="num">Fraud share π (2+3)</th><th class="num">eforensics &gt;0.5</th><th class="num">Chains</th><th class="num">&gt;0.9</th><th class="num">"Fraudulent" votes</th><th>Converged</th><th class="num">Ours: screened</th><th class="num">Ours: remain</th><th class="num">Both</th></tr>' +
      C.states.map((s) => "<tr><td>" + esc(s.state) + '</td><td class="num">' + fmt(s.n) + '</td><td class="num">' + pc(s.pi_mean[1] + s.pi_mean[2], 1) + '</td><td class="num">' + fmt(s.flag_05) + " <span class='small'>(" + pc(s.flag_05, s.n, 0) + ')</span></td><td class="num small">' + Math.min(...s.flag_05_by_chain) + "–" + Math.max(...s.flag_05_by_chain) + '</td><td class="num">' + fmt(s.flag_09) + '</td><td class="num">' + fmt(Math.round(s.fraud_votes_mean)) + " <span class='small'>(" + pc(s.fraud_votes_mean, s.leader_votes, 1) + ")</span></td><td>" + (s.converged ? "yes" : "<span class='badge ok'>no (R-hat " + Math.max(...s.rhat_pi.filter((x) => x != null)).toFixed(2) + ")</span>") + '</td><td class="num">' + fmt(s.ours_screened) + '</td><td class="num"><b>' + fmt(s.ours_remain) + '</b></td><td class="num">' + fmt(s.ef05_and_ours_remain) + "</td></tr>").join("") + "</table></div></div>";

    const why = {}; C.states.forEach((s) => Object.entries(s.ef05_outcome_in_ours || {}).forEach(([k, v]) => (why[k] = (why[k] || 0) + v)));
    const lab = { "not screened": "Not unusual against comparable districts", T: "Screened, not significant after multiple testing", E: "Screened, within the real spread of districts", C: "Screened, part of a cluster of similar districts", L: "Screened, same pattern in the presidential race" };
    const ord = ["not screened", "T", "E", "C", "L"];
    const mx = Math.max(1, ...ord.map((k) => why[k] || 0));
    h += '<div class="panel"><h2>What our checks say about eforensics\' flags</h2><p class="small">The ' + fmt(t.flag_05) + " districts eforensics puts in a fraud class (P &gt; 0.5), by how our checks treat them. " + fmt(t.ef05_and_ours_remain) + " are also on our review list.</p><div class='funnel'>" +
      ord.map((k) => '<div class="fr"><div class="fl">' + esc(lab[k]) + '</div><div class="fb"><div class="bar" style="width:' + Math.max(0.4, (100 * (why[k] || 0)) / mx) + '%"></div></div><div class="fv">' + fmt(why[k] || 0) + "</div></div>").join("") + "</div></div>";

    if (R && R.states && R.states.length) {
      const cen = {}; C.states.forEach((s) => (cen[s.state_po] = s));
      h += '<div class="panel"><h2>Robustness: real official counts</h2><p class="small">The census-district votes are estimates. In these states, census districts could be matched to MEDSL precincts with agreeing vote totals, so eforensics was re-run on the <b>official MEDSL counts</b> (voting-age population from the matched district). Our side is the Senate 2020 race in Results by race, restricted to the same precincts.</p><div class="tw"><table><tr><th>State</th><th class="num">Matched precincts</th><th class="num">eforensics &gt;0.5 (real counts)</th><th class="num">eforensics &gt;0.5 (census estimates)</th><th class="num">&gt;0.9 (real)</th><th>Converged</th><th class="num">Ours: remain</th></tr>' +
        R.states.map((s) => { const c = cen[s.state_po]; return "<tr><td>" + esc(s.state_po) + '</td><td class="num">' + fmt(s.n) + '</td><td class="num">' + fmt(s.flag_05) + " <span class='small'>(" + pc(s.flag_05, s.n, 0) + ')</span></td><td class="num">' + (c ? pc(c.flag_05, c.n, 0) : "–") + '</td><td class="num">' + fmt(s.flag_09) + "</td><td>" + (s.converged ? "yes" : "<span class='badge ok'>no</span>") + '</td><td class="num"><b>' + fmt(s.ours_remain) + "</b></td></tr>"; }).join("") +
        "</table></div><p class='small'>Matching rule per state and match rates: " + (R.match_report || []).filter((m) => m.used).map((m) => esc(m.state_po) + " " + m.usable_pct + "%").join(", ") + ". States below 45% were not used.</p></div>";
    }

    h += '<div class="panel"><h2>Compared with published results</h2><ul class="muted">' +
      "<li><b>eforensics as used by its author.</b> For the 2022 Philippine presidential election, Mebane's analysis of 105,649 precincts placed about 2,100 precincts in \"likely fraud\" and about 25,100 more in a \"mix of fraud and voter vote-shifting\" (roughly a quarter of precincts), about 2.1 million votes in total, and he concluded the result was not changed. eforensics, as its author applies it, routinely places many precincts in fraud classes. This re-implementation goes further (" + pc(t.flag_05, t.units, 0) + " of districts), so it is, if anything, harsher than the original.</li>" +
      "<li><b>A regression-based check of 2020.</b> A RAND study (Johnson, 2021) predicted every county's 2020 presidential vote from demographics and past results, then flagged counties more than 4 standard deviations off. In the disputed states only Rockdale County, Georgia, crossed that line, and the author found no conclusive evidence of localised fraud. Our checks reach a similar picture at the precinct level: " + fmt(t.ours_remain) + " of " + fmt(t.units) + " districts remain for review.</li></ul>" +
      '<p class="small">Sources: <a href="https://newsinfo.inquirer.net/?p=1607812">Inquirer, June 2022 (Mebane on the Philippine election)</a>; <a href="https://arxiv.org/abs/2110.03661">Johnson, Constraining Localized Vote Tampering in the 2020 US Presidential Election (arXiv 2110.03661)</a>.</p></div>';
    h += '<div class="panel"><h2>How this comparison was made</h2><ul class="muted">' +
      "<li><b>Units.</b> Census voting districts with voting-age population, at least one vote, and no more votes than voting-age residents (" + fmt(t.units) + " districts). Maine and Oregon (block-level files only), Arkansas (no Democrat ran) and Louisiana (multi-candidate race) are excluded, as is Georgia's special election.</li>" +
      "<li><b>eforensics.</b> Mebane's qbl specification: three classes (no fraud, incremental, extreme), k = 0.7, district-level random effects with N(0,1) and Exp(5) priors, binomial likelihoods for abstentions and leader votes, intercepts only. Re-implemented in Python (NumPyro); the class indicator is summed out and recovered per draw. " + D.settings.chains + " chains × " + D.settings.samples_per_chain + " draws after " + D.settings.warmup + " warm-up iterations per state. Leader = statewide winner; eligible voters = voting-age population (includes non-citizens, so turnout is understated where many residents cannot vote).</li>" +
      "<li><b>Flags.</b> eforensics: posterior probability of a fraud class above 0.5 (headline) or 0.9. Ours: precincts that survive every check (see Method), with the 2020 presidential race in the same districts as the cross-race companion.</li>" +
      "<li><b>Caveats.</b> This is a re-implementation, not the authors' JAGS code, and the authors' R package was not run for this project (an R script for it is included, unrun), so no number on this page comes from Mebane's own software. The model's posterior is often multimodal (\"incremental fraud\" with a tiny magnitude is almost the same as no fraud), so chains are reported separately. Census-district votes are estimates; the real-count table checks that conclusions do not depend on them.</li></ul></div>";
    app.innerHTML = h;
    const sel = $("#efst");
    const pick = EF.st || (C.states.find((s) => s.state_po === "GA") || C.states[0]).state_po;
    sel.value = pick;
    sel.onchange = () => { EF.st = sel.value; drawFingerprint(sel.value); };
    drawFingerprint(pick);
  }

  async function drawFingerprint(st) {
    const el = $("#efsc");
    let d;
    try { d = await getJSON("data/eforensics-senate-2020/units/" + st + ".json"); } catch (e) { el.innerHTML = '<p class="empty">No district data for this state.</p>'; return; }
    const ix = {}; d.fields.forEach((f, i) => (ix[f] = i));
    const { w, h } = size(el, 340), pad = { l: 58, r: 12, t: 10, b: 36 };
    const X = (v) => pad.l + v * (w - pad.l - pad.r), Y = (v) => h - pad.b - v * (h - pad.t - pad.b);
    let g = "";
    for (let i = 0; i <= 4; i++) { const v = i / 4; g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + pct(v, 0) + '</text><text x="' + X(v) + '" y="' + (h - 16) + '" text-anchor="middle">' + pct(v, 0) + "</text>"; }
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 2) + '" text-anchor="middle">turnout (votes ÷ voting-age population)</text>';
    const rows = d.rows.slice().sort((a, b) => (a[ix.pfraud] > 0.5) - (b[ix.pfraud] > 0.5) || a[ix.ours_remain] - b[ix.ours_remain]);
    const dots = rows.map((r, i) => {
      const f = r[ix.pfraud] > 0.5, o = r[ix.ours_remain];
      return '<circle cx="' + X(r[ix.turnout]) + '" cy="' + Y(r[ix.leader_share]) + '" r="' + (o ? 6 : 2.8) + '" fill="' + (f ? cssv("--flag") : cssv("--s1")) + '" fill-opacity="' + (o ? 1 : 0.5) + '" stroke="' + (o ? cssv("--ink") : "none") + '" stroke-width="' + (o ? 2 : 0) + '" data-i="' + i + '"/>';
    }).join("");
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="Turnout against leader share for ' + esc(st) + '">' + g + dots + '<text transform="translate(12 ' + (pad.t + (h - pad.t - pad.b) / 2) + ') rotate(-90)" text-anchor="middle">leader share of votes (' + esc(d.leader) + ")</text></svg>";
    const svg = $("svg", el);
    svg.onmousemove = (e) => { const c = e.target.closest("circle"); if (!c) return hideTip(); const r = rows[+c.dataset.i];
      showTip("<b>" + esc(r[ix.precinct]) + "</b><br>" + esc(r[ix.county]) + "<br>turnout " + pct(r[ix.turnout]) + " · leader " + pct(r[ix.leader_share]) + "<br>eforensics P(fraud) " + r[ix.pfraud].toFixed(2) + " · \"fraudulent\" votes " + fmt(Math.round(r[ix.fraud_votes])) + "<br>Our checks: " + (r[ix.ours_remain] ? "<b>remains for review</b>" : r[ix.ours_screened] ? "screened, then ruled out" : "not unusual"), e); };
    svg.onmouseleave = hideTip;
  }

  /* ---------------------------------------------------------------- Pennsylvania 2024 study */
  const PA = { data: null };
  const sg = (x, d = 0) => (x == null ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + nf.format(Math.abs(+x.toFixed(d))));
  const EXTRA = {
    P: ["Remains", ""], H: ["Explained by history", "ok"], A: ["Explained by campaign activity", "ok"],
    N: ["Remains (no 2020 match)", ""],
  };

  async function renderPA2024(secKey) {
    if (!PA.data) {
      try { PA.data = await getJSON("data/pa-2024-study/study.json"); }
      catch (e) { app.innerHTML = '<div class="panel"><h2>No Pennsylvania 2024 study yet</h2><p class="muted">Run pipeline/pa_convert.py, pa_features.py and pa_study.py (see README).</p></div>'; return; }
      try { PA.house = await getJSON("data/pa-2024-study/house.json"); } catch (e) { PA.house = null; }
      try { PA.sim = await getJSON("data/pa-2024-study/sim.json"); } catch (e) { PA.sim = null; }
      try { PA.camp = await getJSON("data/pa-campaigns/campaign.json"); } catch (e) { PA.camp = null; }
    }
    const D = PA.data, B = D.build, F = D.features, M = D.mebane, O = D.ours, st = {};
    O.stages.forEach((s) => (st[s.key] = s));
    const ev = F.events;
    const sec = {};
    let h = "<p class='muted'>Walter Mebane's eforensics model estimated more than 200,000 \"fraudulent\" votes in Pennsylvania's 2024 presidential election, then argued that most are probably ordinary voter behaviour in a heavily campaigned state. This page tests that idea directly: the same election, rebuilt from the state's own files, run through our checks with each precinct's history and nearby campaign activity taken into account.</p>";

    h += '<div class="cards">' +
      card("Precincts analysed", fmt(B.units), fmt(B.registered_total) + " registered voters, " + fmt(B.president.all_candidates) + " votes for President") +
      card("eforensics, as published", fmt(Math.round(M.table3.fraud_votes)) + "–" + fmt(Math.round(M.table2.fraud_votes)), "\"fraudulent\" votes in " + fmt(M.table3.fraud_precincts) + "–" + fmt(M.table2.fraud_precincts) + " precincts (Mebane 2025)", "accent") +
      card("Our checks: precincts remaining", fmt(st.pipeline.precincts) + " → " + fmt(st.campaign.precincts), "after the standard checks → after history and campaign activity") +
      card("Our checks: votes above expectation", fmt(Math.round(st.campaign.votes_above)), "votes for the leader (Trump) in the remaining precincts") + "</div>";

    h += '<div class="callout"><b>What we found.</b><ul class="tight">' +
      "<li><b>Far fewer votes are called into question.</b> Our checks leave " + fmt(st.campaign.precincts) + " precincts and about " + fmt(Math.round(st.campaign.votes_above)) + " leader votes above expectation, against " + fmt(Math.round(M.table3.fraud_votes)) + " to " + fmt(Math.round(M.table2.fraud_votes)) + " \"fraudulent\" votes in the eforensics analysis. This supports the hypothesis that a model allowing for legitimate variation predicts fewer.</li>" +
      "<li><b>Precinct history did the explaining, not campaign events.</b> Each precinct's 2020 result, 2020 turnout, population make-up and party registration account for most of what looks unusual. Adding nearby campaign events changed almost nothing (" + fmt(st.history.precincts) + " precincts remain with or without it).</li>" +
      (PA.camp ? "<li><b>Campaign events did not line up with higher turnout.</b> From 2020 to 2024, statewide turnout changed by " + sg(PA.camp.change.statewide.all, 2) + " points, and it rose less where campaigns held more events; comparing precincts within the same county, the link is close to zero. See <a href=\"#/pa2024/campaigns\">Campaigns &amp; turnout</a>.</li>" : "") +
      (PA.sim && PA.sim.scenarios && PA.sim.scenarios[0].eforensics ? "<li><b>Tested on simulated elections with known truth.</b> With no fraud at all, eforensics put about " + Math.round((100 * PA.sim.scenarios[0].eforensics.flag) / PA.sim.scenarios[0].units) + "% of precincts in a fraud class; our checks flagged " + fmt(PA.sim.scenarios[0].ours.flag) + ". With planted fraud, ours caught most large cases and few small ones (see Simulated elections below).</li>" : "") +
      (PA.house ? "<li><b>House races and spending.</b> In the 17 U.S. House races, " + fmt(PA.house.stages.pipeline) + " precincts survived the standard checks and " + fmt(PA.house.stages.spending) + " remain after history and campaign spending; spending explained " + fmt(PA.house.stages.history - PA.house.stages.spending) + ".</li>" : "") +
      "<li><b>Fewer flags is not the same as a better detector.</b> Our checks only catch large shifts in a single precinct (see <a href=\"#/reliability\">Reliability</a> for PA 2024 in Results by race), and neither method can show whether anything improper happened.</li></ul></div>";

    /* ---- headline comparison */
    const rows = [
      ["eforensics: county effects (Mebane, Table 2)", M.table2.fraud_votes, fmt(Math.round(M.table2.lo)) + " to " + fmt(Math.round(M.table2.hi)), "last"],
      ["eforensics: county effects in fraud size too (Mebane, Table 3)", M.table3.fraud_votes, fmt(Math.round(M.table3.lo)) + " to " + fmt(Math.round(M.table3.hi)), "last"],
      ["Trump's winning margin, for scale", M.margin, "official result, as cited by Mebane", "muted"],
      ["Mebane's own narrowed figure", M.narrowed, "the part he judges most likely to be real distortions", "last"],
      ["Our checks: standard checks only", st.pipeline.votes_above, fmt(st.pipeline.precincts) + " precincts", ""],
      ["Our checks: + precinct history", st.history.votes_above, fmt(st.history.precincts) + " precincts", ""],
      ["Our checks: + campaign activity", st.campaign.votes_above, fmt(st.campaign.precincts) + " precincts", ""],
    ];
    const mx = Math.max(...rows.map((r) => r[1]));
    h += '<div class="panel"><h2>Votes each approach calls into question</h2><p class="small">Orange: eforensics\' estimate of "fraudulent" votes for the leader, as published. Blue: in our approach, votes for the leader above what the model expects, summed over precincts that survive every check.</p><div class="vs">' +
      rows.map((r) => '<div class="fr"><div class="fl">' + esc(r[0]) + '<span class="small">' + esc(r[2]) + '</span></div><div class="fb"><div class="bar ' + r[3] + '" style="width:' + Math.max(0.4, (100 * r[1]) / mx) + '%"></div></div><div class="fv">' + fmt(Math.round(r[1])) + "</div></div>").join("") +
      "</div><p class='small' style='margin-top:10px'>The two numbers answer related but different questions. eforensics estimates fraud in every precinct from the statewide pattern of turnout and vote share. Ours counts only precincts that stand out from comparable precincts and cannot be explained. Most remaining precincts have <i>fewer</i> leader votes than expected (about " + fmt(Math.round(-st.campaign.votes_below)) + " in total), because what stands out is low turnout. A looser count over all " + fmt(O.screened_looser.precincts) + " screened precincts gives " + fmt(Math.round(O.screened_looser.above)) + " votes above and " + fmt(Math.round(-O.screened_looser.below)) + " below expectation.</p></div>";

    /* ---- funnel and review table */
    const fun = [
      ["Screened as unusual", O.screened, "turnout, vote share or President-versus-Senate gap"],
      ["Remain after the standard checks", st.pipeline.precincts, "multiple testing, empirical null, clusters, other race"],
      ["Not explained by precinct history", st.history.precincts, "2020 result and turnout, population make-up, party registration"],
      ["Not explained by campaign activity", st.campaign.precincts, "nearby campaign events from FEC records"],
    ];
    h += '<div class="panel"><h2>From screen to review list</h2><p class="small">The first two rows are the same checks as for PA 2024 in Results by race. The last two are extra checks used only in this study: a precinct is explained when its z-score falls below ' + O.explain_z + " once the extra information is in the model.</p><div class='funnel'>" +
      fun.map((s, i) => '<div class="fr"><div class="fl">' + esc(s[0]) + '<span class="small">' + esc(s[2]) + '</span></div><div class="fb"><div class="bar' + (i === fun.length - 1 ? " last" : "") + '" style="width:' + Math.max(0.4, (100 * s[1]) / Math.max(1, O.screened)) + '%"></div></div><div class="fv">' + fmt(s[1]) + "</div></div>").join("") + "</div></div>";

    sec.summary = h; h = "";
    const zc = (z) => (z == null ? "–" : zf(z));
    h += '<div class="panel"><h2>The ' + fmt(D.review.length) + ' precincts that survived the standard checks</h2><p class="small">Turnout is votes for President ÷ registered voters. The three z-scores show how unusual the flagged signal is against the county alone, then with precinct history, then with campaign activity added (not computed for the gap between races). The last column is zero once a precinct is explained.</p><div class="tw"><table class="compact"><tr><th>Precinct</th><th>Signal</th><th>Outcome</th><th class="num">Registered</th><th class="num">Turnout <span class="small">(expected)</span></th><th class="num">Trump <span class="small">/ Senate R</span></th><th class="num">z: county</th><th class="num">+ history</th><th class="num">+ campaign</th><th class="num">Leader votes vs expected</th></tr>' +
      D.review.map((r) => {
        const sig = r.signals.split("").map((l) => SIG[LETTER2SIG[l]].label).join(", ");
        const m = r.signals.includes("R") ? "turnout" : r.signals.includes("S") ? "share" : null;
        const z = m ? r.z[m] : { county: null, history: null, campaign: null };
        const b = m ? (EXTRA[r.extra[m]] || EXTRA.P) : ["Remains (gap z " + zc(r.cross_z) + ")", ""];
        return "<tr><td>" + esc(r.precinct) + "<br><span class='small'>" + esc(r.county) + " County</span></td><td>" + esc(sig) + '</td><td><span class="badge ' + b[1] + '">' + esc(b[0]) + '</span></td><td class="num">' + fmt(r.registered) + '</td><td class="num">' + pct(r.turnout) + " <span class='small'>(" + pct(r.turnout_expected) + ')</span></td><td class="num">' + pct(r.leader_share) + " <span class='small'>/ " + pct(r.other_race_leader_share) + '</span></td><td class="num">' + zc(z.county) + '</td><td class="num">' + zc(z.history) + '</td><td class="num">' + zc(z.campaign) + '</td><td class="num">' + sg(r.excess_campaign) + "</td></tr>";
      }).join("") + "</table></div>" +
      "<p class='small' style='margin-top:10px'><b>Reading the list.</b> " + fmt(D.review.filter((r) => r.signals.includes("R") && r.turnout < r.turnout_expected).length) + " of the " + fmt(D.review.length) + " stand out for <i>low</i> turnout. Several are in college towns (Gettysburg, Indiana, Meadville, Lower Oxford near Lincoln University), where students register and then leave or do not vote; those tied to 2020 are explained once history is included. Milford Township and Milford Borough (Pike County) show mirror-image gaps between the presidential and Senate results, the pattern produced when two precincts' figures are swapped in one race in a results file: a record to check against the county canvass, not evidence about voters. \"No 2020 match\" means the precinct could not be linked to a 2020 census voting district, so the history check could not be applied.</p></div>";

    sec.data = h; h = "";
    /* ---- campaign activity */
    const mod = (m, k) => D.signals[m].models[k];
    const cf = (m) => mod(m, "campaign").coef.filter((c) => /^events_/.test(c.name));
    const CP = PA.camp;
    const r2 = (x) => (x < 0 ? "−" : "+") + Math.abs(x).toFixed(2);
    const pt = (x) => sg(x, 2) + " points";
    h += '<div class="callout"><b>The question.</b> If campaign events bring voters out, precincts near them should have higher turnout, or at least turnout that rose more than elsewhere. A boost like that, left out of a fraud model, could be mistaken for fraud. This section follows the evidence in four steps, from the raw data to the study\'s own models.</div>';
    h += '<div class="panel"><h2>What was measured</h2>' + tags("data") + "<p class='muted'>Campaign activity is measured from Federal Election Commission spending records: payments by the two presidential campaigns and their national party committees to Pennsylvania venues for event space (" + esc(ev.window[0]) + " to " + esc(ev.window[1]) + "). That gives " + fmt(ev.venues) + " venues, " + fmt(ev.dem) + " on the Democratic side and " + fmt(ev.rep) + " on the Republican side, located by ZIP code. A precinct's exposure to a side is the sum over that side's venues of a weight that halves about every 10 km (e<sup>−distance ÷ " + ev.decay_km + " km</sup>).</p>" +
      '<h3>Where the events were</h3><div id="pamap"></div>' +
      '<div class="legend"><span><i style="background:var(--ink3);opacity:.5"></i>Precinct</span><span><i class="sq" style="background:var(--s1)"></i>Democratic-side event venue</span><span><i class="tri"></i>Republican-side event venue</span><span><i style="background:var(--flag)"></i>Precinct on the review list</span></div></div>';
    if (CP) {
      const L = CP.levels_2024, C = CP.change, top = CP.fifths.all[4];
      const fig = (f, alt, cap) => '<figure class="fig"><a href="data/pa-campaigns/' + f + '" target="_blank" rel="noopener" title="Open full size"><img src="data/pa-campaigns/' + f + '" alt="' + esc(alt) + '" width="2400" height="1536" loading="lazy"></a><figcaption>' + cap + "</figcaption></figure>";
      h += '<div class="panel"><h2><span class="stepn">1</span>2024: votes line up with where each party\'s voters live</h2>' + tags("data") +
        "<p class='muted'>The plain relationship between campaign events and votes in 2024. Top row: Pennsylvania's " + fmt(L.counties) + " counties. Bottom row: " + fmt(L.precincts) + " precincts, with a line through the middle of the cloud.</p>" +
        fig("campaign-turnout.png", "Six scatter plots of 2024 turnout, Harris votes and Trump votes per registered voter against nearby campaign events, for counties and precincts.",
          "Pennsylvania 2024. Left: all votes for President ÷ registered voters. Middle: Harris votes ÷ registered voters against Democratic-side events. Right: Trump votes ÷ registered voters against Republican-side events. Click to enlarge.") +
        "<ul class='muted tight'><li><b>Harris did better where Democrats campaigned</b> (precinct rank correlation " + r2(L.dem.precinct_rho) + "), and <b>Trump did worse where Republicans campaigned</b> (" + r2(L.rep.precinct_rho) + "). Overall turnout was a little <i>lower</i> where events were concentrated (" + r2(L.all.precinct_rho) + ").</li>" +
        "<li><b>This is geography, not campaigning.</b> Both sides rented venues in cities and large towns (Philadelphia, Pittsburgh, Erie, Harrisburg, Allentown, Reading and others), and exposure adds up every venue within a few miles, so it is highest in dense urban areas, Philadelphia above all. Those areas lean Democratic and often have lower turnout, so “more events nearby” largely means “more urban”. That is why Republican events seem to come with <i>fewer</i> Trump votes.</li></ul>" +
        "<p class='small'>Rank correlation (Spearman ρ) runs from −1 to +1; 0 means no relationship. It measures association only.</p></div>";
      h += '<div class="panel"><h2><span class="stepn">2</span>2020 → 2024: did more campaigning mean more votes than last time?</h2>' + tags("data") +
        "<p class='muted'>Comparing each precinct with <i>itself</i> four years earlier removes its long-standing lean. Each point is the change from 2020 to 2024, in percentage points of registered voters, using the state's official files for both years (" + fmt(C.precincts) + " precincts that could be linked across years).</p>" +
        fig("campaign-change.png", "Six scatter plots of the change from 2020 to 2024 in turnout, Democratic votes and Trump votes per registered voter against nearby campaign events.",
          "Change from 2020 to 2024. Left: turnout. Middle: Harris 2024 minus Biden 2020. Right: Trump 2024 minus Trump 2020. Points above the zero line went up. Click to enlarge.") +
        "<ul class='muted tight'><li><b>Statewide:</b> turnout " + pt(C.statewide.all) + " (" + C.rates["2020"].all.toFixed(1) + "% → " + C.rates["2024"].all.toFixed(1) + "%), Trump " + pt(C.statewide.rep) + ", Harris compared with Biden " + pt(C.statewide.dem) + ".</li>" +
        "<li><b>The rise was smaller, not bigger, where campaigns held more events.</b> Rank correlations across precincts: turnout " + r2(C.all.precinct_rho) + ", Harris vs Biden " + r2(C.dem.precinct_rho) + " (against Democratic events), Trump " + r2(C.rep.precinct_rho) + " (against Republican events).</li>" +
        "<li><b>Philadelphia,</b> the most-campaigned county: turnout " + pt(C.counties_named.Philadelphia.all) + ", Harris compared with Biden " + pt(C.counties_named.Philadelphia.dem) + ", Trump " + pt(C.counties_named.Philadelphia.rep) + ".</li></ul>" +
        "<p class='small'>Left out: " + fmt(C.counts.redrawn) + " precincts whose registered voters changed by more than a third (probably redrawn) and " + fmt(C.counts.small) + " with fewer than " + C.min_registered + " registered voters. Linked precincts cover about 99% of registered voters and votes in both years.</p></div>";
      h += '<div class="panel"><h2><span class="stepn">3</span>Same county, different distance from the campaigns</h2>' + tags("data") +
        "<p class='muted'>Much of Step 2 is a big-city effect: " + Math.round(100 * top.share_philadelphia) + "% of the most-campaigned fifth of precincts are in Philadelphia. To remove differences between counties, compare precincts only with others in the same county. Precincts are split into five equal groups by campaign exposure. <b>All Pennsylvania</b> ranks them by exposure as measured. <b>Within the same county</b> ranks them by exposure compared with the rest of their county, and shows each precinct's change compared with its county's change.</p>" +
        '<div class="controls"><div class="seg" role="group" aria-label="Comparison" id="fifseg"><button data-k="all" aria-pressed="' + (PA.fk !== "within") + '">All Pennsylvania</button><button data-k="within" aria-pressed="' + (PA.fk === "within") + '">Within the same county</button></div></div>' +
        '<div id="fifths"></div><div class="legend" id="fiflegend"></div>' +
        "<ul class='muted tight' style='margin-top:10px'><li><b>Across the state,</b> the least-campaigned fifth of precincts had turnout " + pt(CP.fifths.all[0].all) + " and Trump " + pt(CP.fifths.all[0].rep) + "; the most-campaigned fifth had turnout " + pt(CP.fifths.all[4].all) + " and Harris compared with Biden " + pt(CP.fifths.all[4].dem) + ".</li>" +
        "<li><b>Within counties the bars nearly vanish.</b> Every fifth is within " + Math.max(...CP.fifths.within.flatMap((r) => [r.all, r.dem, r.rep].map(Math.abs))).toFixed(2) + " points of its county, and the rank correlation between relative exposure and relative change is " + r2(C.within_county_precinct_rho.all) + " for turnout, " + r2(C.within_county_precinct_rho.dem) + " for the Democratic vote and " + r2(C.within_county_precinct_rho.rep) + " for Trump. Precincts closer to campaign events did not turn out more, or shift more toward the side that campaigned there, than their neighbours.</li></ul></div>";
    }
    h += '<div class="panel"><h2><span class="stepn">4</span>Inside the study\'s models</h2>' + tags("ours") +
      "<p class='muted'>Our checks compare each precinct with its own county and, in this study, with its own history: the 2020 result and turnout, population make-up and party registration. Adding campaign exposure to those models barely changes what they explain.</p>" +
      '<div class="kv">' +
      "<div><div class='k'>Turnout explained within counties</div><div class='v'>" + pct(mod("turnout", "history").r2_within, 1) + " → " + pct(mod("turnout", "campaign").r2_within, 1) + "</div><div class='n'>precinct history alone → with campaign events added</div></div>" +
      "<div><div class='k'>Vote share explained within counties</div><div class='v'>" + pct(mod("share", "history").r2_within, 1) + " → " + pct(mod("share", "campaign").r2_within, 1) + "</div><div class='n'>precinct history alone → with campaign events added</div></div>" +
      "<div><div class='k'>Precincts with |z| ≥ 4 on turnout</div><div class='v'>" + fmt(mod("turnout", "history").n_abs_z_ge_4) + " → " + fmt(mod("turnout", "campaign").n_abs_z_ge_4) + "</div><div class='n'>of " + fmt(D.signals.turnout.in_models) + " precincts, before any further check</div></div></div>" +
      '<div class="tw"><table><tr><th>Outcome</th><th>Campaign events nearby</th><th class="num">Effect of a typical difference</th><th class="num">Margin of error (±2 SE)</th><th>Distinguishable from zero?</th></tr>' +
      [["turnout", "Turnout"], ["share", "Harris share of two-party vote"]].map(([m, lab]) => cf(m).map((c) =>
        "<tr><td>" + lab + "</td><td>" + (c.name === "events_dem_log" ? "Democratic side" : "Republican side") + '</td><td class="num">' + sg(c.iqr_effect_points, 2) + ' points</td><td class="num">± ' + (2 * c.iqr_effect_se_points).toFixed(2) + " points</td><td>" + (Math.abs(c.z) >= 2 ? "yes (z = " + zf(c.z) + ")" : "no (z = " + zf(c.z) + ")") + "</td></tr>").join("")).join("") +
      "</table></div><p class='small' style='margin-top:8px'>\"Typical difference\" is the gap between a precinct at the 25th and one at the 75th percentile of exposure <i>within the same county</i>. Standard errors are clustered by county. These are associations, not effects of campaigning: campaigns choose where to hold events. All are well under one percentage point, which is why the campaign term rules out no additional precincts.</p>" + "</div>";
    h += '<div class="callout o"><b>What this means for the hypothesis.</b> Campaign activity, as far as it can be measured from FEC venue records, does not explain the anomalies. Its raw link with votes is mostly geography (Step 1), the change since 2020 runs the other way (Step 2), and within counties it is close to zero (Steps 3 and 4). What brought the number of questioned votes far below eforensics\' was each precinct\'s own history (see <a href="#/pa2024/summary">Summary</a>). This does not show that campaigns do not matter: venue rentals miss door-knocking, advertising and outside groups (see Limits below).</div>';
    if (CP && CP.files) {
      h += '<div class="panel"><h2>Download the data behind these graphs</h2><p class="small">All files are in <code>docs/data/pa-campaigns/</code> in the project repository. Percentages in the CSV files are stored as fractions (0.0123 = 1.23 points).</p><div class="tw"><table class="compact"><tr><th>File</th><th>What it contains</th><th class="num">Size</th></tr>' +
        CP.files.map((f) => '<tr><td><a href="data/pa-campaigns/' + esc(f.path) + '" download>' + esc(f.path.split("/").pop()) + "</a></td><td class='wrap-ok'>" + esc(f.about) + '</td><td class="num">' + (f.bytes >= 1e6 ? (f.bytes / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(f.bytes / 1e3)) + " KB") + "</td></tr>").join("") +
        "</table></div></div>";
    }
    sec.campaigns = h; h = "";
    /* ---- House races and FEC spending */
    const HS = PA.house;
    if (HS) {
      const hs = HS.stages, money = (x) => (x == null ? "–" : x >= 1e6 ? "$" + (x / 1e6).toFixed(1) + "M" : x >= 1e3 ? "$" + Math.round(x / 1e3) + "K" : "$" + fmt(Math.round(x)));
      const bt = HS.between, b1 = bt.spending_only, b2 = bt.spending_and_incumbency;
      const nm = (c) => (c ? esc(c.name.replace(/\b(\w)(\w*)/g, (_, a, b) => a + b.toLowerCase()).replace("Mackenzie", "MacKenzie").replace("Devaughn", "DeVaughn")) + "<br><span class='small'>" + money(c.disbursements) + (c.status === "incumbent" ? " · incumbent" : "") + "</span>" : "<span class='small'>no candidate</span>");
      h += '<div class="panel"><h2>House races: does campaign spending explain the anomalies?</h2>' +
        "<p class='muted'>The same checks were run on all 17 of Pennsylvania's 2024 U.S. House races (<b>PA 2024 House</b> in Results by race), with the presidential race as the second race on the ballot. Campaign activity here is what each nominee's campaign spent, from the Federal Election Commission's candidate summary file. Spending is known for a whole district, not for a single precinct.</p>" +
        '<div class="kv">' +
        "<div><div class='k'>Screened as unusual</div><div class='v'>" + fmt(HS.screened) + "</div><div class='n'>of " + fmt(HS.precincts) + " precinct rows</div></div>" +
        "<div><div class='k'>Remain after the standard checks</div><div class='v'>" + fmt(hs.pipeline) + "</div><div class='n'>almost all for low turnout</div></div>" +
        "<div><div class='k'>Not explained by history → by spending</div><div class='v'>" + fmt(hs.history) + " → " + fmt(hs.spending) + "</div><div class='n'>same rule as above: z-score below " + HS.explain_z + "</div></div></div>" +
        '<div class="tw"><table class="compact"><tr><th class="num">District</th><th>Democrat <span class="small">· spent</span></th><th>Republican <span class="small">· spent</span></th><th class="num">House D share</th><th class="num">Harris share</th><th class="num">House D vs Harris</th><th class="num">Remain</th></tr>' +
        HS.districts.map((d) => '<tr><td class="num">' + d.district + "</td><td>" + nm(d.dem) + "</td><td>" + nm(d.rep) + '</td><td class="num">' + (d.contested ? pct(d.house_dem_share) : "uncontested") + '</td><td class="num">' + pct(d.president_dem_share) + '</td><td class="num">' + (d.candidate_effect == null ? "–" : sg(100 * d.candidate_effect, 1) + " pts") + '</td><td class="num">' + fmt(d.remain) + "</td></tr>").join("") +
        "</table></div><p class='small' style='margin-top:6px'>Spent: total disbursements of the candidate's campaign for the whole 2023-24 cycle, primary included. Harris share is in the same precincts as the House race. \"House D vs Harris\": how many points the House Democrat ran ahead of (+) or behind (−) Harris; negative values mean the Republican House candidate ran ahead of Trump.</p>" +
        '<h3>Between districts: spending and how far House candidates ran from the top of the ticket</h3><div id="hsc"></div>' +
        '<div class="legend"><span><i style="background:var(--s1)"></i>Democratic incumbent</span><span><i style="background:var(--flag)"></i>Republican incumbent</span></div>' +
        "<p class='small'>Across the " + bt.n + " contested districts, a doubling of the Democrat's spending relative to the Republican's goes with the Democrat running " + sg(b1.slope_per_doubling, 2) + " points further ahead of Harris (± " + (2 * b1.se_per_doubling).toFixed(2) + "; spending explains " + pct(b1.r2, 0) + " of the differences between districts), which is not distinguishable from no effect. Incumbency looks more important: with both in the model, an incumbent's party runs about " + Math.abs(b2.incumbency).toFixed(1) + " points better (± " + (2 * b2.incumbency_se).toFixed(1) + "), and the two together explain " + pct(b2.r2, 0) + ". With only " + bt.n + " districts, neither estimate is precise. The biggest gap is District 1, where Republican Brian Fitzpatrick ran about " + Math.abs(HS.districts[0].candidate_effect * 100).toFixed(0) + " points ahead of Trump.</p>" +
        "<p class='small'><b>Within districts, spending cannot explain a single precinct.</b> Every precinct in a district gets the same spending, and our checks already compare each precinct only with its own district and county, so district-wide effects like spending are taken out before anything is flagged. Adding spending to the precinct models explained " + fmt(hs.history - hs.spending) + " more precinct" + (hs.history - hs.spending === 1 ? "" : "s") + " (z-score just under " + HS.explain_z + "). As for President, precinct history explained most of the list.</p>";
      const zc2 = (z) => (z == null ? "–" : zf(z));
      const OUT = { H: ["Explained by history", "ok"], F: ["Explained by spending", "ok"], P: ["Remains", ""], N: ["Remains (no 2020 match)", ""] };
      h += '<details class="more"><summary>The ' + fmt(HS.review.length) + " House precincts that survived the standard checks</summary><div class='tw'><table class='compact'><tr><th>Precinct</th><th class='num'>District</th><th>Signal</th><th class='num'>Turnout <span class='small'>(peers)</span></th><th class='num'>z: county</th><th class='num'>+ history</th><th class='num'>+ spending</th><th>Outcome</th></tr>" +
        HS.review.map((r) => { const m = r.signals.includes("R") ? "turnout" : r.signals.includes("S") ? "share" : null; const z = m ? r.z[m] : {};
          const b = m ? OUT[r.extra[m]] || OUT.P : ["Remains (gap between races, z " + zc2(r.cross_z) + ")", ""];
          return "<tr><td>" + esc(r.precinct) + "<br><span class='small'>" + esc(r.county) + " County</span></td><td class='num'>" + r.district + "</td><td>" + esc(r.signals.split("").map((l) => SIG[LETTER2SIG[l]].label).join(", ")) + "</td><td class='num'>" + pct(r.turnout) + " <span class='small'>(" + pct(r.turnout_peer) + ")</span></td><td class='num'>" + zc2(z.county) + "</td><td class='num'>" + zc2(z.history) + "</td><td class='num'>" + zc2(z.spending) + '</td><td><span class="badge ' + b[1] + '">' + esc(b[0]) + "</span></td></tr>"; }).join("") +
        "</table></div><p class='small'>Most of these are the same low-turnout precincts as on the presidential list (college towns and small boroughs). Turnout in a House race is House votes ÷ registered voters. Precincts split between two districts (" + fmt(HS.split_rows) + " rows) are not compared on turnout.</p></details></div>";
    }

    sec.house = h; h = "";
    /* ---- simulated elections */
    const SM = PA.sim;
    if (SM && SM.scenarios && SM.scenarios[0].eforensics) {
      const sc = {}; SM.scenarios.forEach((s) => (sc[s.key] = s));
      const clean = SM.scenarios.filter((s) => s.planted === 0), fr = sc.fraud;
      const cellOf = (t, f) => fr.cells.find((c) => c.type === t && c.size === f);
      const TYPE = { add: "Ballot stuffing / paid turnout", switch: "Vote switching", discard: "Discarding ballots" };
      const UNIT = { add: "of registered voters added for the leader", switch: "of the precinct's votes moved to the leader", discard: "of the precinct's votes (runner-up) thrown away" };
      h += '<div class="panel"><h2>Simulated elections: false alarms and planted fraud</h2>' +
        "<p class='muted'>Real data cannot tell us which method is right, because nobody knows the true amount of fraud. Simulations can: we build elections on Pennsylvania's real " + fmt(SM.units) + " precincts where we decide the truth, then run both methods. Each precinct's turnout and vote share are drawn around what its history predicts, so the elections are clean except for what we add.</p>" +
        "<h3>1. Clean elections, with campaigns of different strength</h3><p class='small'>No fraud anywhere, so <b>every flag is a false alarm</b>. A campaign effect raises turnout in precincts near campaign events (by up to about 5 or 10 points in the most-exposed precincts) and tilts the vote slightly toward the side that campaigned there.</p>" +
        '<div class="tw"><table class="compact wraph"><tr><th>Simulated election</th><th class="num">eforensics: flagged</th><th class="num">eforensics: "fraudulent" votes</th><th class="num">eforensics + campaigns: flagged</th><th class="num">eforensics + campaigns: votes</th><th class="num">Our checks</th><th class="num">Ours + history, campaigns</th></tr>' +
        clean.map((s) => "<tr><td class='wrap-ok'>" + esc(s.description) + '</td><td class="num">' + fmt(s.eforensics.flag) + " <span class='small'>(" + pc(s.eforensics.flag, s.units, 0) + ')</span></td><td class="num">' + fmt(Math.round(s.eforensics.fraud_votes)) + '</td><td class="num">' + fmt(s.eforensics_c.flag) + " <span class='small'>(" + pc(s.eforensics_c.flag, s.units, 0) + ')</span></td><td class="num">' + fmt(Math.round(s.eforensics_c.fraud_votes)) + '</td><td class="num"><b>' + fmt(s.ours.flag) + '</b></td><td class="num"><b>' + fmt(s.ours_full.flag) + "</b></td></tr>").join("") +
        "</table></div>" +
        "<h3>2. Planted fraud of known type and size</h3><p class='small'>On the moderate-campaign election, " + fmt(fr.planted) + " precincts were given fraud on purpose: " + SM.per_cell + " precincts for each type and size, " + fmt(Math.round(fr.true_fraud_votes)) + " fraudulent votes in all. A method <b>catches</b> a planted precinct if it flags it. False alarms are flags on the other " + fmt(fr.units - fr.planted) + " precincts.</p>" +
        '<div class="tw"><table class="compact wraph"><tr><th>Type of fraud</th><th class="num">Size</th><th class="num">eforensics caught</th><th class="num">eforensics told about campaigns</th><th class="num">Our checks caught</th><th class="num">Ours + history and campaigns</th></tr>' +
        Object.keys(TYPE).map((t) => SM.sizes.map((f, j) => { const c = cellOf(t, f);
          return "<tr>" + (j === 0 ? "<td rowspan='" + SM.sizes.length + "'><b>" + TYPE[t] + "</b><br><span class='small'>" + UNIT[t] + "</span></td>" : "") + '<td class="num">' + Math.round(f * 100) + '%</td><td class="num">' + c.eforensics + " of " + c.planted + '</td><td class="num">' + c.eforensics_c + " of " + c.planted + '</td><td class="num">' + c.ours + " of " + c.planted + '</td><td class="num">' + c.ours_full + " of " + c.planted + "</td></tr>"; }).join("")).join("") +
        "<tr><td colspan='2'><b>False alarms</b> (clean precincts flagged)</td><td class='num'><b>" + fmt(fr.eforensics.false) + "</b></td><td class='num'><b>" + fmt(fr.eforensics_c.false) + "</b></td><td class='num'><b>" + fmt(fr.ours.false) + "</b></td><td class='num'><b>" + fmt(fr.ours_full.false) + "</b></td></tr>" +
        "<tr><td colspan='2'><b>\"Fraudulent\" votes estimated</b> (true: " + fmt(Math.round(fr.true_fraud_votes)) + ")</td><td class='num'>" + fmt(Math.round(fr.eforensics.fraud_votes)) + "</td><td class='num'>" + fmt(Math.round(fr.eforensics_c.fraud_votes)) + "</td><td class='num' colspan='2'><span class='small'>not estimated</span></td></tr>" +
        "</table></div>" +
        (() => {
          const efPct = clean.map((s) => (100 * s.eforensics.flag) / s.units), efV = clean.map((s) => s.eforensics.fraud_votes), oc = clean.map((s) => s.ours.flag), of = clean.map((s) => s.ours_full.flag);
          const rng = (a, f) => (Math.min(...a) === Math.max(...a) ? f(Math.min(...a)) : f(Math.min(...a)) + " to " + f(Math.max(...a)));
          const big = cellOf("add", SM.sizes[SM.sizes.length - 1]);
          return '<div class="callout"><b>What this shows.</b> In clean elections, where there was no fraud at all, eforensics placed ' + rng(efPct, (x) => Math.round(x) + "%") + " of precincts in a fraud class and estimated " + rng(efV, (x) => fmt(Math.round(x))) + " \"fraudulent\" votes. Telling it about the campaigns changed that only a little. Our checks left " + rng(oc, fmt) + " clean precinct" + (Math.max(...oc) === 1 ? "" : "s") + " on the list (" + rng(of, fmt) + " after the history and campaign checks). With planted fraud, our checks caught " + fmt(fr.ours.caught) + " of " + fmt(fr.planted) + ", mostly the largest cases (" + big.ours + " of " + big.planted + " precincts where ballots equal to " + Math.round(100 * big.size) + "% of registered voters were added), with " + fmt(fr.ours.false) + " false alarm" + (fr.ours.false === 1 ? "" : "s") + "; eforensics flagged " + fmt(fr.eforensics.caught) + " of the planted precincts but also " + fmt(fr.eforensics.false) + " clean ones. Since it flags about " + Math.round((100 * fr.eforensics.false) / (fr.units - fr.planted)) + "% of clean precincts anyway, picking that share of precincts at random would \"catch\" about " + fmt(Math.round((fr.eforensics.false / (fr.units - fr.planted)) * fr.planted)) + " of the " + fmt(fr.planted) + ", so its catches are only a little better than chance. Its estimate of " + fmt(Math.round(fr.eforensics.fraud_votes)) + " \"fraudulent\" votes compares with " + fmt(Math.round(fr.true_fraud_votes)) + " actually planted.</div>" +
            '<div class="callout o"><b>For the hypothesis.</b> Stronger campaign effects pushed eforensics\' false alarms up (from ' + fmt(sc.clean_none.eforensics.flag) + " to " + fmt(sc.clean_strong.eforensics.flag) + " precincts, " + fmt(Math.round(sc.clean_none.eforensics.fraud_votes)) + " to " + fmt(Math.round(sc.clean_strong.eforensics.fraud_votes)) + " \"fraudulent\" votes), while ours stayed at " + rng(oc, fmt) + ". Telling eforensics about the campaigns lowered its estimate by about " + Math.round(100 * (1 - sc.clean_strong.eforensics_c.fraud_votes / sc.clean_strong.eforensics.fraud_votes)) + "% in the strong-campaign election, but it still reported " + fmt(Math.round(sc.clean_strong.eforensics_c.fraud_votes)) + " \"fraudulent\" votes where there were none. Accounting for legitimate activity helps, but most of eforensics\' false alarms come from ordinary differences between precincts that its model does not allow for. Neither method can find small fraud in a single precinct, but only ours avoids accusing thousands of honest precincts.</div>";
        })() +
        "<p class='small'>How to read this: a useful detector needs both columns to look good at once: many planted precincts caught <i>and</i> few false alarms. Our checks were run without a second race (none is simulated), so the cross-race check could not help them. eforensics is our Python re-implementation (" + SM.settings.chains + " chains); its chains " + (SM.scenarios.every((s) => s.eforensics.converged) ? "agreed" : "did not always agree") + ". Script: <code>pipeline/pa_sim.py</code>.</p></div>";
    }

    sec.sims = h; h = "";
    /* ---- eforensics re-run */
    if (D.eforensics && D.eforensics.length) {
      const any = D.eforensics[0], by = {}; D.eforensics.forEach((e) => (by[e.spec] = e));
      h += '<div class="panel"><h2>eforensics re-run on the rebuilt data, with and without legitimate explanations</h2>' +
        "<p class='muted'>Our Python version of the eforensics model was fitted to the same " + fmt(any.n) + " precincts several times, changing only what is allowed to explain turnout and vote choice. This shows the <i>direction</i> in which its estimate moves when legitimate explanations are added.</p>" +
        '<div class="tw"><table><tr><th>Turnout and vote choice may depend on</th><th class="num">Precincts with P(fraud) &gt; 0.5</th><th class="num">"Fraudulent" votes</th><th class="num">95% interval</th><th>Chains agree?</th></tr>' +
        "<tr><td class='wrap-ok'><b>Published:</b> " + esc(M.table2.label) + '</td><td class="num">' + fmt(M.table2.fraud_precincts) + '</td><td class="num">' + fmt(Math.round(M.table2.fraud_votes)) + '</td><td class="num small">' + fmt(Math.round(M.table2.lo)) + "–" + fmt(Math.round(M.table2.hi)) + ' <span class="small">(99.5%)</span></td><td><span class="badge ok">no (multimodal)</span></td></tr>' +
        D.eforensics.map((e) => "<tr><td class='wrap-ok'>Our version: " + esc(e.label) + '</td><td class="num">' + fmt(e.flag_05) + " <span class='small'>(" + pc(e.flag_05, e.n, 0) + ')</span></td><td class="num">' + fmt(Math.round(e.fraud_votes)) + '</td><td class="num small">' + fmt(Math.round(e.fraud_votes_lo)) + "–" + fmt(Math.round(e.fraud_votes_hi)) + "</td><td>" + (e.converged ? "yes" : "<span class='badge ok'>no (R-hat " + e.rhat_pi_max.toFixed(2) + ")</span>") + "</td></tr>").join("") +
        "</table></div>" +
        '<div class="callout"><b>Do not quote our version\'s vote totals.</b> We did not run Mebane\'s own R package or repeat his exact statistics: this is our Python re-implementation of his model, fitted to the state\'s public files rather than his data. It does not reproduce the published analysis: with county effects only it puts ' + (by.county ? pc(by.county.flag_05, by.county.n, 0) : "about half") + " of precincts in a fraud class, where Mebane reports about a fifth, and its sampling chains do not agree. The published figures are the benchmark for this study. What our version does show is the direction of change" + (by.county && by.county_history ? ": the estimate falls from " + fmt(Math.round(by.county.fraud_votes)) + " to " + fmt(Math.round(by.county_history.fraud_votes)) + " \"fraudulent\" votes once each precinct's history and make-up may explain its turnout and vote choice" + (by.county_campaign ? ", and to " + fmt(Math.round(by.county_campaign.fraud_votes)) + " when only campaign events are added" : "") + ". Legitimate differences between precincts, above all their past voting, account for nearly everything this model labels as fraud." : ".") + "</div></div>";
    }

    /* ---- fingerprint */
    h += '<div class="panel"><h2>Election fingerprint</h2><p class="small">Each dot is a precinct: turnout (votes ÷ registered voters) against Trump\'s share of the vote. eforensics reads the broad shape of this cloud; our checks look for precincts that stand apart from their own county.</p><div id="pafp"></div>' +
      '<div class="legend"><span><i style="background:var(--s1)"></i>Not screened</span><span><i class="ring"></i>Screened, then ruled out</span><span><i style="background:var(--flag)"></i>Remains for review</span></div></div>';

    sec.eforensics = h; h = "";
    /* ---- data notes */
    const diffT = B.official.trump - B.president.trump, diffH = B.official.harris - B.president.harris;
    h += '<div class="panel"><h2>How the data were built</h2><ul class="muted tight">' +
      "<li><b>Not Mebane's file.</b> His precinct data came by email from the Election Truth Alliance and are not public. This study rebuilds the election from the Pennsylvania Department of State's public precinct files: " + fmt(B.source_precinct_rows) + " precinct records, against " + fmt(B.mebane_2025.precincts) + " in his file, and " + fmt(B.registered_total) + " registered voters, against his " + fmt(B.mebane_2025.electors) + ".</li>" +
      "<li><b>Vote totals.</b> The state's precinct file gives Trump " + fmt(B.president.trump) + " and Harris " + fmt(B.president.harris) + ", which is " + fmt(diffT) + " and " + fmt(diffH) + " votes below the certified statewide totals that Mebane's file matches. The precinct file is a January 2025 extract.</li>" +
      "<li><b>Split precincts.</b> " + fmt(B.merged_split_precincts) + " precincts are cut by a congressional, legislative or school-district line. The state lists each piece separately, but reports statewide votes under one piece and registered voters under each. Left alone" + (B.source_rows_more_votes_than_registered != null ? ", " + fmt(B.source_rows_more_votes_than_registered) + " pieces show more votes than registered voters" : ", one piece shows more votes than voters") + ". They are the same precincts, with the same figures, that Mebane lists as having more votes than electors and handles by setting electors equal to votes (his list has three further Philadelphia entries that are not in the state file). Here the pieces are merged back, leaving " + fmt(B.units) + " precincts, of which " + fmt(B.units_more_votes_than_registered) + " still report more votes than registered voters and are set aside.</li>" +
      "<li><b>Location and history.</b> " + fmt(F.location_from.district) + " precincts match a 2020 census voting district by the state's own district code, which supplies a map point, 2020 voting-age population by race and ethnicity, and the 2020 presidential vote. The other " + fmt((F.location_from.municipality || 0) + (F.location_from.county || 0)) + " (precincts redrawn since 2020) are placed at the centre of their municipality or county and have no 2020 history.</li>" +
      "<li><b>Our models.</b> Turnout and Harris's two-party share are modelled on the logit scale with county effects, then precinct history (2020 Trump share, 2020 turnout, shares of the voting-age population that are White, Black and Hispanic, party registration shares, precinct size), then campaign-event exposure. Fits are robust to outliers so that unusual precincts do not steer them.</li>" +
      "<li><b>Committees counted.</b> " + Object.values(ev.committees).map(esc).join("; ") + ".</li></ul></div>";

    sec.data += h; h = "";
    h += '<div class="callout"><b>Limits.</b> Campaign activity here means rented event venues only. Field offices, door-knocking, advertising and outside groups do not appear in these FEC records at a usable location (payroll is recorded at campaign headquarters, and much of the Republican ground operation was run by outside groups), so a small measured effect is not proof that campaigning did not matter. Venue ZIP codes are approximate locations. Precinct history is taken from 2020 voting districts, so redrawn precincts are not covered. The published eforensics figures and ours come from slightly different files.</div>';

    sec.campaigns += h; h = "";
    h += '<p class="small">Sources: Mebane, W. R. Jr. (2025), "eforensics Analysis of the 2024 President Election in Pennsylvania" (June 2 version); Pennsylvania Department of State, 2024 General Election precinct returns and voter registration; Federal Election Commission bulk data, 2023-2024 operating expenditures and committee master file; U.S. Census Bureau 2020 TIGER/Line voting districts; ALARM Project census-2020 files (Kenny and McCartan) with VEST election results. Full citations are at the foot of the page.</p>';
    sec.data += h;
    const SECS = [["summary", "Summary"], ["campaigns", "Campaigns & turnout"], ["house", "House & spending"], ["sims", "Simulated fraud"], ["eforensics", "eforensics re-run"], ["data", "Precincts & data"]]
      .filter(([k]) => sec[k]);
    const cur = SECS.some(([k]) => k === secKey) ? secKey : "summary";
    app.innerHTML = "<h1>Pennsylvania 2024: does campaign activity explain the anomalies?</h1>" + subnav(SECS, cur, "#/pa2024/", "Pennsylvania 2024 sections") +
      tags.apply(null, { summary: ["ours", "ef"], campaigns: ["data", "ours"], house: ["data", "ours"], sims: ["ours", "ef", "sim"], eforensics: ["ef"], data: ["data", "ours"] }[cur]) + sec[cur] + pager(SECS, cur, "#/pa2024/");
    if ($("#pamap")) drawPAMap(D);
    if ($("#pafp")) drawPAFingerprint(D);
    if ($("#hsc") && PA.house) drawHouseScatter(PA.house);
    if ($("#fifths")) drawFifths();
  }

  function drawHouseScatter(HS) {
    const el = $("#hsc"); if (!el) return;
    const P = HS.between.points, { w, h } = size(el, 300), pad = { l: 58, r: 16, t: 12, b: 40 };
    const xs = P.map((p) => p.log_ratio), ys = P.map((p) => p.effect);
    const x0 = Math.min(-1, ...xs) - 0.3, x1 = Math.max(...xs) + 0.3, ym = Math.max(2, ...ys.map(Math.abs)) + 1;
    const X = (v) => pad.l + ((v - x0) / (x1 - x0)) * (w - pad.l - pad.r), Y = (v) => pad.t + ((ym - v) / (2 * ym)) * (h - pad.t - pad.b);
    let g = "";
    [-ym, -ym / 2, 0, ym / 2, ym].forEach((v) => { g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"' + (v === 0 ? ' style="stroke:var(--ink3)"' : "") + '/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + (v > 0 ? "+" : "") + v.toFixed(0) + "</text>"; });
    [0.1, 1, 10, 100].forEach((r) => { const v = Math.log(r); if (v < x0 || v > x1) return; g += '<line class="grid" x1="' + X(v) + '" x2="' + X(v) + '" y1="' + pad.t + '" y2="' + (h - pad.b) + '"/><text x="' + X(v) + '" y="' + (h - pad.b + 16) + '" text-anchor="middle">' + (r < 1 ? "R spent 10×" : r === 1 ? "even" : "D spent " + r + "×") + "</text>"; });
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 4) + '" text-anchor="middle">spending, Democrat ÷ Republican (log scale)</text>';
    g += '<text transform="translate(14 ' + (pad.t + (h - pad.t - pad.b) / 2) + ') rotate(-90)" text-anchor="middle">House Democrat vs Harris (points)</text>';
    const dots = P.map((p) => '<circle cx="' + X(p.log_ratio).toFixed(1) + '" cy="' + Y(p.effect).toFixed(1) + '" r="6" fill="' + (p.incumbency > 0 ? cssv("--s1") : cssv("--flag")) + '" stroke="' + cssv("--surface") + '" stroke-width="1.5"/><text x="' + (X(p.log_ratio) + 9).toFixed(1) + '" y="' + (Y(p.effect) + 4).toFixed(1) + '" style="font-size:11px">' + p.district + "</text>").join("");
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="District spending ratio against how far the House Democrat ran from Harris">' + g + dots + "</svg>";
  }

  function drawPAMap(D) {
    const el = $("#pamap"); if (!el) return;
    const ix = {}; D.points.fields.forEach((f, i) => (ix[f] = i));
    const P = D.points.rows, E = D.events;
    const lats = P.map((r) => r[ix.lat]), lons = P.map((r) => r[ix.lon]);
    const la0 = Math.min(...lats), la1 = Math.max(...lats), lo0 = Math.min(...lons), lo1 = Math.max(...lons);
    const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
    const w = Math.max(280, el.clientWidth || 600), pad = 8;
    const sc = (w - 2 * pad) / ((lo1 - lo0) * k), ht = Math.round((la1 - la0) * sc + 2 * pad);
    const X = (lon) => pad + (lon - lo0) * k * sc, Y = (lat) => pad + (la1 - lat) * sc;
    let g = "";
    P.forEach((r) => { if (r[ix.status] !== 2) g += '<circle cx="' + X(r[ix.lon]).toFixed(1) + '" cy="' + Y(r[ix.lat]).toFixed(1) + '" r="1.3" fill="' + cssv("--ink3") + '" fill-opacity="0.35"/>'; });
    let ev = "";
    E.forEach((e, i) => { const x = X(e.lon), y = Y(e.lat);
      ev += e.side === "dem"
        ? '<rect x="' + (x - 4.5) + '" y="' + (y - 4.5) + '" width="9" height="9" rx="1.5" fill="' + cssv("--s1") + '" stroke="' + cssv("--surface") + '" stroke-width="1.2" data-e="' + i + '"/>'
        : '<path d="M' + x + " " + (y - 6) + "L" + (x + 5.5) + " " + (y + 4.5) + "L" + (x - 5.5) + " " + (y + 4.5) + 'Z" fill="' + cssv("--ink") + '" stroke="' + cssv("--surface") + '" stroke-width="1.2" data-e="' + i + '"/>'; });
    let fl = "";
    P.forEach((r, i) => { if (r[ix.status] === 2) fl += '<circle cx="' + X(r[ix.lon]).toFixed(1) + '" cy="' + Y(r[ix.lat]).toFixed(1) + '" r="5.5" fill="' + cssv("--flag") + '" stroke="' + cssv("--surface") + '" stroke-width="1.5" data-p="' + i + '"/>'; });
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + ht + '" width="100%" role="img" aria-label="Map of Pennsylvania precincts and campaign event venues">' + g + ev + fl + "</svg>";
    const svg = $("svg", el);
    svg.onmousemove = (e) => {
      const t = e.target;
      if (t.dataset && t.dataset.e != null) { const v = E[+t.dataset.e];
        return showTip("<b>" + esc(v.venue) + "</b><br>" + esc(v.city) + " " + esc(v.zip) + "<br>" + (v.side === "dem" ? "Democratic side" : "Republican side") + " · " + fmt(v.payments) + " payment(s), $" + fmt(Math.round(v.amount)) + "<br>" + esc(v.committees) + "<br>first paid " + esc(v.first_payment), e); }
      if (t.dataset && t.dataset.p != null) { const r = P[+t.dataset.p];
        return showTip("<b>" + esc(r[ix.precinct]) + "</b><br>" + esc(r[ix.county]) + " County<br>turnout " + pct(r[ix.turnout]) + " · Trump " + pct(r[ix.leader_share]) + "<br><b>Remains for review</b>", e); }
      hideTip();
    };
    svg.onmouseleave = hideTip;
  }

  function drawPAFingerprint(D) {
    const el = $("#pafp"); if (!el) return;
    const ix = {}; D.points.fields.forEach((f, i) => (ix[f] = i));
    const { w, h } = size(el, 360), pad = { l: 58, r: 24, t: 10, b: 36 };
    const X = (v) => pad.l + v * (w - pad.l - pad.r), Y = (v) => h - pad.b - v * (h - pad.t - pad.b);
    let g = "";
    for (let i = 0; i <= 4; i++) { const v = i / 4; g += '<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + pct(v, 0) + '</text><text x="' + X(v) + '" y="' + (h - 16) + '" text-anchor="middle">' + pct(v, 0) + "</text>"; }
    g += '<text x="' + (pad.l + (w - pad.l - pad.r) / 2) + '" y="' + (h - 2) + '" text-anchor="middle">turnout (votes ÷ registered voters)</text>';
    const rows = D.points.rows.map((r, i) => [r, i]).sort((a, b) => a[0][ix.status] - b[0][ix.status]);
    const dots = rows.map(([r, i]) => { const s = r[ix.status];
      return '<circle cx="' + X(r[ix.turnout]).toFixed(1) + '" cy="' + Y(r[ix.leader_share]).toFixed(1) + '" r="' + (s === 2 ? 6 : s === 1 ? 4.5 : 2.4) + '" fill="' + (s === 2 ? cssv("--flag") : s === 1 ? "none" : cssv("--s1")) + '" fill-opacity="' + (s ? 1 : 0.4) + '" stroke="' + (s === 2 ? cssv("--surface") : s === 1 ? cssv("--ink2") : "none") + '" stroke-width="' + (s ? 1.6 : 0) + '" data-i="' + i + '"/>'; }).join("");
    el.innerHTML = '<svg viewBox="0 0 ' + w + " " + h + '" width="100%" role="img" aria-label="Turnout against Trump share by precinct">' + g + dots + '<text transform="translate(12 ' + (pad.t + (h - pad.t - pad.b) / 2) + ') rotate(-90)" text-anchor="middle">Trump share of votes</text></svg>';
    const svg = $("svg", el);
    svg.onmousemove = (e) => { const c = e.target.closest("circle"); if (!c) return hideTip(); const r = D.points.rows[+c.dataset.i], s = r[ix.status];
      showTip("<b>" + esc(r[ix.precinct]) + "</b><br>" + esc(r[ix.county]) + " County<br>turnout " + pct(r[ix.turnout]) + " · Trump " + pct(r[ix.leader_share]) + "<br>Our checks: " + (s === 2 ? "<b>remains for review</b>" : s === 1 ? "screened, then ruled out" : "not unusual"), e); };
    svg.onmouseleave = hideTip;
  }

  /* ---------------------------------------------------------------- go */
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (/^#\/(explore|eforensics|pa2024)/.test(location.hash || "")) route(true); }, 200); });
  init();
})();
