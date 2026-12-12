const DAY = 86_400_000;

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function shift(date, days) {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

function datesBetween(from, to) {
  return Array.from({ length: (Date.parse(to) - Date.parse(from)) / DAY + 1 },
    (_, index) => shift(from, index));
}

const count = (value) => Number.isSafeInteger(value) && value >= 0;

export function prepareUsage(source) {
  const exact = new Set();
  const candidates = new Map();
  const rows = [];
  const quality = { duplicates: 0, normalizedNames: 0, missingLatency: 0, negativeCost: 0, invalidRows: 0, conflicts: [] };

  for (const entry of source) {
    const { date, service, region, requests, errors, p95_ms, cost_usd } = entry ?? {};
    if (!isDate(date) || typeof service !== 'string' || !service.trim()
      || typeof region !== 'string' || !region.trim() || !count(requests) || !count(errors) || errors > requests) {
      quality.invalidRows++;
      continue;
    }
    const name = service.trim().toLowerCase();
    const row = {
      date, service: name, region: region.trim(), requests, errors,
      p95_ms: count(p95_ms) ? p95_ms : null,
      cost_cents: Number.isFinite(cost_usd) && cost_usd >= 0 ? Math.round(cost_usd * 100) : null,
    };
    const signature = JSON.stringify([date, service, region, requests, errors, p95_ms, cost_usd]);
    if (exact.has(signature)) {
      quality.duplicates++;
      continue;
    }
    exact.add(signature);
    if (name !== service) quality.normalizedNames++;
    const key = JSON.stringify([date, name, row.region]);
    if (!candidates.has(key)) candidates.set(key, []);
    candidates.get(key).push({ row, canonical: service === name, negativeCost: cost_usd < 0 });
  }

  for (const group of candidates.values()) {
    const canonical = group.filter((item) => item.canonical);
    const kept = group.length === 1 ? group[0] : canonical.length === 1 ? canonical[0] : null;
    if (group.length > 1) {
      const { date, service, region } = group[0].row;
      quality.conflicts.push({ date, service, region, excluded: group.length - Number(Boolean(kept)) });
    }
    if (!kept) continue;
    if (kept.row.p95_ms === null) quality.missingLatency++;
    if (kept.negativeCost) quality.negativeCost++;
    rows.push(kept.row);
  }

  if (!rows.length) throw new Error('The dataset contains no valid usage rows.');
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  const from = rows[0].date;
  const to = rows.at(-1).date;
  const services = [...new Set(rows.map((row) => row.service))].sort();
  const coverage = new Map(services.map((service) => [service, new Set()]));
  for (const row of rows) coverage.get(row.service).add(row.date);
  const missingServiceDays = [];
  for (const date of datesBetween(from, to)) {
    for (const service of services) {
      if (!coverage.get(service).has(date)) missingServiceDays.push({ date, service });
    }
  }
  return { rows, from, to, services, quality: { ...quality, missingServiceDays } };
}

function summarize(rows) {
  let requests = 0;
  let errors = 0;
  let cost = 0;
  let costRows = 0;
  for (const row of rows) {
    requests += row.requests;
    errors += row.errors;
    if (row.cost_cents !== null) {
      cost += row.cost_cents;
      costRows++;
    }
  }
  return {
    requests,
    errors,
    errorRate: requests ? 100 * errors / requests : null,
    cost: costRows ? cost / 100 : null,
    unavailableCostRows: rows.length - costRows,
    rowCount: rows.length,
  };
}

function comparableRate(rows, from, to, regions) {
  const window = rows.filter((row) => row.date >= from && row.date <= to);
  const coverage = new Set(window.map((row) => JSON.stringify([row.date, row.region])));
  if (!datesBetween(from, to).every((date) => regions.every((region) => coverage.has(JSON.stringify([date, region]))))) {
    return null;
  }
  return summarize(window).errorRate;
}

export function report(dataset, { from = dataset.from, to = dataset.to, service = '', q = '' } = {}) {
  const dates = datesBetween(from, to);
  const query = q.trim().toLowerCase();
  const rows = dataset.rows.filter((row) => row.date >= from && row.date <= to
    && (!service || row.service === service)
    && (!query || row.service.includes(query) || row.region.toLowerCase().includes(query)));
  const byDate = new Map(dates.map((date) => [date, []]));
  const byService = new Map();
  for (const row of rows) {
    byDate.get(row.date).push(row);
    if (!byService.has(row.service)) byService.set(row.service, []);
    byService.get(row.service).push(row);
  }

  const services = Array.from(byService, ([name, serviceRows]) => {
    const regions = [...new Set(serviceRows.map((row) => row.region))].sort();
    const previous = dates.length >= 14
      ? comparableRate(serviceRows, shift(to, -13), shift(to, -7), regions) : null;
    const current = dates.length >= 14
      ? comparableRate(serviceRows, shift(to, -6), to, regions) : null;
    return {
      name,
      regions,
      ...summarize(serviceRows),
      daysReported: new Set(serviceRows.map((row) => row.date)).size,
      missingLatency: serviceRows.filter((row) => row.p95_ms === null).length,
      previous,
      current,
      change: previous !== null && current !== null ? current - previous : null,
    };
  }).sort((a, b) => b.errors - a.errors || a.name.localeCompare(b.name));

  const alert = services.filter((item) => item.change !== null && item.change + 1e-9 >= 0.5)
    .sort((a, b) => b.change - a.change || b.errors - a.errors)[0] ?? null;

  return {
    range: { from, to, days: dates.length },
    available: { from: dataset.from, to: dataset.to, services: dataset.services },
    totals: summarize(rows),
    daily: Array.from(byDate, ([date, day]) => ({ date, ...summarize(day) })),
    services,
    alert,
    quality: dataset.quality,
  };
}
