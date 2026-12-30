import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inbound, opening } from '../fixtures/scenario.js';
import { localMeta } from '../src/config.js';
import { metaMessages } from '../src/meta.js';
import { ownerConsent } from '../src/owner-consent.js';
import { mudahListingSnapshot, mudahUrlFields } from '../src/mudah-url.js';
import { automaticContactStatus, savePendingContacts } from '../src/contact-auto-save.js';
import { stage1MudahBrowser } from '../src/stage1-mudah-browser.js';
import { contactProspects, pendingContactProspects, syncOwnerRegistrations } from '../src/prospects.js';
import { Store } from '../src/store.js';

const text = (id, source, body, fields = {}, quoted = null) => ({
  id, data: JSON.stringify({ type: 'text', source, body, ...fields }), quoted: quoted?.data ?? null
});
const reply = (id, body, fields, quoted) => text(id, 'messages', body, fields, quoted);
const offer = text('outreach', 'smb_message_echoes', 'Boleh saya bantu marketkan rumah untuk dapatkan tenant?');
const photoQuestion = text('photo', 'nhc_manual_reply', 'Boleh kami guna gambar rumah ini untuk iklan?');
const evaluate = messages => ownerConsent({ all: () => messages }, { id: 'case', phone: '60160000000' }, {});

test('owner listing treats a positive reply about finding a tenant as approval', () => {
  const availability = reply('available', 'wsalam ye masih available');
  assert.equal(evaluate([offer, availability]).state, 'pending');
  const intent = reply('owner-intent', 'saya nak cari tenant', { profileName: 'Aina Hakim' });
  assert.deepEqual(evaluate([offer, availability, intent]),
    { state: 'granted', messageId: 'owner-intent', profileName: 'Aina Hakim' });
  const details = reply('owner-details', 'Saya pemilik. Sewa RM1700.');
  assert.equal(evaluate([offer, details]).messageId, 'owner-details');
  assert.equal(evaluate([offer, reply('uncertain', 'Sewa RM1700.')]).state, 'pending');
  assert.deepEqual(mudahUrlFields('https://www.mudah.my/for-rent-tingkat-bawah-kedai-sewa-parit-buntar-perak-115930616.htm'),
    { title: 'for rent tingkat bawah kedai sewa parit buntar perak', transaction: 'WTL', propertyType: 'Shop lot', area: 'Parit Buntar' });
});

test('button approval follows its quoted request and an opt-out stops new saves', () => {
  const button = parent => reply('button', '', { type: 'interactive', context: parent.id,
    original: { type: 'interactive', interactive: { button_reply: { title: 'Approved' } } } }, parent);
  assert.equal(evaluate([offer, photoQuestion, button(photoQuestion)]).state, 'pending');
  assert.equal(evaluate([offer, button(offer)]).state, 'granted');
  assert.equal(evaluate([offer, button(offer), reply('withdraw', 'Saya tak setuju NHC simpan nombor saya')]).state, 'declined');
  assert.equal(evaluate([offer, reply('conditional', 'Kalau dapat deposit yang saya mahu, saya nak cari tenant')]).state, 'pending');
});

test('a photo caption outreach can be followed by an owner invitation and listing details', () => {
  const imageOffer = text('photo-offer', 'smb_message_echoes',
    'Boleh saya bantu marketkan rumah untuk dapatkan buyer?', { type: 'image' });
  const invitation = reply('owner-invite', 'If you have a buyer, please let me know about my house.');
  const details = reply('owner-details', 'Location:\n* Simpang Ampat, Penang\nSelling price RM620K', { profileName: 'Aina' });
  assert.equal(evaluate([imageOffer, details]).state, 'pending');
  assert.deepEqual(evaluate([imageOffer, invitation, details]), {
    state: 'granted', messageId: 'owner-details', profileName: 'Aina',
    propertyArea: 'Simpang Ampat', propertyTransaction: 'WTS'
  });
  assert.equal(evaluate([imageOffer, invitation, reply('withdraw', 'Jangan hubungi lagi'), details]).state, 'declined');
});

