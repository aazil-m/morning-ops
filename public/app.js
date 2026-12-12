const $ = (id) => document.getElementById(id);
const form = $('filters');
const serviceInput = $('service');
const fromInput = $('from');
const toInput = $('to');
const searchInput = $('query');
const reset = $('reset');
const canvas = $('plot');
const ctx = canvas.getContext('2d');
const tooltip = $('tooltip');
const chart = $('chart');
const metricButtons = document.querySelectorAll('[data-metric]');
const numbers = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const dateRange = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const integer = (number) => numbers.format(number);
const percent = (number) => number === null ? '—' : number.toFixed(2) + '%';
const dollars = (number) => number === null ? '—' : usd.format(number);
const signed = (number) => {
  if (number === null) return '—';
  if (Math.abs(number) < 0.005) return '0.00 pp';
  return (number > 0 ? '+' : '−') + Math.abs(number).toFixed(2) + ' pp';
};
const plural = (number, word) => `${integer(number)} ${word}${number === 1 ? '' : 's'}`;
const put = (id, value) => { $(id).textContent = value; };

let available;
let report;
let request;
let searchTimer;
let metric = 'errorRate';
let activePoint = null;
let plotBounds;

function filters() {
  return { service: serviceInput.value, from: fromInput.value, to: toInput.value, q: searchInput.value.trim() };
}

async function refresh() {
  clearTimeout(searchTimer);
  request?.abort();

  const selected = filters();
  if (available) {
    reset.disabled = !selected.service && !selected.q
      && selected.from === available.from && selected.to === available.to;
    if (!selected.from || !selected.to) {
      put('status', 'Enter both dates to update the dashboard. Showing the previous view.');
      return;
    }
  }

  const params = new URLSearchParams(available ? selected : {});
  const pending = new AbortController();
  request = pending;

  try {
    const response = await fetch('/api/usage?' + params, { signal: pending.signal });
    const next = await response.json();
    if (pending.signal.aborted) return;
    if (!response.ok) throw new Error(next.error || 'Could not load usage data.');
    if (!available) {
      available = next.available;
      for (const name of available.services) serviceInput.add(new Option(name, name));
      for (const input of [fromInput, toInput]) {
        input.min = available.from;
        input.max = available.to;
      }
      fromInput.value = available.from;
      toInput.value = available.to;
      put('snapshot', 'Data through ' + fullDate.format(new Date(available.to)));
    }
    put('status', '');
    report = next;
    activePoint = null;
    render();
  } catch (error) {
    if (!pending.signal.aborted) put('status', error.message + (report ? ' Showing the previous view.' : ' Reload the page to retry.'));
  }
}

function selectService(name) {
  serviceInput.value = name;
  serviceInput.focus();
  refresh();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  refresh();
});
for (const input of [serviceInput, fromInput, toInput]) input.addEventListener('change', refresh);
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  request?.abort();
  searchTimer = setTimeout(refresh, 200);
});
reset.addEventListener('click', () => {
  serviceInput.value = '';
  fromInput.value = available.from;
  toInput.value = available.to;
  searchInput.value = '';
  refresh();
  serviceInput.focus();
});
$('alert-action').addEventListener('click', () => selectService(report.alert.name));

