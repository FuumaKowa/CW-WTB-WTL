import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chatContacts } from '../src/chat-contacts.js';
import { localMeta } from '../src/config.js';
import { saveWhatsApp } from '../src/media.js';
import { automaticContactStatus, recordContactSyncStatus, savePendingContacts } from '../src/contact-auto-save.js';
import { ownerConsentPrompt } from '../src/owner-consent.js';
import { syncOwnerRegistrations } from '../src/prospects.js';
import { metaMessages } from '../src/meta.js';
import { manualSender } from '../src/replies.js';
import { staffAuth } from '../src/staff-auth.js';
import { Store } from '../src/store.js';
import { webApp } from '../src/webapp.js';
import { envelope, image, inbound, listing, opening, peer, png, sampleReview } from '../fixtures/scenario.js';

test('Stage 4 clears the HTTPS warning on correction before required evidence can block submit', async () => {
  const listeners = {};
  const element = { addEventListener() {}, querySelectorAll: () => [] };
  const document = {
    querySelector: () => element,
    addEventListener(name, listener) { listeners[name] = listener; }
  };
  // Run the UI event handlers without loading dashboard data.
  runInNewContext(readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), {
    document, window: element, URL, URLSearchParams, location: { hash: '' },
    setInterval() {}, fetch: () => new Promise(() => {}),
    FormData: class extends Map {
      constructor(form) { super(Object.entries(form.elements).map(([key, field]) => [key, field.value])); }
    }
  });
  const error = { hidden: true, dataset: {} };
  const url = { name: 'url', value: 'http://example.invalid/aina-rental' };
  const evidence = { name: 'evidence', value: 'Practice only' };
  const form = {
    dataset: { form: 'stage4' }, elements: { url, evidence, status: { value: 'Published' } },
    querySelector: selector => selector === '[data-error]' ? error : {}
  };
  url.form = evidence.form = form;
  await listeners.submit({ target: form, preventDefault() {} });
  assert.match(error.textContent, /HTTPS/);
  assert.equal(error.hidden, false);
  url.value = 'http://example.invalid/other';
  listeners.input({ target: url });
  assert.equal(error.hidden, false);
  url.value = 'https://example.invalid/aina-rental';
  listeners.input({ target: url });
  assert.equal(error.hidden, true);
  evidence.value = '';
  listeners.input({ target: evidence });
  // Required evidence prevents the browser from firing another submit event.
  assert.equal(error.hidden, true);
  error.hidden = false;
  error.textContent = 'The case has changed.';
  listeners.input({ target: url });
  assert.equal(error.hidden, false);
});

async function setup(t, sendWhatsApp, contactsFactory, staffFactory, driveRoot, appOptions) {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-webapp-'));
  const store = new Store(directory);
  const app = webApp(store, { operator: 'Operator QA', loadMedia: async () => ({ bytes: png }), sendWhatsApp,
    contacts: contactsFactory?.(store), staff: staffFactory?.(store), driveRoot, ...appOptions });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const base = 'http://127.0.0.1:' + app.address().port;
  t.after(async () => {
    const stopped = once(app, 'close');
    app.close();
    await stopped;
    store.close();
    rmSync(directory, { recursive: true });
  });
  return { store, base, post: (action, data, origin = base) => fetch(base + '/api/actions/' + action, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  }) };
}

test('manual Stage 2 eligibility reports specific issues and accepts a verified reference', async t => {
  let base;
  let drive = false;
  let rawFiles = [];
  const queued = [];
  const account = { subject: 'ops', email: 'ops@example.com' };
  const client = { status: () => ({ drive }), driveRequest: async value => {
    const url = new URL(value);
    if (url.pathname.endsWith('/raw-0015')) return { id: 'raw-0015', mimeType: 'application/vnd.google-apps.folder' };
    assert.match(url.searchParams.get('q'), /raw-0015/);
    return { files: rawFiles };
  } };
  const fixture = await setup(t, undefined, undefined, store => {
    store.mode = 'production';
    return {
      get host() { return new URL(base).host; },
      get origin() { return base; },
      session: () => account, contacts: () => undefined,
      autoSaveAccount: () => ({ ...account, client })
    };
  }, 'root', { runStage2: id => queued.push(id) });
  base = fixture.base;
  const { post, store } = fixture;
  const phone = '60160000009';
  store.ingest(metaMessages(inbound('stage2-check', phone, { text: { body: 'Hi' } }), localMeta));
  const caseId = store.openWhatsAppOwnerCase(phone, { owner: 'Test Owner', transaction: 'WTL',
    type: 'Terrace house', area: 'Dengkil', listing: 'https://www.mudah.my/rumah-sewa-kita-bayu-116379906.htm' }, 'QA');
  const input = { phone, caseId };
  const run = async expected => {
    const response = await post('run-stage2', input);
    const body = await response.json();
    assert.equal(response.status, expected);
    return body;
  };
  assert.equal((await run(409)).issues[0].code, 'registration');
  const propertyInput = { ...input, version: store.view(caseId).reviewVersion, name: 'Kita Bayu Rental',
    type: 'Terrace house', location: 'Dengkil', transaction: 'WTL', priceMyr: '2000',
    category: 'Residential', tenure: 'Freehold', furnishing: 'Partially furnished', land: '', builtUp: '1400',
    bedrooms: '3', bathrooms: '2', notes: 'Corner unit' };
  assert.equal((await post('stage2-save-property', propertyInput)).status, 409);
  syncOwnerRegistrations(store, phone);
  assert.equal((await post('stage2-save-property', { ...propertyInput, transaction: 'WTS' })).status, 400);
  assert.equal((await post('stage2-save-property', { ...propertyInput, category: 'Unknown category' })).status, 400);
  assert.equal((await post('stage2-save-property', propertyInput)).status, 200);
  assert.equal(store.view(caseId).review.property.priceMyr, 2000);
  assert.deepEqual(store.view(caseId).review.stage2Specifications, {
    Category: 'Residential', Tenure: 'Freehold', Furnishing: 'Partially furnished', 'Built-up area (sqft)': 1400,
    Bedrooms: 3, Bathrooms: 2, Notes: 'Corner unit'
  });
  assert.equal((await post('stage2-save-property', { ...propertyInput, notes: 'Stale edit' })).status, 400);
  const propertyProfile = await (await fetch(base + '/api/buyer-profile?phone=' + phone)).json();
  assert.equal(propertyProfile.prospects[0].stage2Property.specifications.Tenure, 'Freehold');
  assert.equal(propertyProfile.prospects[0].stage2Property.specifications.Category, 'Residential');
  assert.equal(propertyProfile.prospects[0].stage2Property.property.name, 'Kita Bayu Rental');
  const posting = propertyProfile.prospects[0].mudahPosting;
  const mudahInput = { ...input, version: posting.version, reviewVersion: propertyProfile.prospects[0].stage2Property.version,
    category: 'House', type: '2-storey Terraced House', transaction: 'WTL', region: 'Selangor', subarea: 'Dengkil',
    size: '1400', unit: 'sqft', price: '2000', deposit: '4000', title: 'Kita Bayu for rent',
    guruCategory: 'Residential', guruType: 'Terrace House', titleType: 'Individual', parking: '2',
    availabilityDate: '2026-12-24', postcode: '43800' };
  assert.equal((await post('stage2-save-mudah-posting', { ...mudahInput, type: 'Warehouse / Factory' })).status, 400);
  assert.equal((await post('stage2-save-mudah-posting', { ...mudahInput, availabilityDate: '2026-02-30' })).status, 400);
  assert.equal((await post('stage2-save-mudah-posting', mudahInput)).status, 200);
  assert.equal((await post('stage2-save-mudah-posting', mudahInput)).status, 400);
  const postingProfile = await (await fetch(base + '/api/buyer-profile?phone=' + phone)).json();
  assert.equal(postingProfile.prospects[0].mudahPosting.draft.deposit, '4000');
  assert.equal(postingProfile.prospects[0].mudahPosting.draft.title, 'Kita Bayu for rent');
  assert.equal(postingProfile.prospects[0].mudahPosting.draft.guruType, 'Terrace House');
  assert.equal(postingProfile.prospects[0].mudahPosting.draft.parking, '2');
  assert.equal(postingProfile.prospects[0].stage2Property.property.name, 'Kita Bayu Rental');
  assert.equal((await run(403)).issues[0].code, 'drive-access');
  drive = true;
  assert.equal((await run(409)).issues[0].code, 'contacts');
  recordContactSyncStatus(store, account.subject, caseId, 'existing');
  assert.equal((await run(409)).issues[0].code, 'archive');
  const rawLink = 'https://drive.google.com/drive/folders/raw-0015';
  store.run('INSERT INTO settings VALUES (?, ?)', 'owner-drive:ops:' + caseId, JSON.stringify({ link: rawLink }));
  const missing = (await run(409)).issues;
  assert.deepEqual(missing.map(issue => issue.code), ['raw-details', 'raw-photos']);
  assert.ok(missing.every(issue => issue.rawLink === rawLink && issue.message.length));
  assert.deepEqual(queued, []);
  assert.equal((await post('stage2-save-reference', { ...input, reference: 'WTS-202612-00018' })).status, 400);
  const saved = await post('stage2-save-reference', { ...input, reference: 'wtl-202612-00018' });
  assert.equal(saved.status, 200);
  assert.equal(store.view(caseId).reference, 'WTL-202612-00018');
  assert.equal((await post('stage2-save-reference', { ...input, reference: 'WTL-202612-00019' })).status, 400);
  rawFiles = [{ name: 'Details.txt', mimeType: 'text/plain' }, { name: 'Photo.jpg', mimeType: 'image/jpeg' }];
  assert.deepEqual(await run(202), { queued: true });
  assert.deepEqual(queued, [caseId]);
});

