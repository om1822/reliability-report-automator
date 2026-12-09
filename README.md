# Reliability Reporter — JIRA-Connected Auto-Reporting for Vehicle Test & Field Issues

**Live demo:** https://reliability-report-automator.vercel.app/ <!-- https://reliability-report-automator.vercel.app -->
**Repo:** https://github.com/om1822/reliability-report-automator

A working prototype of the reporting tool a reliability / test data team actually
needs: connect to a JIRA backend, keep the data workflows and aggregations behind
it healthy, and turn raw issue data into a weekly reliability report and live
dashboards — automatically.

Built for a Data Analyst role focused on modeling the reliability of vehicles and
technologies in the real world: wrangling test and field data with Python-style
analysis logic, building data pipelines and aggregations over live connections,
and shipping dashboards and auto-generated reports that drive cross-functional
decisions.

## What it does

1. **JIRA data layer (simulated, API-faithful).** Issues are generated with a
   seeded RNG into objects that mirror the JIRA REST API v3 issue schema —
   `key` (REL-1042), `summary`, `issuetype`, `status`, `priority`, `components`,
   `labels`, `created`, `updated`, `resolutiondate`, plus custom fields for
   vehicle model, mileage, and failure mode. ~650 issues across 7 components
   (Battery Pack, Drive Unit, Thermal System, Suspension, Brakes, Infotainment,
   Charging Port), 4 vehicle models (Model 3/Y/S/X), and the last 12 weeks.
   The connection panel shows the simulated endpoint
   (`GET /rest/api/3/search?jql=project=REL`) and record counts, and labels the
   feed as simulated — swapping in a real instance is a base-URL + token change.
2. **Auto-report generator (the core).** One click produces a formatted
   **Weekly Reliability Report**, rendered in the page and downloadable as
   Markdown: executive summary (totals, week-over-week change, top risk),
   Pareto of failure modes with cumulative share, top 5 components by volume,
   aging open critical issues (> 14 days), recommended actions, and trend
   commentary written automatically from the numbers — e.g. *"Thermal System
   issues rose 200% WoW, driven by coolant pump failure in Model Y."*
3. **Analytics dashboard.** KPI cards (open issues, open criticals, mean days
   to resolve, WoW delta), a 12-week stacked trend by component, a Pareto bar
   chart, a status donut, and a resolution-time histogram — all hand-rolled SVG,
   no chart library. Filters for vehicle model, component, and severity
   recompute every number, chart, alert, and the report.
4. **Alert rules.** A user-settable WoW growth threshold flags failure modes
   that are accelerating (with a minimum-volume guard), each alert naming the
   component, growth, counts, and most-affected model.

## Architecture

```
JIRA REST API-shaped data layer  →  aggregation layer  →  report generator + dashboards
(mock /rest/api/3/search feed)     (filters as JQL,         (exec summary, Pareto,
                                    group-bys, WoW math,     aging, auto-commentary,
                                    Pareto, MTTR, aging)     alerts, Markdown export)
```

Everything runs client-side in vanilla HTML/CSS/JS — no build step, no API
keys, no external dependencies.

## Connecting it to a real JIRA instance

1. Create an API token for the JIRA account (Atlassian account settings →
   Security → API tokens) — never commit it; inject it as an environment
   variable / server-side secret.
2. Point the data layer at
   `GET https://<your-instance>.atlassian.net/rest/api/3/search` with
   `jql=project = REL AND created >= -12w ORDER BY created ASC`, paginating
   with `startAt` / `maxResults` (or the v3 `nextPageToken` cursor).
3. Map the custom fields: in this demo `customfield_10042` = vehicle model,
   `customfield_10043` = mileage, `customfield_10044` = failure mode — on a
   real instance, look the IDs up via `GET /rest/api/3/field` and substitute.
4. Because browsers can't hold JIRA credentials safely, put a thin proxy or a
   scheduled ETL job (e.g. Python + `requests`, landing Parquet/CSV or a
   warehouse table) between JIRA and this UI in production — the aggregation
   and report layers consume the same issue shape either way.

## Skills demonstrated (mapped to the role)

- **API integration** — consuming a JIRA REST API v3-shaped feed, including
  its issue schema, custom fields, and pagination model.
- **ETL / data workflows** — a data layer feeding reusable aggregations
  (group-bys, week-over-week deltas, Pareto/cumulative share, mean time to
  resolve, aging analysis) that stay correct under any filter combination.
- **JQL-style querying** — UI filters compile to a visible JQL string
  (`project = REL AND component = "Thermal System" AND "Vehicle Model" = "Model Y" ...`),
  the same mental model as writing JQL or SQL `WHERE` clauses.
- **Automated reporting** — one-click generation of a formatted weekly report
  with auto-written commentary and a Markdown export, replacing manual
  copy-paste reporting.
- **Dashboarding & visualization** — KPI design and hand-built SVG charts
  (stacked trend, Pareto, donut, histogram) chosen for the questions reliability
  teams ask.
- **Big-data wrangling mindset** — the generator is seeded and deterministic,
  so the pipeline is testable end-to-end; the same aggregation code paths run
  unchanged on the filtered subsets.

## Run locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

No build step and no dependencies — `index.html`, `styles.css`, `app.js`.

## Honest scope note

The data is simulated (seeded, deterministic) and no live JIRA instance or
fleet data is connected. The value demonstrated is the pipeline shape —
API-shaped ingestion → aggregation → automated reporting — which is the part
that transfers directly to a real JIRA backend.
