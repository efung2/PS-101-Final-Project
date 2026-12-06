# Can We Flag Election Anomalies Without Crying Fraud?

**Live site: https://efung2.github.io/PS-101-Final-Project/**

A precinct-level study of unusual election results, built as the final project for
**Political Science 101: Midterm Elections** at the California Institute of Technology.

The site screens U.S. election returns for precincts that are unusual compared with similar
precincts. It then asks how many of those have ordinary explanations, and compares the result with
Walter R. Mebane Jr.'s *eforensics* fraud model. The main case is Pennsylvania's 2024 presidential
election. For that race Mebane's published eforensics analysis estimated more than 200,000
"fraudulent" votes, while also suggesting that much of it may be ordinary voter behaviour.

> Every flag on the site is a prompt to check official records, not a finding of fraud. Neither
> method used here can show that anything improper happened.

## Research question and hypotheses

**How does legitimate campaign activity affect predictions of voter fraud?**

- **H1. Campaign activity explains some "fraud."** If proxies for campaigning are in the model, some
  "fraudulent votes" turn out to be legitimate, so predicted fraud is lower than in eforensics.
  In symbols: *D = F + C + ε* (deviation = fraud + campaigning + noise).
- **H2. Fraud stays hard to prove from vote counts.** Even a better model can only point to places
  worth checking. Small fraud in a single precinct will remain hard to identify.

## Main findings (Pennsylvania 2024)

| | eforensics | Our checks |
|---|---|---|
| Votes called into question | **210,392–225,440** "fraudulent" votes (Mebane 2025, as published) | **153** leader votes above expectation, in 7 precincts |
| Clean simulated election, no fraud at all | 4,391 precincts flagged | 1 precinct flagged |
| 180 planted frauds of known type and size | 112 caught, 4,493 false alarms | 20 caught, 3 false alarms |

- **H1 is partly supported.** Far fewer votes are called into question, but each precinct's own history did the
  explaining: its 2020 result and turnout, population make-up and party registration. Campaign events
  added almost nothing.
- **Campaign events did not line up with higher turnout.**
  - From 2020 to 2024, statewide turnout rose 0.59 points of registered voters. It rose *less* where
    campaigns held more events.
  - When precincts are compared only with others in the same county, the link is close to zero
    (rank correlation about −0.05).
  - The strong raw correlations in 2024 mostly reflect urban geography.
- **Our presentation's campaign data points the same way.** In five TV markets, each side's ad share
  tracked its own vote share (r = +0.75 Harris, +0.70 Trump), consistent with ads aimed at existing
  supporters. Seven of the nine counties eforensics singles out have smaller-than-average precincts,
  which swing more by chance.
- **H2 is supported.** Neither method reliably caught small planted fraud. eforensics catches more
  of it, but buries the catches among thousands of false alarms.

## Using the site

| Tab | What it holds |
|---|---|
| **Start here** | How to use the site, and which pages rest on raw data, our checks, eforensics or simulated fraud. |
| **Final results** | Every finding on one page: the verdict on each hypothesis, the model and simulation results, and the advertising, FEC, FairVote and precinct-size findings from our presentation. |
| **Results by race** | Every race we processed: PA 2024 President, PA 2024 House, House 2018, Senate 2018, Senate 2020 and Senate 2020 on Census voting districts. Each race has three views. *Summary* has the screening funnel and review queue. *Explore precincts* plots every precinct against its peers. *Reliability* tests the checks on simulated elections. |
| **Pennsylvania 2024** | The main study, in six sections: Summary · Campaigns & turnout (including the 2020 → 2024 graphs) · House & spending · Simulated fraud · eforensics re-run · Precincts & data. |
| **eforensics 2020** | eforensics and our checks on the same 73,678 Census voting districts (2020 U.S. Senate, 30 states), plus a simulation with known truth. |
| **Method & sources** | Each step of our checks, and full data citations. |
| **Slides** | Our class presentation (23 slides) on the data sources we examined and our method, viewable on the page and downloadable as PowerPoint or PDF. |

Each section is labelled with the kind of evidence it uses:

- **Data only**: numbers and graphs straight from official files.
- **Our checks**: the model designed for this project (below).
- **eforensics**: Mebane's model. This means either his published Pennsylvania figures or our Python
  re-implementation of it.
- **Simulated fraud**: elections we generated with known truth.

## Method

Our checks compare each precinct with comparable precincts and list it for review only if it
survives every step:

