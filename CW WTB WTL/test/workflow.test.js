import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../src/store.js';
import { receiver } from '../src/server.js';
import { localMeta } from '../src/config.js';
import { malaysiaMonth } from '../src/domain.js';
import { recordFallback, saveWhatsApp } from '../src/media.js';
import { image, inbound, listing, opening, peer, png, sampleReview, send } from '../fixtures/scenario.js';

async function setup(t) {
  const path = mkdtempSync(join(tmpdir(), 'nhc-test-'));
  const store = new Store(path);
  const server = receiver(store, localMeta);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.close();
    await once(server, 'close');
    store.close();
    rmSync(path, { recursive: true });
  });
  return { store, base, post: async (...args) => {
    const response = await send(base, ...args);
    await response.text();
    return response.status;
  } };
}

const reviewer = 'Penyemak ujian';
const load = async () => ({ bytes: png });

test('health dan pengesahan callback', async t => {
  const { base } = await setup(t);
  assert.equal(await (await fetch(base + '/health')).text(), 'ok');
  const url = base + '/webhook?hub.mode=subscribe&hub.challenge=4321&hub.verify_token=';
  assert.equal(await (await fetch(url + localMeta.verifyToken)).text(), '4321');
  assert.equal((await fetch(url + 'salah')).status, 403);
});

test('tandatangan tidak sah dan akaun lain tidak diproses', async t => {
  const { post, store } = await setup(t);
  assert.equal(await post(opening(), 'sha256=' + '0'.repeat(64)), 403);
  const other = opening();
  other.entry[0].id = 'other';
  assert.equal(await post(other), 200);
  assert.equal(store.snapshot().messages.length, 0);
});

test('rekod persisten dan idempotent untuk webhook dihantar semula', async t => {
  const { post, store } = await setup(t);
  assert.equal(await post(opening()), 200);
  assert.equal(await post(opening()), 200);
  const reader = new Store(store.directory);
  try {
    const { cases, messages } = reader.snapshot();
    assert.equal(cases.length, 1);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].data.source, 'smb_message_echoes');
    assert.ok(messages[0].at && messages[0].received);
  } finally { reader.close(); }
});

test('kegagalan menulis memberi HTTP 503 dan webhook dapat dihantar semula', async t => {
  const { post, store } = await setup(t);
  const ingest = store.ingest.bind(store);
  store.ingest = () => { throw Error('fixture storage failure'); };
  assert.equal(await post(opening()), 503);
  assert.equal(store.snapshot().messages.length, 0);
  store.ingest = ingest;
  assert.equal(await post(opening()), 200);
  assert.equal(store.snapshot().messages.length, 1);
});

test('dua iklan untuk nombor sama, dengan dan tanpa petikan WhatsApp', async t => {
  const { post, store } = await setup(t);
  await post(opening());
  await post(opening('open-two', 'https://www.mudah.my/rumah-rekaan-99000002.htm'));
  await post(inbound());
  await post(inbound('reply-two', peer, { context: { id: 'open-two' } }));
  const { messages, cases } = store.snapshot();
  assert.equal(cases.length, 2);
  assert.match(messages.find(x => x.id === 'demo-reply').reason, /Beberapa iklan/);
  assert.equal(messages.find(x => x.id === 'reply-two').case_id, cases.find(x => x.opening === 'open-two').id);
});

test('gambar tanpa padanan direkodkan untuk semakan dan tidak dimuat turun', async t => {
  const { post, store } = await setup(t);
  await post(image('orphan', peer, null));
  await assert.rejects(saveWhatsApp(store, 'orphan', () => assert.fail('Download must not run'), reviewer), /padanan/);
  assert.match(store.snapshot().messages[0].reason, /pembukaan/);
  assert.equal(store.snapshot().mediaErrors.length, 1);
});

test('mesej lewat dinilai semula dan URL Mudah yang kabur kekal dalam semakan', async t => {
  const { post, store } = await setup(t);
  await post(inbound());
  await post(opening());
  await post(opening('short', 'https://www.mudah.my/'));
  const result = store.snapshot();
  assert.equal(result.messages.find(x => x.id === 'demo-reply').case_id, result.cases[0].id);
  assert.match(result.messages.find(x => x.id === 'short').reason, /belum jelas/);
});

test('WTS hujung ke hujung dengan izin berasingan, dedup foto dan semakan Stage 4', async t => {
  const { post, store } = await setup(t);
  for (const event of [opening(), inbound(), image(), image('duplicate-content')]) await post(event);
  const [lead] = store.snapshot().cases;
  const review = sampleReview();
  const { photos, materials, ...withoutPhotos } = review;
  store.review(lead.id, withoutPhotos, reviewer);
  store.register(lead.id, reviewer, {}, new Date('2026-12-31T16:30:00Z'));
  await assert.rejects(saveWhatsApp(store, 'demo-image', async () => ({ bytes: Buffer.from('invalid') }), reviewer), /Saiz gambar/);
  const file = await saveWhatsApp(store, 'demo-image', load, reviewer);
  await saveWhatsApp(store, 'demo-image', () => assert.fail('Already saved'), reviewer);
  await saveWhatsApp(store, 'duplicate-content', load, reviewer);
  let item = store.view(lead.id);
  assert.equal(item.contact.name, 'PO WTS-2701 0001 Apartmen Rekaan Aina Rekaan');
  assert.equal(item.reference, 'TEST-WTS-202701-00001');
  assert.equal(item.contact.id, '0001');
  assert.equal(readdirSync(join(store.directory, item.raw)).length, 1);
  assert.ok(existsSync(file.path));
  assert.equal(item.assets[0].data.caption, 'Ruang tamu rekaan');
  assert.equal(item.status, 'Owner Review');
  store.review(lead.id, { photos, materials }, reviewer);
  item = store.view(lead.id);
  assert.equal(item.status, 'Ready for Stage 3');
  assert.throws(() => store.publication(lead.id, { status: 'Approved', platform: 'Mudah' }, reviewer), /kreatif/);
  store.creative(lead.id, { approval: 'Approved', photoReview: 'OK', posterReview: 'OK', adDraft: item.handoff.adDraft }, reviewer);
  assert.throws(() => store.publication(lead.id, { status: 'Published', platform: 'Mudah' }, reviewer), /bukti/);
  store.publication(lead.id, { status: 'Approved', platform: 'Mudah' }, reviewer);
  assert.equal(store.view(lead.id).stage4.current, true);
  store.review(lead.id, { status: 'Hold', statusEvidence: 'Demo permintaan pemilik' }, reviewer);
  assert.equal(store.view(lead.id).stage4.current, false);
});