test('WhatsApp history restores readable conversations without activating replies and deduplicates later webhook delivery', async t => {
  const { store, base } = await setup(t);
  const at = new Date().toISOString();
  const message = { id: '3AD3F07A616617B51285', direction: 'in', body: 'available', at };
  const restoredLink = 'https://www.mudah.my/terrace-house-kundang-for-sale-99000001.htm';
  assert.equal(store.importWhatsAppHistory('@example_user', 'Example owner', [message]), 1);
  assert.equal(store.importWhatsAppHistory('@example_user', 'Example owner', [message]), 0);
  store.run('INSERT INTO settings VALUES (?, ?)', 'restored-chat-listing:@example_user', restoredLink);
  const thread = await (await fetch(base + '/api/chat?phone=%40example_user')).json();
  assert.equal(thread.displayName, 'Example owner');
  assert.match(thread.reason, /verified phone number/);
  assert.equal(thread.rows[0].historyDirection, 'in');
  assert.deepEqual(thread.restoredListings, [{ id: '99000001', name: 'Terrace House Kundang', url: restoredLink }]);
  const restoredProfile = await (await fetch(base + '/api/buyer-profile?phone=%40example_user')).json();
  assert.equal(restoredProfile.readOnly, true);
  assert.equal(restoredProfile.whatsappName, 'Example owner');
  assert.deepEqual(restoredProfile.restoredListings, thread.restoredListings);
  const conversations = await (await fetch(base + '/api/chats?q=Example%20owner')).json();
  assert.equal(conversations.rows[0].phone, '@example_user');
  const restoredImage = { ...message, body: '', attachment: { filename: 'owner-photo.png', type: 'image', bytes: png } };
  assert.equal(store.importWhatsAppHistory('@example_user', 'Example owner', [restoredImage]), 1);
  assert.equal(store.importWhatsAppHistory('@example_user', 'Example owner', [restoredImage]), 0);
  const album = await (await fetch(base + '/api/chat?phone=%40example_user')).json();
  assert.equal(album.hasPhotos, true);
  assert.equal(album.rows[0].body, 'available');
  const photo = await fetch(base + '/api/message-image?id=' + album.rows[0].id);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), png);
  assert.equal((await fetch(base + '/api/chat-photos.zip?phone=%40example_user')).status, 200);

  const doc = { ...message, id: 'CE456E585259D8BB5A17', body: '',
    attachment: { filename: 'notes.txt', type: 'document', bytes: Buffer.from('details') } };
  assert.equal(store.importWhatsAppHistory('@example_user', 'Example owner', [doc]), 1);
  const attachment = await fetch(base + '/api/history-attachment?id=wa-history:' + doc.id);
  assert.match(attachment.headers.get('content-disposition'), /attachment;.*notes\.txt/);
  assert.equal(await attachment.text(), 'details');

  const numeric = { ...message, id: 'AC1FB6F0A7D7577AD0A2194E62C78126' };
  assert.equal(store.importWhatsAppHistory(peer, 'Number contact', [numeric]), 1);
  const numberThread = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  assert.equal(numberThread.expiresAt, null);
  const outgoingListing = { ...numeric, id: '3EB0317E83355E07E2B017', direction: 'out', body: restoredLink };
  assert.equal(store.importWhatsAppHistory(peer, 'Number contact', [outgoingListing]), 1);
  const numberListing = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  assert.deepEqual(numberListing.restoredListings, thread.restoredListings);
  assert.deepEqual(numberListing.cases, []);
  const id = 'wamid.' + Buffer.from('prefix' + numeric.id).toString('base64');
  store.ingest([{ id, phone: peer, at, source: 'messages', type: 'text', body: numeric.body }]);
  assert.equal(store.importWhatsAppHistory(peer, 'Number contact', [numeric]), 0);
  assert.deepEqual(new Set(store.all('SELECT id FROM messages WHERE phone = ?', peer).map(row => row.id)),
    new Set([id, 'wa-history:' + outgoingListing.id]));
});

async function readyCase(t, staffFactory) {
  const fixture = await setup(t, undefined, undefined, staffFactory);
  const { store, base, post } = fixture;
  for (const event of [opening(), inbound(), image()]) store.ingest(metaMessages(event, localMeta));
  const [{ id }] = store.snapshot().cases;
  const { materials, ...review } = sampleReview();
  store.review(id, review, 'QA');
  store.register(id, 'QA');
  await saveWhatsApp(store, 'demo-image', async () => ({ bytes: png }), 'QA');
  store.review(id, { materials }, 'QA');
  const get = async path => (await fetch(base + '/api/' + path)).json();
  const read = () => get('case?id=' + id);
  const chat = async () => (await get('chat?phone=' + peer)).processStatuses[id];
  const save = async (name, data, status = 200) => {
    const version = (await read()).workflowVersion;
    const r = await post(name, { caseId: id, version, ...data });
    assert.equal(r.status, status, await r.text());
  };
  return { ...fixture, id, get, read, chat, save };
}

const approval = { approval: 'Approved', adDraft: 'Demo listing', photoReview: 'Checked', posterReview: 'Checked' };
const published = { platform: 'Mudah', status: 'Published', url: 'https://example.invalid/demo', evidence: 'Checked' };

test('original CLI publication records drive the case, dashboard, list and conversation', async t => {
  const { store, id, read, get, chat } = await readyCase(t);
  store.creative(id, approval, 'CLI');
  store.publication(id, published, 'CLI');
  assert.equal((await read()).status, 'Stage 4 · Published');
  assert.equal((await get('overview')).latestCases[0].status, 'Stage 4 · Published');
  assert.equal((await get('cases')).rows[0].status, 'Stage 4 · Published');
  assert.deepEqual(await chat(), { stage: 4, last: 'Publication recorded', pending: ['Result report'] });
});

