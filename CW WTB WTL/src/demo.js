import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { localMeta } from './config.js';
import { Store } from './store.js';
import { receiver } from './server.js';
import { saveWhatsApp } from './media.js';
import { image, inbound, opening, png, sampleReview, send } from '../fixtures/scenario.js';

const root = resolve('var/demo');
mkdirSync(root, { recursive: true });
const directory = mkdtempSync(join(root, 'run-'));
const store = new Store(directory);
const server = receiver(store, localMeta);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;

try {
  for (const payload of [opening(), inbound(), image()]) {
    const response = await send(base, payload);
    if (!response.ok) throw Error('Webhook gagal dengan HTTP ' + response.status);
    await response.text();
  }
  const [lead] = store.snapshot().cases;
  const operator = 'Penyemak Demo';
  const { materials, ...verification } = sampleReview();
  store.review(lead.id, verification, operator);
  store.register(lead.id, operator, {}, new Date('2026-12-15T00:00:00Z'));
  await saveWhatsApp(store, 'demo-image', async () => ({ bytes: png }), operator);
  store.review(lead.id, { materials }, operator);
  const ready = store.view(lead.id);
  if (!ready.handoff) throw Error('Demo tidak mencapai Stage 3');
  store.creative(lead.id, {
    approval: 'Approved', adDraft: ready.handoff.adDraft, photoReview: 'Gambar demo disemak',
    posterReview: 'Susun atur demo disemak'
  }, operator);
  store.publication(lead.id, { status: 'Pending', platform: 'Mudah' }, operator);
  writeFileSync(join(directory, 'hasil.json'), JSON.stringify(store.snapshot(), null, 2));
  console.log(ready.status, ready.reference);
  console.log('Folder dan hasil demo', directory);
} finally {
  server.close();
  await once(server, 'close');
  store.close();
}