test('production allocates one client ID per approved owner starting at 0005', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-client-id-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const addProspect = (phone, listingId, name, delay, answer = 'saya nak cari tenant') => {
    const open = 'open-' + listingId;
    const timestamp = 1797350340 + delay;
    store.ingest(metaMessages(opening(open, 'https://www.mudah.my/for-rent-kedai-sewa-parit-buntar-perak-' + listingId + '.htm',
      phone, timestamp), localMeta));
    const payload = inbound('reply-' + listingId, phone, { timestamp: String(timestamp + 60), context: { id: open }, text: { body: answer } });
    payload.entry[0].changes[0].value.contacts = [{ wa_id: phone, profile: { name } }];
    store.ingest(metaMessages(payload, localMeta));
  };
  const first = '60160000005';
  const second = '60160000006';
  addProspect(first, '99000101', 'Aina Hakim', 0);
  addProspect(first, '99000102', 'Aina Hakim', 120);
  addProspect(second, '99000103', 'Faiz Aman', 240);
  addProspect('60160000007', '99000104', 'Nora Amin', 360, 'masih available');
  syncOwnerRegistrations(store);
  syncOwnerRegistrations(store);
  const clients = store.all('SELECT id, phone FROM contacts ORDER BY id');
  assert.deepEqual(clients.map(({ id, phone }) => [id, phone]), [['0005', first], ['0006', second]]);
  assert.deepEqual(contactProspects(store, first).map(item => item.contactName),
    ['PO WTL 2026/12 Shop lot Parit Buntar Aina Hakim - 0005', 'PO WTL 2026/12 Shop lot Parit Buntar Aina Hakim - 0005']);
  assert.equal(store.get("SELECT count(*) AS count FROM audit WHERE action='allocate-client-id'").count, 2);
});

test('reviewed WhatsApp username history registers against a verified phone echo', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-restored-owner-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const phone = '60160000005';
  const username = '@testowner';
  const listing = 'https://www.mudah.my/bungalow-for-sale-99000101.htm';
  const first = '01234567890123456789';
  const approval = '0123456789012345678A';
  const echo = '0123456789012345678B';
  const echoId = 'wamid.' + Buffer.from(echo + '\0').toString('base64');
  store.importWhatsAppHistory(username, 'Test Owner', [
    { id: first, at: '2026-12-01T05:00:00.000Z', direction: 'in', body: 'Masih ada.' },
    { id: approval, at: '2026-12-01T06:00:00.000Z', direction: 'in', body: 'Boleh' },
    { id: echo, at: '2026-12-02T05:00:00.000Z', direction: 'out', body: 'Terima kasih.' }
  ]);
  store.run('INSERT INTO settings VALUES (?, ?)', 'restored-chat-listing:' + username, listing);
  syncOwnerRegistrations(store);
  assert.equal(store.get('SELECT count(*) AS n FROM contacts').n, 0);

  const input = { username, verifiedEcho: echoId, opening: 'wa-history:' + first, approval: 'wa-history:' + approval,
    transaction: 'WTS', type: 'Bungalow', name: 'Bungalow for sale', area: 'Ipoh', owner: 'Test Owner' };
  assert.throws(() => store.openRestoredOwnerCase(phone, input, 'QA'), /does not match/);
  store.ingest([{ id: echoId, source: 'smb_message_echoes', phone, type: 'text', body: 'Terima kasih.',
    at: '2026-12-02T05:00:00.000Z' }]);
  const id = store.openRestoredOwnerCase(phone, input, 'QA');
  assert.equal(store.openRestoredOwnerCase(phone, input, 'QA'), id);
  syncOwnerRegistrations(store);
  assert.equal(contactProspects(store, phone)[0].contactName, 'PO Sell 2026/12 Bungalow Ipoh Test Owner - 0005');
  assert.equal(store.get('SELECT name FROM owner_prospect_registrations WHERE case_id = ?', id).name, 'Test Owner');
});