| Step | Method | Effect |
|---|---|---|
| Peer z-score | Precinct vs. comparable precincts in the same race, county and local election authority | Screens |
| Hierarchical Bayesian model | Beta-binomial with partial pooling (county → district → dataset); posterior predictive p-values calibrated by simulation | Screens; works in small counties |
| Multiple testing | Benjamini–Hochberg q-values | Rules out |
| Empirical null | Efron's central-matching empirical null, tail-area false discovery rate | Rules out |
| Clusters | More similar precincts nearby than chance allows | Rules out |
| Cross-race | The same precinct in another race on the same ballot | Rules out shared patterns; flags unusual gaps |
| History and campaigns (Pennsylvania study) | Robust within-county models with 2020 results, demographics, registration, then campaign exposure or spending | Rules out when \|z\| falls below 3 |

Signals checked include vote share, under-votes, voting mode, turnout (where registration is
available) and the gap between two races on the same ballot.

**Campaign exposure** is built from FEC operating-expenditure records of venue rentals by the two
presidential campaigns and national party committees, located by ZIP code. Each venue is weighted by
*e*^(−distance / 15 km). House races use each nominee's total FEC disbursements.

**eforensics** results computed on this site come from our own Python (NumPyro) re-implementation of
the model in Ferrari, McAlister and Mebane (2018). **The authors' R package was not run**, so these
are not the same statistics as Mebane's. Figures quoted from his Pennsylvania paper are labelled
"as published". An unrun R cross-check script is kept in `R/ef_crosscheck.R`.

## Repository layout

```
docs/                 the website (served by GitHub Pages; no build step)
docs/data/            all data the site reads, as JSON and CSV
docs/data/pa-campaigns/   2020 → 2024 campaign graphs, their data, and the original 2020 PA files
docs/slides/           the class presentation (.pptx, .pdf) and the images used by the slide viewer
pipeline/             Python that builds everything in docs/data/
R/                    optional eforensics cross-check with the authors' R package (not run)
tests/                tests for the pipeline (python3 tests/test_pipeline.py)
raw/                  downloaded source files (not committed, except where copied into docs/data)
```

## Rebuilding the results

Requires Python 3.10+ and `pip install -r requirements.txt`. The eforensics steps also need
`pip install -r requirements-eforensics.txt`. Source files go in `raw/` (see Data sources). The
order is:

1. **MEDSL races:** `pipeline/run_pipeline.py --input <returns.csv> [--companion <other race.csv>] --dataset-id ...`
2. **eforensics 2020:** `pipeline/alarm_convert.py`, then `run_pipeline.py` on the converted Senate
   file, then `pipeline/run_eforensics.py --parts census real sim`.
3. **Pennsylvania 2024:** in order,
   - `pipeline/pa_convert.py`
   - `pipeline/pa_features.py`
   - `run_pipeline.py` for the President and House files
   - `pipeline/pa_eforensics.py`
   - `pipeline/pa_study.py`
   - `pipeline/pa_house.py`
   - `pipeline/pa_sim.py`
4. **2020 → 2024 campaign graphs:** in order,
   - `pipeline/pa_match_2020.py`
   - `pipeline/pa_campaign_plots.py`
   - `pipeline/pa_campaign_change_plots.py`
   - `pipeline/pa_campaign_story.py`

Each script's header documents its inputs and outputs. Long runs (eforensics, simulations) cache
their results under `raw/`.

## Data sources

**Election returns and registration**

- MIT Election Data and Science Lab (MEDSL). *U.S. House Precinct-Level Returns 2018*; *U.S. Senate
  Precinct-Level Returns 2018*; *U.S. Senate Precinct-Level Returns 2020*. Harvard Dataverse.
  https://electionlab.mit.edu/data
- Pennsylvania Department of State, Bureau of Commissions, Elections and Legislation.
  - *2024 General Election: Election Returns Precinct Data* (extracted January 2025) and *Voter
    Registration Precinct Data* (extracted December 23, 2024).
  - *2020 General Election: Election Returns Precinct Data* (extracted October 6, 2021) and *Voter
    Registration Precinct Data* (extracted May 7, 2021).
  - https://www.pa.gov/agencies/dos/resources/voting-and-elections-resources/voting-and-election-statistics/election-data.html
  - The 2020 files are republished unchanged in `docs/data/pa-campaigns/source-2020/`.

**Census geography and population**

- Kenny, Christopher T., and Cory McCartan. *census-2020*: 2020 Census data by voting district, with
  election results. ALARM Project. https://github.com/alarm-redist/census-2020 (CC BY-SA 4.0)
- Voting and Election Science Team (VEST). *2020 Precinct-Level Election Results*. Harvard Dataverse.
  (Source of the election results in the ALARM files.)
- U.S. Census Bureau. *2020 Census Redistricting Data (P.L. 94-171)*; *2020 TIGER/Line Shapefiles:
  Voting Districts, Pennsylvania* (`tl_2020_42_vtd20`).

