import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isDate, prepareUsage, report } from './usage.js';

const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};

export async function createApp() {
  const source = JSON.parse(await readFile(new URL('./data/service-usage.json', import.meta.url), 'utf8'));
  const dataset = prepareUsage(source);
  const assets = new Map(await Promise.all(Object.entries(staticFiles).map(async ([path, [file, type]]) => {
    const body = await readFile(new URL('./public/' + file, import.meta.url));
    return [path, { body, type }];
  })));

  return createServer((req, res) => {
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, body) => send(status, JSON.stringify(body));

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return json(405, { error: 'Use GET or HEAD.' });
    }

    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    const asset = assets.get(pathname);
    if (asset) return send(200, asset.body, asset.type);
    if (pathname !== '/api/usage') return json(404, { error: 'Page not found.' });

    const from = searchParams.get('from') ?? dataset.from;
    const to = searchParams.get('to') ?? dataset.to;
    const service = searchParams.get('service') ?? '';
    const q = searchParams.get('q') ?? '';
    if (!isDate(from) || !isDate(to) || from > to || from < dataset.from || to > dataset.to) {
      return json(400, { error: `Choose dates between ${dataset.from} and ${dataset.to}, with the start on or before the end.` });
    }
    if (service && !dataset.services.includes(service)) {
      return json(400, { error: 'Choose a service from the available list.' });
    }
    if (q.length > 100) return json(400, { error: 'Keep search to 100 characters.' });

    return json(200, report(dataset, { from, to, service, q }));
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 3000);
  const server = await createApp();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Morning Ops is running at http://127.0.0.1:${server.address().port}`);
  });
}