test('Hold menyekat draf, pendaftaran, bahan dan serahan', async t => {
  const { post, store } = await setup(t);
  await post(opening()); await post(inbound()); await post(image());
  const [lead] = store.snapshot().cases;
  store.review(lead.id, { status: 'Hold', statusEvidence: 'Ujian' }, reviewer);
  assert.throws(() => store.register(lead.id, reviewer), /kes aktif/);
  await assert.rejects(saveWhatsApp(store, 'demo-image', () => assert.fail('Hold'), reviewer), /belum boleh/);
  const item = store.view(lead.id);
  assert.equal(item.status, 'Hold');
  assert.equal(item.draft, null);
  assert.equal(item.handoff, null);
});

test('WTL, rekod lama dan sandaran Mudah yang tidak dapat diakses', async t => {
  const { post, store } = await setup(t);
  await post(opening()); await post(inbound());
  const [lead] = store.snapshot().cases;
  const { materials, ...review } = sampleReview('WTL');
  store.review(lead.id, review, reviewer);
  store.register(lead.id, reviewer, {
    reference: 'WTL-202612-00016', os: 'OS-SALINAN-01', clientId: '0051',
    contactId: 'people/copy', contactName: 'Contact Lama Rekaan',
    raw: 'https://drive.google.com/drive/folders/copyRaw', evidence: 'Padanan daftar salinan'
  });
  recordFallback(store, lead.id, { url: listing, status: 'Unavailable', reason: 'Iklan tamat' }, reviewer);
  const item = store.view(lead.id);
  assert.equal(item.contact.name, 'Contact Lama Rekaan');
  assert.equal(item.os, 'OS-SALINAN-01');
  assert.equal(item.raw, 'https://drive.google.com/drive/folders/copyRaw');
  assert.equal(item.fallback.verification, 'Pending Verification');
  assert.equal(item.fallback.reason, 'Iklan tamat');
  assert.equal(item.handoff, null);
  assert.equal(malaysiaMonth(new Date('2026-12-31T16:00:00Z')), '202701');
});

test('Do Not Contact meliputi kes lain bagi nombor sama', async t => {
  const { post, store } = await setup(t);
  await post(opening());
  await post(opening('another', 'https://www.mudah.my/lain-99000003.htm'));
  const [lead] = store.snapshot().cases;
  store.review(lead.id, { status: 'Do Not Contact', statusEvidence: 'Diminta pemilik' }, reviewer);
  assert.ok(store.snapshot().cases.every(item => item.status === 'Do Not Contact' && item.draft === null));
});

test('pembetulan padanan gambar lama mempunyai audit dan menggunakan semula salinan raw', async t => {
  const { post, store } = await setup(t);
  for (const event of [opening(), inbound(), image('move-image', peer, null)]) await post(event);
  const [first] = store.snapshot().cases;
  const { materials, ...review } = sampleReview();
  store.review(first.id, review, reviewer);
  store.register(first.id, reviewer);
  const saved = await saveWhatsApp(store, 'move-image', load, reviewer);
  await post(opening('open-two', 'https://www.mudah.my/pangsapuri-lain-99000002.htm'));
  const second = store.snapshot().cases.find(item => item.opening === 'open-two');
  await post(inbound('reply-two', peer, { context: { id: 'open-two' } }));
  store.review(second.id, {
    ...review, identity: { ...review.identity, evidence: 'WhatsApp:reply-two' },
    availability: { ...review.availability, evidence: 'WhatsApp:reply-two' }
  }, reviewer);
  store.register(second.id, reviewer);
  assert.notEqual(store.view(second.id).reference, store.view(first.id).reference);
  assert.equal(store.view(second.id).contact.id, store.view(first.id).contact.id);
  assert.throws(() => store.link('move-image', second.id, reviewer, 'Disahkan oleh pemilik'), /replaceStored/);
  store.link('move-image', second.id, reviewer, 'Disahkan oleh pemilik', true);
  const relinked = await saveWhatsApp(store, 'move-image', () => assert.fail('Asset already downloaded'), reviewer);
  assert.equal(relinked.path, saved.path);
  assert.equal(store.view(first.id).assets.length, 0);
  assert.equal(store.view(second.id).assets.length, 1);
  assert.ok(store.snapshot().audit.some(event => event.action === 'archive-mismatched-material'));
});