function cell(row, value, className = '') {
  const element = row.insertCell();
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function renderTable() {
  const body = $('service-body');
  body.replaceChildren();
  put('service-count', plural(report.services.length, 'service'));
  for (const item of report.services) {
    const row = body.insertRow();
    const service = cell(row, '');
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'service-link';
    link.textContent = item.name;
    link.addEventListener('click', () => selectService(item.name));
    const region = document.createElement('span');
    region.className = 'service-region';
    region.textContent = item.regions.join(', ');
    if (item.daysReported < report.range.days) region.textContent += ` · ${item.daysReported}/${report.range.days} days`;
    service.append(link, region);
    cell(row, integer(item.requests));
    cell(row, integer(item.errors));
    cell(row, percent(item.errorRate));
    const direction = item.change >= 0.005 ? 'up' : item.change <= -0.005 ? 'down' : '';
    const change = cell(row, signed(item.change), 'change ' + direction);
    if (item.change === null) {
      change.title = 'Needs two complete seven-day periods';
      change.setAttribute('aria-label', 'Unavailable. Needs two complete seven-day periods.');
    }
    const cost = cell(row, dollars(item.cost));
    if (item.unavailableCostRows) {
      const note = document.createElement('span');
      note.className = 'cell-note';
      note.textContent = `${integer(item.unavailableCostRows)} cost ${item.unavailableCostRows === 1 ? 'entry' : 'entries'} excluded`;
      cost.append(note);
    }
  }
  if (!report.services.length) {
    cell(body.insertRow(), 'No services match these filters.', 'empty').colSpan = 6;
  }

  const daily = $('daily-body');
  daily.replaceChildren();
  for (const day of report.daily) {
    const row = daily.insertRow();
    cell(row, fullDate.format(new Date(day.date)));
    cell(row, day.rowCount ? integer(day.requests) : '—');
    cell(row, day.rowCount ? integer(day.errors) : '—');
    cell(row, percent(day.errorRate));
  }
}

function renderQuality(quality) {
  const notes = [
    [quality.duplicates, 'Removed', 'duplicate row'],
    [quality.normalizedNames, 'Standardized', 'service name'],
    [quality.missingLatency, 'Preserved null latency for', 'row'],
    [quality.invalidRows, 'Excluded', 'invalid usage row'],
  ].filter(([count]) => count > 0).map(([count, phrase, label]) => `${phrase} ${plural(count, label)}.`);
  if (quality.negativeCost) {
    notes.push(`Excluded ${integer(quality.negativeCost)} negative cost ${quality.negativeCost === 1 ? 'entry' : 'entries'} from spend and kept the associated usage. The source does not identify credits.`);
  }
  for (const conflict of quality.conflicts) {
    notes.push(`Excluded ${plural(conflict.excluded, 'conflicting row')} for ${conflict.service} in ${conflict.region} on ${fullDate.format(new Date(conflict.date))}.`);
  }
  for (const missing of quality.missingServiceDays) {
    notes.push(`No record for ${missing.service} on ${fullDate.format(new Date(missing.date))}. Totals use the records available.`);
  }
  const list = $('quality-list');
  list.replaceChildren(...notes.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

function render() {
  const { range, totals, services, alert } = report;
  put('summary', `${dateRange.formatRange(new Date(range.from), new Date(range.to))} · ${plural(range.days, 'day')}`);
  put('total-requests', totals.rowCount ? integer(totals.requests) : '—');
  put('requests-detail', services.length ? `Across ${plural(services.length, 'service')}` : 'No matching usage');
  put('total-errors', percent(totals.errorRate));
  put('errors-detail', totals.rowCount ? plural(totals.errors, 'failed request') : 'No matching usage');
  put('total-cost', dollars(totals.cost));
  const excluded = totals.unavailableCostRows;
  put('cost-detail', excluded ? `USD · ${integer(excluded)} ${excluded === 1 ? 'entry' : 'entries'} excluded` : 'USD in selected period');
  $('alert').hidden = !alert;
  if (alert) {
    put('alert-title', `${alert.name} error rate is rising`);
    put('alert-text', `${percent(alert.previous)} → ${percent(alert.current)} across the last two 7-day periods (${signed(alert.change)}).`);
    $('alert-action').hidden = Boolean(serviceInput.value);
  }
  renderTable();
  renderQuality(report.quality);
  $('dashboard').hidden = false;
  draw();
}

function valueAt(day) {
  return day.rowCount ? day[metric] : null;
}

function formatPoint(value) {
  return value === null ? 'No measurement' : metric === 'errorRate' ? percent(value) : integer(value) + ' requests';
}

function axisScale(peak) {
  const target = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].find((size) => size * magnitude >= target) * magnitude;
  return { step, maximum: 4 * step };
}

function draw() {
  if (!report || !ctx || !canvas.clientWidth) return;
  const { daily } = report;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.scale(dpr, dpr);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';

  const values = daily.map(valueAt);
  const isRate = metric === 'errorRate';
  const peak = Math.max(0, ...values);
  const { step, maximum } = axisScale(Math.max(peak, isRate ? 0.04 : 4));
  const left = isRate ? 49 : 54;
  const right = width - 17;
  const top = 14;
  const bottom = height - 26;
  plotBounds = { left, right };
  const x = (index) => daily.length === 1 ? (left + right) / 2 : left + (right - left) * index / (daily.length - 1);
  const y = (value) => bottom - value / maximum * (bottom - top);

  ctx.lineWidth = 1;
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const label = i * step;
    const rowY = y(label);
    ctx.fillStyle = '#596452';
    ctx.fillText(isRate ? label.toFixed(2) + '%' : compact.format(label), left - 9, rowY);
    ctx.strokeStyle = i === 0 ? '#dce3d8' : '#e9ede5';
    ctx.beginPath();
    ctx.moveTo(left, rowY);
    ctx.lineTo(right, rowY);
    ctx.stroke();
  }

  const tickCount = Math.min(daily.length, width < 450 ? 4 : 7);
  for (let tick = 0; tick < tickCount; tick++) {
    const index = tickCount === 1 ? 0 : Math.round(tick * (daily.length - 1) / (tickCount - 1));
    ctx.textAlign = tickCount === 1 ? 'center' : tick === 0 ? 'left' : tick === tickCount - 1 ? 'right' : 'center';
    ctx.fillStyle = '#596452';
    ctx.fillText(shortDate.format(new Date(daily[index].date)), x(index), bottom + 14);
  }

  const segments = [];
  let segment = [];
  for (const [index, value] of values.entries()) {
    if (value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else {
      segment.push([x(index), y(value)]);
    }
  }
  if (segment.length) segments.push(segment);

  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, '#c9dfa9b3');
  fill.addColorStop(1, '#edf4e15c');
  for (const points of segments) {
    const first = points[0];
    if (points.length === 1) {
      ctx.fillStyle = '#557737';
      ctx.beginPath();
      ctx.arc(...first, 3.5, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(...first);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = '#527633';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.lineTo(points.at(-1)[0], bottom);
    ctx.lineTo(first[0], bottom);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  if (!segments.length) {
    ctx.fillStyle = '#596452';
    ctx.textAlign = 'center';
    ctx.font = '13px system-ui, sans-serif';
    ctx.fillText('No daily measurements in this view', (left + right) / 2, (top + bottom) / 2);
  }

  tooltip.hidden = activePoint === null;
  if (activePoint === null) return;
  const day = daily[activePoint];
  const value = values[activePoint];
  const pointX = x(activePoint);
  ctx.strokeStyle = '#a9b99a';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pointX, top);
  ctx.lineTo(pointX, bottom);
  ctx.stroke();
  const pointY = value === null ? (top + bottom) / 2 : y(value);
  if (value !== null) {
    ctx.fillStyle = '#3e6126';
    ctx.beginPath();
    ctx.arc(pointX, pointY, 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  tooltip.textContent = `${shortDate.format(new Date(day.date))} · ${formatPoint(value)}`;
  tooltip.style.left = Math.max(0, Math.min(width - tooltip.offsetWidth, pointX + 10)) + 'px';
  tooltip.style.top = Math.max(0, pointY - 32) + 'px';
}

for (const button of metricButtons) {
  button.addEventListener('click', () => {
    metric = button.dataset.metric;
    for (const choice of metricButtons) choice.setAttribute('aria-pressed', String(choice === button));
    put('chart-description', metric === 'errorRate' ? 'Errors as a share of requests each day.' : 'Total requests received each day.');
    draw();
  });
}
canvas.addEventListener('pointermove', (event) => {
  if (!report || !plotBounds) return;
  const ratio = (event.clientX - canvas.getBoundingClientRect().left - plotBounds.left) / (plotBounds.right - plotBounds.left);
  activePoint = Math.round(Math.max(0, Math.min(1, ratio)) * (report.daily.length - 1));
  draw();
});
canvas.addEventListener('keydown', (event) => {
  if (!report || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const last = report.daily.length - 1;
  if (event.key === 'Home') activePoint = 0;
  else if (event.key === 'End') activePoint = last;
  else if (activePoint === null) activePoint = event.key === 'ArrowRight' ? 0 : last;
  else activePoint = Math.max(0, Math.min(last, activePoint + (event.key === 'ArrowRight' ? 1 : -1)));
  const day = report.daily[activePoint];
  put('point-announcement', `${fullDate.format(new Date(day.date))}. ${formatPoint(valueAt(day))}`);
  draw();
});
for (const event of ['pointerleave', 'blur']) {
  canvas.addEventListener(event, () => {
    activePoint = null;
    draw();
  });
}
new ResizeObserver(draw).observe(chart);
refresh();
