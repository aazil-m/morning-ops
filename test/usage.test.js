import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createApp } from '../server.js';
import { prepareUsage, report } from '../usage.js';

const source = JSON.parse(await readFile(new URL('../data/service-usage.json', import.meta.url), 'utf8'));

test('cleans the supplied snapshot and keeps partial metrics usable', () => {
  const dataset = prepareUsage(source);
  assert.equal(dataset.rows.length, 239);
  assert.equal(dataset.services.length, 8);
  assert.deepEqual(dataset.quality, {
    duplicates: 1,
    normalizedNames: 1,
    missingLatency: 2,
    negativeCost: 1,
    invalidRows: 0,
    conflicts: [{ date: '2026-10-19', service: 'payments-api', region: 'ap-south-1', excluded: 1 }],
    missingServiceDays: [{ date: '2026-10-19', service: 'web-gateway' }],
  });

  const search = report(dataset, { service: 'search', from: '2026-10-09', to: '2026-10-09' });
  assert.equal(search.totals.requests, 273809);
  assert.equal(search.totals.cost, null);
  assert.equal(search.totals.unavailableCostRows, 1);

  const payments = report(dataset, { service: 'payments-api', from: '2026-10-19', to: '2026-10-19' });
  assert.equal(payments.totals.requests, 95398);
});

test('weights errors by traffic and flags only a comparable seven-day increase', () => {
  const dataset = prepareUsage(source);
  const result = report(dataset);
  assert.equal(result.totals.errorRate, 100 * result.totals.errors / result.totals.requests);
  assert.equal(result.alert.name, 'search');
  assert.equal(result.alert.previous.toFixed(2), '0.84');
  assert.equal(result.alert.current.toFixed(2), '2.70');
  assert.equal(result.alert.change.toFixed(2), '1.85');

  const gateway = report(dataset, { service: 'web-gateway' });
  assert.equal(gateway.daily.find(({ date }) => date === '2026-10-19').errorRate, null);
  assert.equal(gateway.services[0].change, null);
  assert.equal(gateway.alert, null);
  assert.equal(report(dataset, { from: '2026-10-24' }).alert, null);
});

test('serves the page and validates combined API filters', async (t) => {
  const server = await createApp();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  const page = await fetch(base);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Service overview/);

  const response = await fetch(base + '/api/usage?service=reports&from=2026-10-27&to=2026-10-30&q=EU-WEST');
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.services.map(({ name }) => name), ['reports']);
  assert.equal(data.daily.length, 4);
  assert.equal(data.totals.rowCount, 4);

  const empty = await fetch(base + '/api/usage?service=reports&q=ap-south');
  assert.equal((await empty.json()).totals.errorRate, null);
  for (const query of ['from=2026-10-32', 'from=2026-10-27&to=2026-10-24', 'service=unknown']) {
    const bad = await fetch(base + '/api/usage?' + query);
    assert.equal(bad.status, 400);
    assert.equal(typeof (await bad.json()).error, 'string');
  }
});