**Campaign activity and spending**

- Federal Election Commission. Bulk data, 2023–2024 cycle: Operating Expenditures (`oppexp24`),
  Committee Master (`cm24`) and All Candidates summary (`weball24`).
  https://www.fec.gov/data/browse-data/?tab=bulk-data
- ZIP-code coordinates from the open-source [`zipcodes`](https://pypi.org/project/zipcodes/) Python package.

**Campaign data from our presentation** (advertising, events and precinct-size findings; not part of the model)

- AdImpact. 2024. "In Review: '24 Pennsylvania Saw a Record-Breaking $1.2B in Election Ads" and "The
  Keystone State Set to See $316M in Future Reservations." https://adimpact.com
- Wesleyan Media Project. 2024. "More Than $4.5 Billion in Ad Spending This Cycle" and the October 31,
  2024 interactive advertising map. https://mediaproject.wesleyan.edu/releases-103124/
- FairVote. 2024. "Presidential Campaign Events in 2024."
  https://fairvote.org/presidential-campaign-events-in-2024/
- Pennsylvania Department of State. 2024. *Voter Registration Statistics, November 2024 Election.*
- Votebeat. September 3, 2026. Report on Mebane's July 2026 revision of his Pennsylvania analysis.
- Whyard and Darr. 2025. "Breaking New Ground: Field Office Strategies in the 2024 Presidential
  Election." *Presidential Studies Quarterly*. https://doi.org/10.1111/psq.70004 (examined; data
  requested but not received)

**eforensics and related work**

- Mebane, Walter R., Jr. 2025. "eforensics Analysis of the 2024 President Election in Pennsylvania."
  Version of June 2, 2025. University of Michigan. (Precinct data in that paper: Lilli McGregor and
  the Election Truth Alliance.)
- Ferrari, Diogo, Kevin McAlister, and Walter R. Mebane Jr. 2018. "Developments in Positive Empirical
  Models of Election Frauds: Dimensions and Decisions." Summer Meeting of the Society for Political
  Methodology.
- Klimek, Peter, Yuri Yegorov, Rudolf Hanel, and Stefan Thurner. 2012. "Statistical Detection of
  Systematic Election Irregularities." *PNAS* 109(41): 16469–16473.
- Johnson, Ethan. 2021. "Constraining Localized Vote Tampering in the 2020 US Presidential Election."
  arXiv:2110.03661.

**Statistical methods**

- Benjamini, Yoav, and Yosef Hochberg. 1995. "Controlling the False Discovery Rate: A Practical and
  Powerful Approach to Multiple Testing." *Journal of the Royal Statistical Society B* 57(1): 289–300.
- Efron, Bradley. 2004. "Large-Scale Simultaneous Hypothesis Testing: The Choice of a Null
  Hypothesis." *Journal of the American Statistical Association* 99(465): 96–104.

## Limitations

- **Single-precinct shifts are hard to detect.** Each race's *Reliability* view shows detection
  rates. A short review list is not proof that nothing happened.
- **The simulations rest on our own assumptions.** Clean elections, campaign effects and planted
  fraud follow assumptions we chose. Calibration simulations test that each step is calibrated, not
  that real precincts behave like the model.
- **Campaign activity covers rented event venues only.** Field offices, canvassing, advertising and
  outside groups cannot be located from FEC records. House spending is known per district, not per
  precinct.
- **Gaps in Pennsylvania precinct history.** History comes from 2020 voting districts, and precincts
  redrawn since 2020 have none. In the 2020 → 2024 comparison, about 1% of registered voters are in
  precincts that could not be linked across years.
- **The turnout check needs registration counts.** It runs only where those are available
  (Pennsylvania 2024). The eforensics 2020 comparison uses voting-age population, which includes
  non-citizens.
- **Our eforensics is a re-implementation.** It is not the authors' software, and its results are
  not Mebane's statistics.

## Credits

**Ethan Fung** and **Leo Wylonis**

Final project for **Political Science 101: Midterm Elections**, California Institute of Technology.<br>
Instructor: **R. Michael Alvarez**, Flintridge Foundation Professor of Political and Computational
Social Science.

Election data courtesy of the MIT Election Data and Science Lab, the ALARM Project, the Voting and
Election Science Team, the Pennsylvania Department of State, the U.S. Census Bureau and the Federal
Election Commission. eforensics is the work of Walter R. Mebane Jr. and colleagues; all errors in our
re-implementation are our own. Derived files built from the ALARM Project's census-2020 data are
shared under the same CC BY-SA 4.0 licence.