test('staff can register an approved conversation with a Mudah link supplied in the form', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-manual-mudah-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const phone = '60160000008';
  const openingMessage = 'listing-availability';
  const approval = 'listing-approval';
  const listing = 'https://www.mudah.my/bungalow-for-sale-99000100.htm';
  const addReply = (id, body, timestamp) => store.ingest(metaMessages(inbound(id, phone,
    { text: { body }, timestamp: String(timestamp) }), localMeta));
  addReply(openingMessage, 'Masih ada.', 1797350340);
  addReply(approval, 'Boleh bantu jual.', 1797350400);
  const input = { first: openingMessage, last: approval, approval, owner: 'Test Owner',
    listing, transaction: 'WTS', type: 'Bungalow', area: 'Ipoh' };
  assert.throws(() => store.openWhatsAppOwnerCase(phone, { ...input, transaction: 'WTL' }, 'QA'), /disagree/);
  assert.equal(mudahUrlFields('https://www.mudah.my/rumah-sewa-kita-bayu-116379906.htm').transaction, 'WTL');
  assert.throws(() => store.openWhatsAppOwnerCase(phone, { ...input, first: approval, last: openingMessage }, 'QA'), /First owner message must come before/);
  assert.throws(() => store.openWhatsAppOwnerCase(phone, { ...input, last: openingMessage }, 'QA'), /approval message within/);
  assert.throws(() => store.openWhatsAppOwnerCase(phone, { ...input, listing: 'https://example.com/99000100.htm' }, 'QA'),
    /Mudah property listing/);
  const id = store.openWhatsAppOwnerCase(phone, input, 'QA');
  assert.equal(store.openWhatsAppOwnerCase(phone, input, 'QA'), id);
  syncOwnerRegistrations(store, phone);
  const [prospect] = contactProspects(store, phone);
  assert.equal(prospect.contactName, 'PO Sell 2026/12 Bungalow Ipoh Test Owner - 0005');
  assert.equal(prospect.listing, listing);
  assert.equal(store.caseRow(id).listing_key, 'mudah:99000100');
  addReply('other-property', 'Ada satu lagi unit di Ipoh.', 1797350460);
  assert.equal(store.get('SELECT case_id FROM messages WHERE id = ?', 'other-property').case_id, null);
  store.ingest(metaMessages(opening('mudah-sent', listing, phone, 1797350520), localMeta));
  assert.equal(store.get('SELECT count(*) AS n FROM cases').n, 1);
});

test('manual registration without approval or linked messages is eligible for Contacts', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-manual-owner-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const phone = '60160000009';
  store.ingest(metaMessages(inbound('hello', phone, { text: { body: 'Hi' } }), localMeta));
  const input = { first: '', last: '', owner: 'Test Owner', transaction: 'WTL', type: 'Terrace house',
    area: 'Dengkil', listing: 'https://www.mudah.my/rumah-sewa-kita-bayu-116379906.htm' };
  const id = store.openWhatsAppOwnerCase(phone, input, 'QA');
  assert.equal(store.openWhatsAppOwnerCase(phone, input, 'QA'), id);
  syncOwnerRegistrations(store, phone);
  const [prospect] = pendingContactProspects(store, 'test-account', Date.now());
  assert.match(prospect.contactName, /^PO WTL \d{4}\/\d{2} Terrace house Dengkil Test Owner - 0005$/);
  assert.equal(prospect.consent, 'pending');
  assert.equal(prospect.feedbackAt, null);
  assert.equal(store.get('SELECT consent_message_id FROM owner_prospect_registrations WHERE case_id = ?', id).consent_message_id, null);
  assert.equal(store.get('SELECT case_id FROM messages WHERE id = ?', 'hello').case_id, null);
  store.ingest(metaMessages(inbound('opt-out', phone, { text: { body: 'Tarik balik NHC' } }), localMeta));
  syncOwnerRegistrations(store, phone);
  assert.equal(contactProspects(store, phone)[0].consent, 'declined');
  assert.equal(pendingContactProspects(store, 'test-account', Date.now()).length, 0);
});

