# Morning Ops

A daily dashboard for the October 1–30, 2026 service-usage snapshot. The overview shows request volume, the share of requests that failed, and recorded spend. The breakdown is sorted by failed requests so the lead can see where the most requests are affected. Select a service in the filter, the breakdown, or the alert to see its daily trend.

## Run locally

With Node.js 22 or later, run `npm start` from this directory and open [localhost:3000](http://127.0.0.1:3000). There are no dependencies to install. Set `PORT` to use a different port.

Run `npm test` for the dataset and HTTP tests.

## API

`GET /api/usage` returns the available range and services, filtered totals and daily values, a service breakdown, the largest qualifying increase, and dataset-wide quality notes. Optional parameters are `service`, `from`, `to`, and `q` (a case-insensitive substring of a service name or region). Dates are inclusive and use YYYY-MM-DD.

Example request for Search in the last week of the snapshot.

```text
/api/usage?service=search&from=2026-10-24&to=2026-10-30
```

## What the data says

Search rose from **0.84%** in Oct 17–23 to **2.70%** in Oct 24–30, an increase of **1.85 percentage points**. Rates divide summed errors by summed requests. The alert fires at a rise of at least 0.50 percentage points and chooses the largest increase among services in view. Both seven-day periods need complete daily coverage for the service and regions in view.

## Data handling

| What showed up | What the dashboard does |
| --- | --- |
| Identical payments row on Oct 12 | Counts it once. |
| `Payments-API` on Oct 19 clashes with a different `payments-api` row for the same date and region | Standardizes names, keeps the single canonical-spelling row, and flags the excluded row. If that rule cannot resolve a collision, all conflicting rows are excluded. |
| No web-gateway record on Oct 19 | Leaves the day missing, uses observed rows for totals, and omits the service’s incomplete weekly comparison. |
| Two missing p95 measurements | Preserves the nulls. Latency is outside the dashboard metrics. |
| Search has a −$130.28 cost on Oct 9 | Excludes the amount from recorded cost and keeps the usage. The supplied file provides no credit or adjustment field. |

The source file is kept as supplied. Cleanup happens at server startup. The app serves the page and JSON API from one Node process.

## What I would change

I would add feed reconciliation using an upstream service and region inventory. That would establish which rows to expect each day and give the data owner a way to correct conflicting records without relying on spelling as a tie-breaker.