test('browser decisions enforce order, revisions, evidence, mixed platforms and holds', async t => {
  const { store, id, read, save, chat } = await readyCase(t);
  assert.equal((await chat()).stage, 3);
  const version = (await read()).workflowVersion;
  await save('stage4', published, 400);
  await save('stage3', { ...approval, posterReview: ' ' }, 400);
  await save('stage3', { ...approval, approval: 'Changes Requested' });
  assert.equal((await read()).status, 'Stage 3 · Changes requested');
  await save('stage4', published, 400);
  await save('stage3', { ...approval, version }, 400);
  await save('stage3', approval);
  assert.equal((await read()).status, 'Stage 3 · Approved');
  await save('stage4', { ...published, url: 'http://example.invalid' }, 400);
  await save('stage4', { ...published, evidence: '' }, 400);
  await save('stage4', { platform: 'Mudah', status: 'Pending' });
  assert.equal((await read()).status, 'Stage 4 · Pending');
  await save('stage4', published);
  await save('stage4', { platform: 'Website', status: 'Approved' });
  assert.equal((await read()).status, 'Stage 4 · Partially published');
  assert.match((await chat()).pending.join(' '), /Website/);
  await save('stage4', { ...published, platform: 'Website' });
  assert.equal((await read()).stage4.entries.length, 2);
  assert.equal((await read()).status, 'Stage 4 · Published');
  await save('stage3', { ...approval, approval: 'Draft', adDraft: 'Revision' });
  assert.equal((await read()).stage4.current, false);
  assert.equal((await read()).status, 'Stage 3 · Draft');
  await save('stage4', published, 400);
  store.review(id, { status: 'Hold', statusEvidence: 'Paused' }, 'QA');
  assert.equal((await read()).status, 'Hold');
  await save('stage3', approval, 400);
});

test('staff handoff requires verified Stage 2 sources, matching assets and active registration', async t => {
  let base, subject = 'qa';
  const account = { email: 'reviewer@example.invalid', subject: 'reviewer' };
  const fixture = await readyCase(t, () => ({
    get host() { return new URL(base).host; }, get origin() { return base; },
    session: () => account, contacts: () => undefined, autoSaveAccount: () => ({ subject })
  }));
  base = fixture.base;
  const { store, id, save, post, read } = fixture;
  const item = store.view(id);
  const raw = 'https://drive.google.com/drive/folders/demo';
  store.mode = 'production';
  const setting = (key, data) => store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, JSON.stringify(data));
  store.run('INSERT INTO owner_prospect_registrations VALUES (?, ?, ?, ?, ?, NULL)',
    id, item.contact.owner, peer, 'demo-reply', new Date().toISOString());
  recordContactSyncStatus(store, 'qa', id, 'existing');
  setting('owner-drive:qa:' + id, { link: raw });
  store.run('INSERT INTO owner_raw_checks VALUES (?, ?, 1, 1, ?)', item.contact.id, raw, Date.now());
  const photo = { state: 'review', batch: 'one', rawLink: raw, reviewVersion: item.reviewVersion,
    assets: [{ originalId: 'photo', originalHash: 'different' }] };
  setting('owner-stage2:qa:' + id, photo);
  const content = { batch: photo.batch, reviewVersion: item.reviewVersion, reference: item.reference,
    final: { reportHash: 'verified' }, report: { hash: 'verified' }, revision: 'one' };
  setting('stage2-content:qa:' + id, content);
  assert.equal(store.view(id).handoff, null);
  photo.assets[0].originalHash = item.assets[0].hash;
  setting('owner-stage2:qa:' + id, photo);
  assert.ok(store.view(id).handoff);
  const version = (await read()).workflowVersion;
  assert.equal((await post('stage3', { ...approval, caseId: id, version }, 'https://example.invalid')).status, 403);
  subject = 'other';
  await save('stage3', approval, 400);
  subject = 'qa';
  await save('stage3', { ...approval, operator: 'Untrusted' });
  await save('stage4', { ...published, operator: 'Untrusted' });
  assert.deepEqual(store.all("SELECT operator FROM audit WHERE action IN ('stage3','stage4')").map(r => r.operator),
    [account.email, account.email]);
  setting('stage2-content:qa:' + id, { ...content, final: null });
  assert.equal(store.view(id).stage3.current, false);
  assert.equal(store.view(id).stage4.current, false);
  setting('stage2-content:qa:' + id, content);
  store.run('UPDATE owner_prospect_registrations SET withdrawn_at = ? WHERE case_id = ?', new Date().toISOString(), id);
  assert.equal(store.view(id).handoff, null);
});

test('aplikasi web menolak origin luar, membuka kes dan menyemak pada stor yang sama', async t => {
  const { store, base, post } = await setup(t);
  store.ingest(metaMessages(inbound(), localMeta));
  store.ingest(metaMessages(image('gambar', peer, null), localMeta));
  const page = await fetch(base);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /NHC · Property Operations/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(base + '/webhook')).status, 404);
  const previewUrl = base + '/api/message-image?id=gambar';
  const preview = await fetch(previewUrl);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png);
  assert.equal(store.snapshot().messages.find(m => m.id === 'gambar').case_id, null);
  assert.equal((await fetch(previewUrl, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await fetch(base + '/api/message-image?id=demo-reply')).status, 404);

  const open = { messageId: 'demo-reply', listing, evidence: 'Iklan disahkan operator' };
  const rejected = await post('open', open, 'https://elsewhere.example');
  assert.equal(rejected.status, 403);
  assert.equal(store.snapshot().cases.length, 0);
  const response = await post('open', open);
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const detailsUrl = base + '/api/case?' + new URLSearchParams({ id });
  let view = await (await fetch(detailsUrl)).json();
  assert.equal(view.id, id);
  assert.equal(store.snapshot().messages.find(m => m.id === 'demo-reply').case_id, id);

  const { identity, property, transaction, details } = sampleReview();
  const review = { caseId: id, version: view.reviewVersion, fields: { identity, property, transaction, details } };
  const updated = await post('review', review);
  assert.equal(updated.status, 200);
  await updated.json();
  assert.equal((await post('review', review)).status, 400);
  view = await (await fetch(detailsUrl)).json();
  assert.equal(view.checks.identity, true);
  assert.match(view.draft, /masih tersedia/);
  const register = await post('register', { caseId: id });
  assert.equal(register.status, 200);
  await register.json();

  const link = await post('link', { caseId: id, messageId: 'gambar', evidence: 'Foto dirujuk kepada iklan ini' });
  assert.equal(link.status, 200);
  await link.json();
  const media = await post('media', { messageId: 'gambar' });
  assert.equal(media.status, 200);
  await media.json();
  view = await (await fetch(detailsUrl)).json();
  assert.equal(view.assets.length, 1);
  assert.equal(Object.hasOwn(view.assets[0], 'path'), false);
  const thumbnail = await fetch(base + '/api/image?' + new URLSearchParams({ id: view.assets[0].id }));
  assert.equal(thumbnail.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()), png);
  assert.deepEqual(Buffer.from(await (await fetch(previewUrl)).arrayBuffer()), png);

  const inbox = await (await fetch(base + '/api/messages?scope=linked')).json();
  assert.equal(inbox.total, 2);
  assert.equal(Object.hasOwn(inbox.rows[0], 'original'), false);
});