test('Stage 1 completes eligible contacts from the exact Mudah advertisement and retries unavailable listings', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-owner-mudah-intake-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const add = (listingId, phone, name, body) => {
    const url = 'https://www.mudah.my/corner-unit-' + listingId + '.htm';
    store.ingest(metaMessages(opening('open-' + listingId, url, phone), localMeta));
    const reply = inbound('reply-' + listingId, phone, { text: { body } });
    reply.entry[0].changes[0].value.contacts = [{ wa_id: phone, profile: { name } }];
    store.ingest(metaMessages(reply, localMeta));
    return { url, phone, id: contactProspects(store, phone)[0].id };
  };
  const sale = add('99000201', '60160000201', 'Sam', 'Boleh bantu cari buyer.');
  const rent = add('99000202', '60160000202', 'Aina', 'saya nak cari tenant');
  const refused = add('99000203', '60160000203', 'Nora', 'masih available');
  const snapshots = {
    [sale.url]: '<title>Retail space for Sale, 1,378 sq.ft, Dengkil, Selangor | Mudah.my</title>' +
      '<main><h1>Dengkil, Selangor</h1><h2>Retail space For Sale</h2><p>Property Type Retail space</p>' +
      '<h2>Similar Listings</h2><h2>Room For Rent</h2></main>',
    [rent.url]: '<title>Office space for Rent, Ipoh, Perak | Mudah.my</title>' +
      '<main><h1>Ipoh, Perak</h1><h2>Office space For Rent</h2><p>Property Type Office space</p></main>'
  };
  const requested = [];
  const saved = [];
  const checked = [];
  let rentAvailable = false;
  const lookup = listing => mudahListingSnapshot(listing, async url => {
    requested.push(url);
    return url === rent.url && !rentAvailable ? new Response('', { status: 403 }) : new Response(snapshots[url]);
  });
  const staff = { autoSaveAccount: () => ({ subject: 'test-account', client: {
    async create(phone, name, allowed) {
      assert.ok(allowed());
      saved.push({ phone, name });
      return { state: 'created' };
    },
    async match(phone) {
      checked.push(phone);
      return saved.filter(contact => contact.phone === phone);
    }
  } }) };
  await savePendingContacts(store, staff, undefined, null, lookup, true);
  assert.deepEqual([...requested].sort(), [sale.url, rent.url]);
  assert.equal(automaticContactStatus(store, 'test-account', rent.id), 'retry');
  assert.equal(automaticContactStatus(store, 'test-account', refused.id), undefined);
  assert.deepEqual(store.view(sale.id).review.property, { type: 'Retail space', location: 'Dengkil, Selangor' });
  assert.equal(store.view(sale.id).review.transaction, 'WTS');
  assert.equal(store.view(sale.id).review.advertisedDetailsSource, sale.url);
  assert.match(saved[0].name, /^PO Sell 2026\/12 Retail space Dengkil, Selangor Sam - \d{4}$/);
  await savePendingContacts(store, staff, undefined, null, lookup);
  assert.equal(requested.length, 2);
  rentAvailable = true;
  await savePendingContacts(store, staff, undefined, rent.phone, lookup, true);
  assert.equal(store.view(rent.id).review.transaction, 'WTL');
  assert.match(saved[1].name, /^PO WTL 2026\/12 Office space Ipoh, Perak Aina - \d{4}$/);
  assert.equal(automaticContactStatus(store, 'test-account', rent.id), 'created');
  assert.equal(saved.length, 2);
  assert.deepEqual(checked, [sale.phone, rent.phone]);
});

