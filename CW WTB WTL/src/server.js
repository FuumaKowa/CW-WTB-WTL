import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { metaMessages, sameSecret, sign } from './meta.js';
import { metaMedia, saveWhatsApp } from './media.js';
import { Store } from './store.js';

const maxWebhook = 1024 * 1024;

export function receiver(store, meta) {
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const reply = (status, body = '') => res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'
    }).end(body);
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health' && req.method === 'GET') {
        store.get('SELECT 1');
        return reply(200, 'ok');
      }
      if (url.pathname !== '/webhook') return reply(404);
      if (req.method === 'GET') {
        if (url.searchParams.get('hub.mode') !== 'subscribe' ||
            !sameSecret(url.searchParams.get('hub.verify_token'), meta.verifyToken) ||
            !url.searchParams.has('hub.challenge')) return reply(403);
        return reply(200, url.searchParams.get('hub.challenge'));
      }
      if (req.method !== 'POST') return reply(405);
      if (Number(req.headers['content-length']) > maxWebhook) return reply(413);
      const chunks = [];
      let length = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        length += chunk.length;
        if (length > maxWebhook) {
          res.setHeader('Connection', 'close');
          return reply(413);
        }
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (!sameSecret(req.headers['x-hub-signature-256'], sign(bytes, meta.secret))) return reply(403);
      let payload;
      try { payload = JSON.parse(bytes); } catch { return reply(400); }
      store.ingest(metaMessages(payload, meta));
      return reply(200, 'EVENT_RECEIVED');
    } catch (error) {
      console.error('Webhook atau storan gagal', error.code ?? error.name);
      if (!res.headersSent && !res.destroyed) reply(503);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = (() => {
    try {
      const selected = config();
      if (process.argv.includes('--production') && selected.mode !== 'production')
        throw Error('Skrip produksi memerlukan NHC_MODE=production');
      return selected;
    } catch (error) {
      console.error(error.message);
      process.exit(1);
    }
  })();
  if (process.argv.includes('--check-config')) {
    console.log('Konfigurasi penerima ' + options.mode + ' lengkap. Sambungan Meta belum diperiksa.');
    process.exit(0);
  }
  const loader = process.env.NHC_AUTO_MEDIA === 'YES' ? metaMedia(options, process.env) : null;
  const store = new Store(options.directory, options.mode);
  const server = receiver(store, options.meta);
  server.listen(options.port, '127.0.0.1', () => console.log(
    'NHC ' + options.mode + ' http://127.0.0.1:' + options.port
  ));
  let running;
  let stopped = false;
  const cycle = async () => {
    const now = Date.now();
    const since = new Date(now - 7 * 86400000).toISOString();
    const retry = new Date(now - 15 * 60000).toISOString();
    const jobs = store.all(`
      SELECT messages.id, messages.case_id FROM messages JOIN cases ON cases.id = messages.case_id
      LEFT JOIN media_errors ON media_errors.id = messages.id
      LEFT JOIN materials ON materials.message_id = messages.id
      WHERE messages.at >= ? AND (media_errors.at IS NULL OR media_errors.at <= ?)
        AND materials.id IS NULL AND cases.raw_ref IS NOT NULL
        AND json_extract(cases.review, '$.status') = 'Active'
        AND NOT EXISTS (SELECT 1 FROM cases AS peer WHERE peer.phone = cases.phone
          AND json_extract(peer.review, '$.status') = 'Do Not Contact')
        AND json_extract(messages.data, '$.source') = 'messages'
        AND json_extract(messages.data, '$.media.id') IS NOT NULL
      ORDER BY messages.at LIMIT 50
    `, since, retry);
    for (const job of jobs) {
      if (stopped) break;
      if (store.view(job.case_id).review.status !== 'Active') continue;
      try { await saveWhatsApp(store, job.id, loader, 'NHC Media'); }
      catch { /* saveWhatsApp records the failure for operator review and retry. */ }
    }
  };
  const timer = loader ? setInterval(() => {
    if (running || stopped) return;
    running = cycle().catch(error => console.error('Worker media gagal', error.code ?? error.name))
      .finally(() => { running = null; });
  }, 15000) : null;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      stopped = true;
      clearInterval(timer);
      server.close(async () => {
        await running;
        store.close();
      });
    });
  }
}