test('portal staf mengasingkan Contacts dan Calendar serta mengunci data kepada sesi sah', async t => {
  const origin = 'https://staf.example.invalid';
  const host = new URL(origin).host;
  const clientId = 'nhc-demo.apps.googleusercontent.com';
  const googleCodes = new Map();
  const createdContacts = [];
  const newPhone = '60000000901';
  const autoPhone = '60000000908';
  const uncertainPhone = '60000000909';
  const sellName = 'PO Sell 2026/12 Land Kundang Faiz - 0005';
  const namesByPhone = new Map([[newPhone, sellName], [autoPhone, 'PO Sell 2026/12 Land Kundang Mira - 0008'],
    [uncertainPhone, 'PO Sell 2026/12 Land Kundang Nisa - 0009']]);
  let uncertainWrites = 0;
  let staffInstance;
  const staff = store => staffAuth(store, {
    NHC_APP_MULTI_USER: 'YES', NHC_APP_PUBLIC_ORIGIN: origin, NHC_STAFF_EMAILS: 'aina@gmail.com,iman@gmail.com',
    NHC_AUTO_CONTACT_EMAIL: 'aina@gmail.com',
    GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: 'secret-rekaan'
  }, 3060, async (uri, options) => {
    const url = new URL(uri);
    if (url.hostname === 'oauth2.googleapis.com') {
      const code = options.body.get('code');
      const flow = googleCodes.get(code);
      assert.ok(flow);
      assert.equal(options.body.get('redirect_uri'), origin + '/api/staff/google/callback');
      assert.ok(options.body.get('code_verifier'));
      const claims = { iss: 'https://accounts.google.com', aud: clientId, nonce: flow.nonce, sub: flow.email.split('@')[0],
        email_verified: true, email: flow.email, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 };
      const jwt = ['server', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'fixture'].join('.');
      const scope = flow.scope;
      return Response.json({ access_token: 'access-' + flow.email, refresh_token: 'refresh-' + flow.email, id_token: jwt, scope });
    }
    const email = options.headers.Authorization.slice('Bearer access-'.length);
    if (url.hostname === 'people.googleapis.com') {
      const resource = '/v1/people/generated-' + newPhone;
      if (url.pathname === resource || url.pathname === resource + ':updateContact') {
        const person = createdContacts.find(item => '/v1/' + item.resourceName === resource);
        assert.equal(email, 'aina@gmail.com');
        const source = { type: 'CONTACT', id: 'generated-' + newPhone, etag: 'fixture-etag' };
        if (url.pathname === resource) return Response.json({ ...person, metadata: { sources: [source] } });
        assert.equal(options.method, 'PATCH');
        assert.equal(url.searchParams.get('updatePersonFields'), 'names');
        assert.deepEqual(JSON.parse(options.body), { resourceName: person.resourceName,
          metadata: { sources: [source] }, names: [{ givenName: 'Faiz Kundang' }] });
        person.names = [{ displayName: 'Faiz Kundang' }];
        return Response.json(person);
      }
      if (options.method === 'POST') {
        assert.equal(url.pathname, '/v1/people:createContact');
        assert.equal(email, 'aina@gmail.com');
        const input = JSON.parse(options.body);
        const phone = input.phoneNumbers[0].value.slice(1);
        const name = namesByPhone.get(phone);
        assert.ok(name);
        assert.deepEqual(input, { names: [{ givenName: name }], phoneNumbers: [{ value: '+' + phone, type: 'mobile' }] });
        if (phone === uncertainPhone) {
          uncertainWrites++;
          return Response.json({}, { status: 503 });
        }
        const created = { resourceName: 'people/generated-' + phone, names: [{ displayName: name }], phoneNumbers: input.phoneNumbers };
        createdContacts.push(created);
        return Response.json(created);
      }
      const connections = [{ resourceName: 'people/' + email.split('@')[0],
        names: [{ displayName: 'Kenalan ' + email }], phoneNumbers: [{ canonicalForm: '+' + peer }] }];
      if (email === 'aina@gmail.com') connections.push(...createdContacts);
      return Response.json({ connections });
    }
    assert.match(url.pathname, /\/calendars\/primary\/events$/);
    return Response.json({ items: [{ summary: 'Acara ' + email, start: { date: '2026-12-19' } }] });
  });
  const { store, base } = await setup(t, undefined, undefined, store => (staffInstance = staff(store)), 'fixture-root');
  function prospect(phone, clientId, transaction, slug, clientName, grantConsent = true) {
    const open = 'outreach-' + phone;
    const reply = 'feedback-' + phone;
    store.ingest(metaMessages(opening(open, 'https://www.mudah.my/' + slug + '-99000001.htm', phone), localMeta));
    const { id } = store.get('SELECT id FROM cases WHERE opening = ?', open);
    store.ingest(metaMessages(inbound(reply, phone, { context: { id: open } }), localMeta));
    if (grantConsent) {
      const replyTime = Date.parse(store.get('SELECT at FROM messages WHERE id = ?', reply).at) / 1000;
      store.ingest(metaMessages(envelope({ id: 'prompt-' + phone, from: localMeta.phone, to: phone,
        timestamp: String(replyTime + 30), type: 'text', text: { body: ownerConsentPrompt } }, true), localMeta));
      store.ingest(metaMessages(inbound('consent-' + phone, phone, {
        timestamp: String(replyTime + 60), context: { id: 'prompt-' + phone }, text: { body: 'SETUJU NHC: ' + clientName }
      }), localMeta));
    }
    store.review(id, {
      transaction, identity: { ...sampleReview(transaction, phone).identity, name: clientName, evidence: 'WhatsApp:' + reply },
      property: { name: 'Mudah sample', type: 'Land', location: 'Kundang', priceMyr: 150000 },
      details: { value: true, evidence: 'Verified test listing' }
    }, 'Operator QA');
    store.register(id, 'Operator QA', { clientId, evidence: 'Test register' });
    return id;
  }
  const sellCase = prospect(newPhone, '0005', 'WTS', 'want-to-sell-land-kundang', 'Faiz');
  const letCase = prospect(peer, '0006', 'WTL', 'want-to-let-land-kundang', 'Aina');
  const recipientFirst = '60000000903';
  store.ingest(metaMessages(inbound('prior-incoming', recipientFirst, { timestamp: '1797350200' }), localMeta));
  const inboundFirstCase = prospect(recipientFirst, '0007', 'WTS', 'want-to-sell-land-kundang', 'Uma', false);
  const waitingPhone = '60000000904';
  store.ingest(metaMessages(opening('waiting-outreach', listing, waitingPhone), localMeta));
  store.ingest(metaMessages(inbound('reaction-only', waitingPhone, { type: 'reaction' }), localMeta));
  syncOwnerRegistrations(store);
  const req = (path, cookie, body, site = origin) => new Promise((resolve, reject) => {
    const call = request(base + path, { method: body ? 'POST' : 'GET',
      headers: { Host: host, ...(cookie ? { Cookie: cookie } : {}), ...(body ? { Origin: site, 'Content-Type': 'application/json' } : {}) }
    }, async response => {
      try {
        const chunks = [];
        const headers = new Headers();
        for (const [key, values] of Object.entries(response.headersDistinct)) for (const value of values) headers.append(key, value);
        for await (const chunk of response) chunks.push(chunk);
        resolve(new Response(Buffer.concat(chunks), { status: response.statusCode, headers }));
      } catch (error) { reject(error); }
    });
    call.on('error', reject);
    call.end(body ? JSON.stringify(body) : undefined);
  });
  async function login(code, email, currentCookie, write = false) {
    const start = await req(write ? '/api/staff/contacts-permission' : '/api/staff/login', currentCookie, {});
    assert.equal(start.status, 200);
    const flow = start.headers.getSetCookie()[0];
    assert.match(flow, /HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    const auth = new URL((await start.json()).authorizationUrl);
    const scopes = auth.searchParams.get('scope').split(' ');
    assert.ok(scopes.includes('https://www.googleapis.com/auth/contacts' + (write ? '' : '.readonly')));
    googleCodes.set(code, { email, nonce: auth.searchParams.get('nonce'), scope: scopes.join(' ') });
    const callback = '/api/staff/google/callback?' + new URLSearchParams({ code, state: auth.searchParams.get('state') });
    const response = await req(callback, [flow.split(';')[0], currentCookie].filter(Boolean).join('; '));
    return { response, callback, cookie: response.headers.getSetCookie()[1]?.split(';')[0] };
  }
  for (const path of ['/api/overview', '/api/chats', '/api/data-tables', '/api/google-settings', '/api/google-calendar', '/api/message-image?id=example'])
    assert.equal((await req(path)).status, 401);
  assert.equal((await req('/api/staff/login', null, {}, 'https://other.invalid')).status, 403);
  const outsider = await login('outsider-1', 'outsider@gmail.com');
  assert.match(outsider.response.headers.get('location'), /staff=denied/);
  assert.equal(outsider.cookie, undefined);
  const [aina, iman] = await Promise.all([login('google-aina', 'aina@gmail.com'), login('google-iman', 'iman@gmail.com')]);
  assert.match(aina.response.headers.get('location'), /staff=connected/);
  assert.match(iman.response.headers.get('location'), /staff=connected/);
  assert.match((await req(aina.callback)).headers.get('location'), /staff=expired/);
  const [a, b] = await Promise.all([aina, iman].map(async ({ cookie }) => {
    const [p, calendar, settings, overview] = await Promise.all([
      req('/api/buyer-profile?phone=' + peer, cookie), req('/api/google-calendar', cookie),
      req('/api/google-settings', cookie), req('/api/overview', cookie)
    ]);
    return { p: await p.json(), calendar: (await calendar.json()).events, settings: await settings.json(), overview: await overview.json() };
  }));
  assert.equal(a.p.google.matches[0].name, 'Kenalan aina@gmail.com');
  assert.equal(b.p.google.matches[0].name, 'Kenalan iman@gmail.com');
  assert.equal(a.calendar[0].title, 'Acara aina@gmail.com');
  assert.equal(b.calendar[0].title, 'Acara iman@gmail.com');
  assert.equal(a.overview.operator, 'aina@gmail.com');
  assert.doesNotMatch(JSON.stringify(a), /iman@gmail\.com|refresh-|access-|secret-rekaan/);
  const tablePath = '/api/data-tables';
  const clientRows = await (await req(tablePath + '?table=contacts&q=Faiz', aina.cookie)).json();
  assert.deepEqual(clientRows.rows[0].slice(0, 3), ['0005', 'Faiz', newPhone]);
  const cases = await (await req(tablePath + '?table=cases&q=Kundang', aina.cookie)).json();
  assert.equal(cases.table, 'cases');
  assert.equal(cases.rows.length, 3);
  assert.ok(cases.columns.some(column => column.label === 'Property type'));
  const ascending = await (await req(tablePath + '?table=cases&q=Kundang&sort=1&dir=asc', aina.cookie)).json();
  const descending = await (await req(tablePath + '?table=cases&q=Kundang&sort=1&dir=desc', aina.cookie)).json();
  const caseIds = cases.rows.map(row => row[0]).sort();
  assert.deepEqual(ascending.rows.map(row => row[0]), caseIds);
  assert.deepEqual(descending.rows.map(row => row[0]), caseIds.toReversed());
  assert.equal(descending.direction, 'desc');
  const invalidSort = await (await req(tablePath + '?table=cases&q=Kundang&sort=999&dir=desc', aina.cookie)).json();
  assert.equal(invalidSort.sort, null);
  assert.deepEqual(invalidSort.rows, cases.rows);
  const leads = await (await req(tablePath, aina.cookie)).json();
  assert.equal(leads.table, 'leads');
  assert.deepEqual(leads.tables.filter(table => table.category).map(table => table.title), ['Owner', 'Leads', 'Listing']);
  assert.ok(leads.rows.some(row => row[0] === sellCase && row[8] === 'Feedback received'));
  assert.ok(leads.rows.some(row => row[3] === waitingPhone && row[8] === 'Waiting for reply'));
  const owners = await (await req(tablePath + '?table=owner&q=Faiz', aina.cookie)).json();
  assert.equal(owners.total, 1);
  assert.deepEqual(owners.columns.slice(0, 2).map(column => column.label), ['Client ID', 'Stage']);
  assert.deepEqual(owners.rows[0].slice(0, 4), ['0005', 'Stage 1', 'Faiz', newPhone]);
  assert.equal(owners.columns[4].label, 'Google Drive');
  assert.equal(owners.rows[0][4], null);
  assert.ok(!owners.columns.some(column => column.label === 'Approval message ID'));
  assert.ok(!owners.columns.some(column => column.label === 'Feedback message ID'));
  const ownerCell = (table, label) => table.rows[0][table.columns.findIndex(column => column.label === label)];
  const listings = await (await req(tablePath + '?table=listing', aina.cookie)).json();
  assert.equal(listings.total, 1);
  assert.equal(listings.rows[0][0], '99000001');
  assert.equal(listings.rows[0][6], 4);
  assert.deepEqual(listings.rows[0].slice(8), [null, null]);
  const lookupPhone = '60000000910';
  const lookupLink = 'https://www.mudah.my/apartment-for-rent-in-kundang-99000002.htm';
  store.ingest(metaMessages(opening('listing-url-only', lookupLink, lookupPhone), localMeta));
  const lookupCase = store.get('SELECT id FROM cases WHERE opening = ?', 'listing-url-only');
  const listingPath = tablePath + '?table=listing&q=99000002';
  const fromUrl = await (await req(listingPath, aina.cookie)).json();
  assert.deepEqual(fromUrl.rows[0], ['99000002', 'apartment for rent in kundang', 'Apartment', 'kundang', 'WTL',
    null, 1, lookupLink, null, null]);
  const beforeReview = await (await req('/api/chat?phone=' + lookupPhone, aina.cookie)).json();
  assert.equal(beforeReview.cases[0].propertyLabel, 'Apartment For Rent In Kundang');
  store.ingest(metaMessages(inbound('listing-owner-confirmed', lookupPhone, { context: { id: 'listing-url-only' } }), localMeta));
  store.review(lookupCase.id, {
    identity: { name: 'Nora', phone: lookupPhone, role: 'Owner', evidence: 'WhatsApp:listing-owner-confirmed' },
    transaction: 'WTL', property: { name: 'Kundang Unit', type: 'Condominium', location: 'Kundang Jaya', priceMyr: 1200 }
  }, 'Operator QA');
  const fromCase = await (await req(listingPath, aina.cookie)).json();
  assert.deepEqual(fromCase.rows[0], ['99000002', 'Kundang Unit', 'Condominium', 'Kundang Jaya', 'WTL',
    1200, 1, lookupLink, 'Nora', lookupPhone]);
  const afterReview = await (await req('/api/chat?phone=' + lookupPhone, aina.cookie)).json();
  assert.equal(afterReview.cases[0].propertyLabel, 'Kundang Unit');
  const noConsent = await (await req('/api/buyer-profile?phone=' + lookupPhone, aina.cookie)).json();
  assert.equal(noConsent.prospects[0].consent, 'pending');
  assert.equal(noConsent.prospects[0].contactName, null);
  syncOwnerRegistrations(store);
  const pendingOwner = await (await req(tablePath + '?table=owner&q=' + lookupPhone, aina.cookie)).json();
  assert.equal(ownerCell(pendingOwner, 'Status'), 'Awaiting positive reply');
  assert.equal(ownerCell(pendingOwner, 'Stage'), null);
  const earlierChat = await (await req(tablePath + '?table=owner&q=' + recipientFirst, aina.cookie)).json();
  assert.equal(ownerCell(earlierChat, 'Status'), 'Awaiting positive reply');
  const lookupReplyTime = Date.parse(store.get('SELECT at FROM messages WHERE id = ?', 'listing-owner-confirmed').at) / 1000;
  store.ingest(metaMessages(envelope({ id: 'lookup-consent-prompt', from: localMeta.phone, to: lookupPhone,
    timestamp: String(lookupReplyTime + 30), type: 'text', text: { body: ownerConsentPrompt } }, true), localMeta));
  store.ingest(metaMessages(inbound('lookup-consent', lookupPhone, {
    timestamp: String(lookupReplyTime + 60), context: { id: 'lookup-consent-prompt' }, text: { body: 'SETUJU NHC: Nora' }
  }), localMeta));
  syncOwnerRegistrations(store);
  const waitingForId = await (await req(tablePath + '?table=owner&q=' + lookupPhone, aina.cookie)).json();
  assert.equal(ownerCell(waitingForId, 'Status'), 'Awaiting Client ID');
  const messages = await (await req(tablePath + '?table=messages&q=feedback-', aina.cookie)).json();
  assert.equal(messages.rows.length, 3);
  assert.ok(messages.rows.every(row => row[3] === 'Incoming'));
  assert.equal((await req(tablePath + '?table=settings', aina.cookie)).status, 404);
  assert.equal((await req(tablePath + '?table=staff_sessions', aina.cookie)).status, 404);
  assert.equal((await req(tablePath + '?table=contacts', aina.cookie, {})).status, 405);
  assert.equal((await req('/api/actions/google-configure', aina.cookie, {})).status, 403);
  const switchAccount = await login('google-iman', 'iman@gmail.com', aina.cookie);
  assert.match(switchAccount.response.headers.get('location'), /staff=different/);
  const createPath = '/api/actions/google-contact-create';
  const input = { phone: newPhone, caseId: sellCase, name: sellName };
  assert.equal((await req(createPath, null, input)).status, 401);
  assert.equal((await req('/api/staff/contacts-permission', null, {})).status, 401);
  assert.equal((await req(createPath, aina.cookie, input)).status, 400);
  assert.equal(staffInstance.autoSaveAccount(), null);
  const updated = await login('google-aina-write', 'aina@gmail.com', aina.cookie, true);
  assert.match(updated.response.headers.get('location'), /staff=connected/);
  const settings = await (await req('/api/google-settings', updated.cookie)).json();
  assert.equal(settings.contactsWrite, true);
  assert.equal(settings.contacts, true);
  assert.equal(settings.calendar, true);
  assert.equal(settings.contactsAutoSave, true);
  assert.equal(staffInstance.autoSaveAccount().subject, 'aina');
  const list = await (await req('/api/chats?feedback=received', updated.cookie)).json();
  assert.deepEqual(new Set(list.rows.map(row => row.phone)), new Set([peer, newPhone, lookupPhone, recipientFirst]));
  assert.equal(list.rows.find(row => row.phone === newPhone).savedContactLabel, null);
  const waiting = await (await req('/api/buyer-profile?phone=' + waitingPhone, updated.cookie)).json();
  assert.equal(waiting.prospects[0].feedbackAt, null);
  assert.equal(waiting.prospects[0].contactName, null);
  const sell = await (await req('/api/buyer-profile?phone=' + newPhone, updated.cookie)).json();
  assert.equal(sell.prospects[0].contactName, sellName);
  assert.ok(sell.prospects[0].feedbackAt);
  assert.equal(a.p.prospects[0].contactName, 'PO WTL 2026/12 Land Kundang Aina - 0006');
  assert.equal((await req(createPath, updated.cookie, input, 'https://other.invalid')).status, 403);
  assert.equal((await req(createPath, updated.cookie, { ...input, phone: '60000000902' })).status, 400);
  assert.equal((await req(createPath, updated.cookie, { ...input, phone: recipientFirst, caseId: inboundFirstCase })).status, 400);
  assert.equal((await req(createPath, updated.cookie, { ...input, name: 'Different name' })).status, 400);
  assert.equal((await (await req(createPath, updated.cookie,
    { phone: peer, caseId: letCase, name: a.p.prospects[0].contactName })).json()).state, 'existing');
  const outcomes = await Promise.all([req(createPath, updated.cookie, input), req(createPath, updated.cookie, input)]);
  assert.deepEqual((await Promise.all(outcomes.map(result => result.json()))).map(result => result.state).sort(), ['created', 'existing']);
  const rawLink = 'https://drive.google.com/drive/folders/fixture-0005';
  store.run('INSERT INTO settings VALUES (?, ?)', 'owner-drive:aina:' + sellCase, JSON.stringify({ link: rawLink }));
  store.run('INSERT INTO owner_raw_checks VALUES (?, ?, ?, ?, ?)', '0005', rawLink, 1, 0, Date.now());
  const archivedOwner = await (await req(tablePath + '?table=owner&q=0005', updated.cookie)).json();
  assert.deepEqual(archivedOwner.rows[0].slice(0, 7), ['0005', 'Stage 1', 'Faiz', newPhone, rawLink, 1, 0]);
  const stage2 = JSON.stringify({ state: 'review', folder: 'https://drive.google.com/drive/folders/fixture-stage2' });
  store.run('INSERT INTO settings VALUES (?, ?)', 'owner-stage2:aina:' + sellCase, stage2);
  store.run('INSERT INTO settings VALUES (?, ?)', 'owner-stage2:iman:' + letCase, stage2);
  const contentOwners = await (await req(tablePath + '?table=owner&q=Stage%202', iman.cookie)).json();
  assert.equal(contentOwners.total, 1);
  assert.deepEqual(contentOwners.rows[0].slice(0, 2), ['0005', 'Stage 2']);
  const otherOwner = await (await req(tablePath + '?table=owner&q=0006', updated.cookie)).json();
  assert.equal(ownerCell(otherOwner, 'Google Drive'), null);
  assert.equal(ownerCell(otherOwner, 'Stage'), 'Stage 1');
  const savedChats = await (await req('/api/chats?feedback=received', updated.cookie)).json();
  assert.equal(savedChats.rows.find(row => row.phone === newPhone).savedContactLabel, '0005 Faiz');
  assert.equal(savedChats.rows.find(row => row.phone === peer).savedContactLabel, '0006 Aina');
  const savedThread = await (await req('/api/chat?phone=' + newPhone, updated.cookie)).json();
  assert.equal(savedThread.savedContactName, store.get('SELECT name FROM contacts WHERE phone = ?', newPhone).name);
  const googleThreadName = await (await req('/api/chat-contact-name?phone=' + newPhone, updated.cookie)).json();
  assert.equal(googleThreadName.name, sellName);
  const byClientId = await (await req('/api/chats?q=0005', updated.cookie)).json();
  assert.deepEqual(byClientId.rows.map(row => row.phone), [newPhone]);
  assert.equal(createdContacts.length, 1);
  assert.equal((await req(createPath, iman.cookie, input)).status, 400);
  const automaticCase = prospect(autoPhone, '0008', 'WTS', 'land-for-sale-kundang', 'Mira');
  const uncertainCase = prospect(uncertainPhone, '0009', 'WTS', 'land-for-sale-kundang', 'Nisa');
  await savePendingContacts(store, staffInstance);
  assert.equal(automaticContactStatus(store, 'aina', automaticCase), 'created');
  assert.equal(automaticContactStatus(store, 'aina', sellCase), 'created');
  assert.equal(automaticContactStatus(store, 'aina', uncertainCase), 'uncertain');
  assert.equal(automaticContactStatus(store, 'iman', automaticCase), undefined);
  const uncertainChats = await (await req('/api/chats?q=' + uncertainPhone, updated.cookie)).json();
  assert.equal(uncertainChats.rows.find(row => row.phone === uncertainPhone).savedContactLabel, null);
  const syncPath = tablePath + '?table=prospect_contact_sync';
  assert.equal((await (await req(syncPath, updated.cookie)).json()).total, 4);
  assert.equal((await (await req(syncPath, iman.cookie)).json()).total, 0);
  assert.equal(createdContacts.length, 2);
  assert.equal(uncertainWrites, 1);
  store.run('UPDATE prospect_contact_sync SET retry_at = 0 WHERE case_id = ?', uncertainCase);
  await savePendingContacts(store, staffInstance);
  assert.equal(uncertainWrites, 1);
  assert.equal(createdContacts.length, 2);
  const autoProfile = await (await req('/api/buyer-profile?phone=' + autoPhone, updated.cookie)).json();
  assert.equal(autoProfile.prospects[0].autoSave, 'created');
  assert.equal(autoProfile.prospects[0].consent, 'granted');
  assert.equal(autoProfile.prospects[0].ownerRegistered, true);
  const consentTime = Date.parse(store.get('SELECT at FROM messages WHERE id = ?', 'consent-' + autoPhone).at) / 1000;
  store.ingest(metaMessages(inbound('owner-withdrawal', autoPhone, {
    timestamp: String(consentTime + 60), type: 'text', text: { body: 'TARIK BALIK NHC' }
  }), localMeta));
  await savePendingContacts(store, staffInstance);
  const withdrawn = await (await req(tablePath + '?table=owner&q=' + autoPhone, updated.cookie)).json();
  assert.equal(ownerCell(withdrawn, 'Status'), 'Approval withdrawn');
  const renamePath = '/api/actions/google-contact-rename';
  const rename = { phone: newPhone, contactId: 'generated-' + newPhone, previousName: sellName, name: 'Faiz Kundang' };
  assert.equal((await req(renamePath, iman.cookie, rename)).status, 400);
  assert.equal((await req(renamePath, updated.cookie, { ...rename, phone: peer })).status, 400);
  assert.equal((await req(renamePath, updated.cookie, { ...rename, previousName: 'Stale name' })).status, 400);
  assert.equal((await req(renamePath, updated.cookie, rename)).status, 200);
  const renamedProfile = await (await req('/api/buyer-profile?phone=' + newPhone, updated.cookie)).json();
  assert.equal(renamedProfile.google.matches[0].name, 'Faiz Kundang');
  assert.equal((await (await req('/api/buyer-profile?phone=' + autoPhone, updated.cookie)).json()).prospects[0].contactName, null);
  await req('/api/actions/google-contacts-disconnect', updated.cookie, {});
  assert.equal(staffInstance.autoSaveAccount(), null);
  assert.equal((await (await req('/api/google-settings', updated.cookie)).json()).contacts, false);
  assert.equal((await (await req('/api/google-settings', iman.cookie)).json()).contacts, true);
  await req('/api/staff/logout', updated.cookie, {});
  assert.equal((await req('/api/overview', updated.cookie)).status, 401);
  assert.equal((await req('/api/overview', iman.cookie)).status, 200);
});

test('Inbox displays and finds stored WhatsApp button and list replies', async t => {
  const { store, base } = await setup(t);
  const button = metaMessages(inbound('approval-button', peer, {
    type: 'interactive', context: { id: 'unavailable-prompt' },
    interactive: { type: 'button_reply', button_reply: { id: 'approve', title: 'Approved' } }
  }), localMeta)[0];
  const choice = metaMessages(inbound('list-choice', peer, {
    type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'rent', title: 'Monthly rent' } }
  }), localMeta)[0];
  assert.equal(button.body, 'Approved');
  assert.equal(choice.body, 'Monthly rent');
  const quickReply = metaMessages(inbound('template-button', peer, {
    type: 'button', button: { text: 'Pending', payload: 'template-pending' }
  }), localMeta)[0];
  assert.equal(quickReply.body, 'Pending');
  store.ingest([{ ...button, body: '' }, choice, quickReply]);
  const chat = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  const approval = chat.rows.find(row => row.id === button.id);
  assert.equal(approval.body, 'Approved');
  assert.equal(approval.replyTo, 'unavailable-prompt');
  assert.equal(approval.caseId, null);
  const found = await (await fetch(base + '/api/chats?q=approved')).json();
  assert.ok(found.rows.some(row => row.phone === peer));
  const messages = await (await fetch(base + '/api/messages?q=approved')).json();
  assert.equal(messages.rows[0].body, 'Approved');
});