test('Stage 1 Chrome fallback binds a 403 job to its staff session and exact listing', async () => {
  const listing = 'https://www.mudah.my/zinnia-jenjarom-116514872.htm';
  const row = { reviewVersion: 'first-review', listing };
  const browser = stage1MudahBrowser({ view: () => row }, async () => { throw Object.assign(Error('Forbidden'), { status: 403 }); });
  const prospect = { id: 'case-a', phone: '60160000220', listing };
  await assert.rejects(browser.lookup('staff-a', prospect), { browserPending: true });
  assert.equal(browser.claim('staff-b', 'different'), null);
  const job = browser.claim('staff-a', 'session-a');
  assert.equal(job.url, listing);
  const evidence = { url: listing, title: '2-storey Terraced House for Sale, 4 Bedroom, 1595 sq.ft, Jenjarom, Selangor 116514872 | Mudah.my',
    category: '2-storey Terraced House For Sale', propertyType: '2-storey Terraced House' };
  assert.equal(browser.submit('staff-a', 'different', job.id, evidence), null);
  assert.equal(browser.submit('staff-a', 'session-a', job.id, evidence), prospect.phone);
  assert.deepEqual(await browser.lookup('staff-a', prospect),
    { advertised: { transaction: 'WTS', type: '2-storey Terraced House', area: 'Jenjarom, Selangor' } });
  await assert.rejects(browser.lookup('staff-a', prospect), { browserPending: true });
  const wrong = browser.claim('staff-a', 'session-a');
  assert.equal(browser.submit('staff-a', 'session-a', wrong.id,
    { ...evidence, url: 'https://www.mudah.my/another-house-1234.htm' }), null);
  assert.equal(browser.claim('staff-a', 'session-a'), null);
});

test('Stage 2 references continue separate monthly sequences and retain prior allocations', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-listing-references-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const addListing = (sequence, transaction, registeredAt) => {
    const phone = '601600000' + String(sequence).padStart(2, '0');
    store.ingest(metaMessages(inbound('reference-' + sequence, phone, { text: { body: 'Hi' } }), localMeta));
    const listing = 'https://www.mudah.my/' + (transaction === 'WTS' ? 'house-for-sale' : 'house-for-rent') +
      '-' + (116370000 + sequence) + '.htm';
    const id = store.openWhatsAppOwnerCase(phone, { owner: 'Test Owner', transaction,
      type: 'Terrace house', area: 'Dengkil', listing }, 'QA');
    syncOwnerRegistrations(store, phone);
    store.run('UPDATE owner_prospect_registrations SET registered_at = ? WHERE case_id = ?', registeredAt, id);
    return id;
  };
  const december = '2026-12-18T00:00:00Z';
  const oldSell = addListing(31, 'WTS', december);
  const oldRent = addListing(32, 'WTL', december);
  store.run('UPDATE cases SET reference = ? WHERE id = ?', 'WTS-202612-0027', oldSell);
  store.run('UPDATE cases SET reference = ? WHERE id = ?', 'WTL-202612-00016', oldRent);
  const sell = addListing(33, 'WTS', december);
  assert.equal(store.ensureOwnerListingReference(sell), 'WTS-202612-00028');
  assert.equal(store.ensureOwnerListingReference(addListing(34, 'WTL', december)), 'WTL-202612-00017');
  assert.equal(store.ensureOwnerListingReference(sell), 'WTS-202612-00028');
  assert.equal(store.ensureOwnerListingReference(addListing(35, 'WTS', december)), 'WTS-202612-00029');
  assert.equal(store.ensureOwnerListingReference(addListing(36, 'WTS', '2026-12-31T16:00:00Z')), 'WTS-202701-00001');
  assert.equal(store.view(oldSell).reference, 'WTS-202612-0027');
});