test('chat memaparkan sejarah dan menghantar balasan manual sekali sahaja', async t => {
  const attempts = [];
  const { store, base, post } = await setup(t, async input => {
    attempts.push(input);
    return { state: 'accepted', id: 'wamid.demo-out' };
  });
  const timestamp = String(Math.floor(Date.now() / 1000) - 10);
  store.ingest(metaMessages(inbound('recent-in', peer, { timestamp }), localMeta));
  const chats = await (await fetch(base + '/api/chats?q=' + encodeURIComponent('+' + peer))).json();
  assert.equal(chats.rows[0].phone, peer);
  assert.equal(attempts.length, 0);
  const input = { requestId: randomUUID(), phone: peer, body: 'Terima kasih atas mesej anda.', replyTo: 'recent-in' };
  const [first, second] = await Promise.all([post('reply', input), post('reply', input)]);
  const results = await Promise.all([first.json(), second.json()]);
  assert.ok(results.some(item => item.state === 'accepted'));
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].replyTo, 'recent-in');
  const conversation = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  assert.deepEqual(conversation.rows.map(row => row.source), ['messages', 'nhc_manual_reply']);
  assert.equal(conversation.rows[1].body, input.body);
  assert.equal(conversation.reason, null);
  assert.equal((await post('reply', { ...input, body: 'Teks lain untuk ID yang sama' })).status, 400);
});

test('muat turun kolaj membuat satu ZIP dan menyekat gambar daripada perbualan lain', async t => {
  const { store, base } = await setup(t);
  const other = '60000000102';
  for (const [id, phone] of [['gambar-a', peer], ['gambar-b', peer], ['gambar-lain', other]]) {
    store.ingest(metaMessages(image(id, phone, null), localMeta));
  }
  const path = base + '/api/chat-photos.zip?';
  const params = new URLSearchParams([['phone', peer], ['id', 'gambar-a'], ['id', 'gambar-b']]);
  const response = await fetch(path + params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.match(response.headers.get('content-disposition'), /attachment; filename="photos-album-/);
  const zip = Buffer.from(await response.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2);
  const firstFileOffset = 30 + zip.readUInt16LE(26);
  assert.deepEqual(zip.subarray(firstFileOffset, firstFileOffset + png.length), png);
  assert.equal((await (await fetch(base + '/api/chat?phone=' + peer)).json()).hasPhotos, true);
  assert.equal((await fetch(path + new URLSearchParams({ phone: peer, id: 'gambar-lain' }))).status, 400);
  assert.equal((await fetch(path + params, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
});

test('chat menyekat balasan tamat tempoh dan merekodkan keputusan sambungan tidak pasti', async t => {
  let attempts = 0;
  const { store, base, post } = await setup(t, async () => { attempts++; throw Error('network'); });
  const timestampAt = ms => String(Math.floor((Date.now() - ms) / 1000));
  store.ingest(metaMessages(inbound('old', peer, { timestamp: timestampAt(25 * 3600000) }), localMeta));
  const expired = await post('reply', { requestId: randomUUID(), phone: peer, body: 'Balasan ujian' });
  assert.equal(expired.status, 400);
  assert.equal(attempts, 0);
  store.ingest(metaMessages(inbound('fresh', peer, { timestamp: timestampAt(10000) }), localMeta));
  const message = { requestId: randomUUID(), phone: peer, body: 'Balasan ujian' };
  assert.equal((await (await post('reply', message)).json()).state, 'unknown');
  assert.equal((await (await post('reply', message)).json()).state, 'unknown');
  assert.equal(attempts, 1);
  const thread = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  assert.equal(thread.rows.at(-1).state, 'unknown');
  const caseId = store.openCase('fresh', listing, 'QA', 'Padanan ujian');
  store.review(caseId, { status: 'Do Not Contact', statusEvidence: 'Permintaan ujian' }, 'QA');
  assert.equal((await post('reply', { ...message, requestId: randomUUID() })).status, 400);
  assert.equal(attempts, 1);
});

test('penghantar manual mengikat nombor 5057 dan konteks balasan Graph API', async () => {
  const send = manualSender({ mode: 'production', meta: { phoneId: '5057' } }, {
    META_ACCESS_TOKEN: 'demo-token', META_GRAPH_VERSION: 'v24.0'
  }, async (url, init) => {
    assert.equal(url, 'https://graph.facebook.com/v24.0/5057/messages');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), { messaging_product: 'whatsapp', recipient_type: 'individual', to: peer,
      type: 'text', text: { body: 'Hai', preview_url: false }, context: { message_id: 'wamid.demo-in' } });
    return Response.json({ messages: [{ id: 'wamid.demo-out' }] });
  });
  assert.deepEqual(await send({ phone: peer, body: 'Hai', replyTo: 'wamid.demo-in' }), { state: 'accepted', id: 'wamid.demo-out' });
});

test('ralat akses akaun pemesejan Meta menunjukkan tindakan pembetulan', async () => {
  const send = manualSender({ mode: 'production', meta: { phoneId: '5057' } }, {
    META_ACCESS_TOKEN: 'demo-token', META_GRAPH_VERSION: 'v24.0'
  }, async () => Response.json({ error: {
    code: 10, message: '(#10) Viewer cannot access the provided Paid Message Account 12345'
  } }, { status: 400 }));
  const result = await send({ phone: peer, body: 'Hai' });
  assert.equal(result.state, 'rejected');
  assert.match(result.error, /Messaging account dan WhatsApp account untuk 5057/);
  assert.doesNotMatch(result.error, /12345/);
});

test('lampiran dihantar melalui Media API dan direkod sekali dalam chat', async t => {
  let uploads = 0;
  const delivered = [];
  const send = manualSender({ mode: 'production', meta: { phoneId: '5057' } }, {
    META_ACCESS_TOKEN: 'demo-token', META_GRAPH_VERSION: 'v24.0'
  }, async (url, init) => {
    if (url.endsWith('/media')) {
      assert.equal(init.body.get('messaging_product'), 'whatsapp');
      assert.equal(init.body.get('file').type, 'image/png');
      assert.deepEqual(Buffer.from(await init.body.get('file').arrayBuffer()), png);
      return Response.json({ id: String(++uploads) });
    }
    delivered.push(JSON.parse(init.body));
    return Response.json({ messages: [{ id: 'wamid.photo-' + delivered.length }] });
  });
  const { store, base, post } = await setup(t, send);
  store.ingest(metaMessages(inbound('image-reply', peer, { timestamp: String(Math.floor(Date.now() / 1000) - 1) }), localMeta));
  const payload = { requestId: randomUUID(), phone: peer, body: 'Gambar unit', image: png.toString('base64'), replyTo: 'image-reply' };
  const first = await post('reply-image', payload);
  assert.equal((await first.json()).state, 'accepted');
  const repeated = await post('reply-image', payload);
  assert.equal((await repeated.json()).previous, true);
  const invalid = await post('reply-image', { ...payload, requestId: randomUUID(), image: Buffer.from('invalid').toString('base64') });
  assert.equal(invalid.status, 400);
  const second = await post('reply-image', { ...payload, requestId: randomUUID(), body: '', replyTo: '' });
  assert.equal((await second.json()).state, 'accepted');
  assert.equal(uploads, 2);
  assert.deepEqual(delivered.map(message => [message.type, message.image, message.context]), [
    ['image', { id: '1', caption: 'Gambar unit' }, { message_id: 'image-reply' }], ['image', { id: '2' }, undefined]
  ]);
  const chat = await (await fetch(base + '/api/chat?phone=' + peer)).json();
  assert.equal(chat.rows.filter(message => message.hasImage && message.source === 'nhc_manual_reply').length, 2);
  assert.equal((await fetch(base + '/api/message-image?id=wamid.photo-1')).headers.get('content-type'), 'image/png');
});

test('profil chat menggunakan nama WhatsApp yang sepadan dan memadankan Google Contacts baca sahaja', async t => {
  let pages = 0;
  const scope = 'https://www.googleapis.com/auth/contacts.readonly';
  const contacts = store => chatContacts(store, {
    GOOGLE_CONTACTS_CLIENT_ID: 'client-rekaan', GOOGLE_CONTACTS_CLIENT_SECRET: 'secret-rekaan'
  }, async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const type = init.body.get('grant_type');
      if (type === 'authorization_code') {
        assert.ok(init.body.get('code_verifier'));
        return Response.json({ access_token: 'access-rekaan', refresh_token: 'refresh-rekaan', scope });
      }
      assert.equal(type, 'refresh_token');
      return Response.json({ access_token: 'access-rekaan', expires_in: 3600 });
    }
    assert.match(url, /^https:\/\/people.googleapis.com\/v1\/people\/me\/connections\?/);
    assert.equal(init.headers.Authorization, 'Bearer access-rekaan');
    pages++;
    if (!new URL(url).searchParams.has('pageToken')) return Response.json({ nextPageToken: 'next', connections: [
      { resourceName: 'people/c1', names: [{ displayName: 'Kenalan Rekaan' }], phoneNumbers: [{ value: '+60 ' + peer.slice(2) }] },
      { resourceName: 'people/c9', names: [{ displayName: 'Nombor Lain' }], phoneNumbers: [{ value: peer.slice(0, -1) + '9' }] }
    ] });
    return Response.json({ connections: [{ resourceName: 'people/c2', phoneNumbers: [{ canonicalForm: '+' + peer }] }] });
  });
  const { store, base, post } = await setup(t, undefined, contacts);
  const payload = inbound();
  payload.entry[0].changes[0].value.contacts = [
    { wa_id: '60000000102', profile: { name: 'Nama salah' } },
    { wa_id: peer, profile: { name: 'Nama WhatsApp Rekaan' } }
  ];
  store.ingest(metaMessages(payload, localMeta));
  const profile = base + '/api/buyer-profile?phone=' + peer;
  assert.equal((await (await fetch(profile)).json()).whatsappName, 'Nama WhatsApp Rekaan');
  const start = await post('google-contacts-start', { phone: peer });
  const authorization = new URL((await start.json()).authorizationUrl);
  assert.equal(authorization.searchParams.get('scope'), scope);
  const callback = base + '/api/google-contacts/callback?code=demo&state=';
  assert.equal((await fetch(callback + 'incorrect', { redirect: 'manual' })).status, 400);
  const result = await fetch(callback + authorization.searchParams.get('state'), { redirect: 'manual' });
  assert.match(result.headers.get('location'), /contacts=connected/);
  const buyer = await (await fetch(profile)).json();
  assert.equal(buyer.google.state, 'connected');
  assert.deepEqual(buyer.google.matches.map(person => person.id), ['c1', 'c2']);
  assert.equal(pages, 2);
  assert.doesNotMatch(JSON.stringify(buyer), /refresh-rekaan|access-rekaan|secret-rekaan/);
  await post('google-contacts-disconnect', {});
  assert.deepEqual((await (await fetch(profile)).json()).google, { state: 'disconnected', matches: [] });
});

test('tetapan Google menyimpan klien dan melaporkan kebenaran Contacts serta Calendar secara berasingan', async t => {
  const contactsScope = 'https://www.googleapis.com/auth/contacts.readonly';
  const calendarScope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
  let refreshes = 0;
  const factory = store => chatContacts(store, {}, async (uri, options) => {
    const url = new URL(uri);
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal(options.body.get('client_secret'), 'secret-rekaan');
      if (options.body.get('grant_type') === 'refresh_token') {
        refreshes++;
        return Response.json({ access_token: 'access-rekaan', expires_in: 3600 });
      }
      const scope = options.body.get('code') === 'contacts-sahaja' ? contactsScope : [contactsScope, calendarScope].join(' ');
      return Response.json({ access_token: 'access-rekaan', refresh_token: 'refresh-rekaan', expires_in: 1, scope });
    }
    if (url.hostname === 'openidconnect.googleapis.com')
      return Response.json({ email: 'operator@example.invalid', email_verified: true });
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    assert.equal(url.searchParams.get('timeZone'), 'Asia/Kuala_Lumpur');
    assert.equal(options.method, undefined);
    return Response.json({ items: [{ summary: 'Temujanji rekaan', start: { date: '2026-12-19' } }] });
  });
  const { base, post } = await setup(t, undefined, factory);
  const status = async () => (await fetch(base + '/api/google-settings')).json();
  assert.equal((await status()).configured, false);
  assert.equal((await post('google-configure', { clientId: 'demo.apps.googleusercontent.com', clientSecret: 'secret-rekaan' })).status, 200);
  const finish = async code => {
    const start = await (await post('google-start', {})).json();
    const auth = new URL(start.authorizationUrl);
    assert.ok(auth.searchParams.get('scope').includes(calendarScope));
    const result = await fetch(base + '/api/google-contacts/callback?' + new URLSearchParams({
      state: auth.searchParams.get('state'), code
    }), { redirect: 'manual' });
    assert.equal(result.headers.get('location'), '/#tetapan?google=connected');
  };
  await finish('contacts-sahaja');
  assert.equal((await status()).contacts, true);
  assert.equal((await status()).calendar, false);
  assert.equal((await fetch(base + '/api/google-calendar')).status, 400);
  await finish('kedua-duanya');
  const connected = await status();
  assert.equal(connected.calendar, true);
  assert.equal(connected.email, 'operator@example.invalid');
  assert.doesNotMatch(JSON.stringify(connected), /secret-rekaan|access-rekaan|refresh-rekaan/);
  const agenda = await (await fetch(base + '/api/google-calendar')).json();
  assert.deepEqual(agenda.events, [{ title: 'Temujanji rekaan', start: '2026-12-19', allDay: true }]);
  assert.equal(refreshes, 1);
  await post('google-contacts-disconnect', {});
  assert.equal((await status()).calendar, false);
  assert.equal((await status()).configured, true);
});
