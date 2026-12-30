import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config, localMeta } from '../src/config.js';
import { savePendingContacts } from '../src/contact-auto-save.js';
import { googleClient, stage2ChatDraftFiles, syncContact, syncDrive } from '../src/google.js';
import { saveWhatsApp, metaMedia } from '../src/media.js';
import { metaMessages } from '../src/meta.js';
import { archiveConfirmedOwners, ownerDriveStatus, selectStage2ChatPhoto, syncClientSummaries, syncOwnerRawChecks } from '../src/owner-drive.js';
import { syncOwnerRegistrations } from '../src/prospects.js';
import { applySheets, inspectHeaders, planSheets } from '../src/sheets.js';
import { Store } from '../src/store.js';
import { ownerStage2Status, recordStage2Decision, syncOwnerStage2 } from '../src/stage2.js';
import { stage2ContentStatus, stage2ContentInput, syncStage2Content } from '../src/stage2-content.js';
import { stage2Docx, verifyStage2Docx } from '../src/stage2-render.js';
import { categoryFromPhotoLabel, classifyStage2Photo, orderStage2Photos, propertyPhotoOrder, verifiedLandPhotos } from '../src/stage2-photo-order.js';
import { envelope, image, inbound, opening, peer, png, sampleReview } from '../fixtures/scenario.js';

const env = {
  GOOGLE_COPY_SPREADSHEET_ID: 'sheet-copy',
  GOOGLE_COPY_AUTOMATION_FOLDER_ID: 'drive-copy',
  GOOGLE_TEST_CONTACT_ACCOUNT: 'sandbox@example.invalid'
};

test('Stage 2 matches legacy WebP photos to gallery identifiers for the selected listing', async () => {
  const folderType = 'application/vnd.google-apps.folder';
  const matched = '8dbf0a34f984929f128a5c44e94a89c7-3014737602132426922';
  const unmatched = '4487961c6592e382738c59dd9e5abd23-3014737603735096716';
  const files = [
    { id: 'raw', mimeType: folderType },
    { id: 'gallery', name: 'Raw Mudah Photos', mimeType: folderType, parents: ['raw'] },
    { id: 'matched', name: matched + '.webp', mimeType: 'image/webp', md5Checksum: '1', parents: ['gallery'] },
    { id: 'unmatched', name: unmatched + '.webp', mimeType: 'image/webp', md5Checksum: '2', parents: ['gallery'] },
    { id: 'other-listing', name: 'mudah-99000102-photo.jpg', mimeType: 'image/jpeg', md5Checksum: '3', parents: ['gallery'] }
  ];
  const get = async address => {
    const url = new URL(address);
    if (url.pathname.endsWith('/raw')) return files[0];
    const [, parent] = url.searchParams.get('q').match(/'([^']+)' in parents/);
    return { files: files.filter(file => file.parents?.includes(parent)) };
  };
  const raw = 'https://drive.google.com/drive/folders/raw';
  assert.equal((await stage2ChatDraftFiles(get, raw, 'mudah:99000101', true)).photos.length, 0);
  const verified = await stage2ChatDraftFiles(get, raw, 'mudah:99000101', true, new Set([matched]));
  assert.deepEqual(verified.photos.map(file => file.id), ['matched']);
  assert.deepEqual(verified.unmatchedMudah, [unmatched]);
});

test('Stage 2 keeps residential and commercial photo order and skips absent categories', () => {
  const residential = propertyPhotoOrder('DSTH');
  assert.equal(residential, 'residential');
  const sorting = (mode, labels) => orderStage2Photos(labels.map(label =>
    ({ label, scene: categoryFromPhotoLabel(label, mode) })), mode).map(photo => photo.label);
  assert.deepEqual(sorting(residential, ['staircase.jpg', 'bilik-tidur.jpg', 'ruang-dapur.jpg', 'ruang-makan.jpg',
    'ruang-tamu.jpg', 'bangunan-hadapan.jpg', 'toilet.jpg', 'other.jpg']),
  ['bangunan-hadapan.jpg', 'ruang-tamu.jpg', 'ruang-makan.jpg', 'ruang-dapur.jpg', 'bilik-tidur.jpg', 'staircase.jpg', 'toilet.jpg', 'other.jpg']);
  const commercial = propertyPhotoOrder('Shop lot');
  assert.equal(commercial, 'commercial');
  assert.deepEqual(sorting(commercial, ['parking.jpg', 'interior.jpg', 'bangunan.jpg']), ['bangunan.jpg', 'interior.jpg', 'parking.jpg']);
  assert.deepEqual(sorting(residential, ['parking.jpg', 'ruang-dapur.jpg']), ['ruang-dapur.jpg', 'parking.jpg']);
});

test('Stage 2 land photo ordering accepts context labels only for visually verified originals', async () => {
  const land = propertyPhotoOrder('Commercial land');
  assert.equal(land, 'land');
  assert.equal(categoryFromPhotoLabel('tanah-dan-geran.jpg', land), 'excluded');
  assert.equal(categoryFromPhotoLabel('pandangan-tanah.jpg', land), 'unverified');
  const result = await classifyStage2Photo(png, land, async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.match(JSON.parse(init.body).messages[0].content, /collage combining a land photograph with a document/);
    return Response.json({ message: { content: '{"category":"excluded"}' } });
  });
  assert.equal(result, 'excluded');
  const records = ['route', 'grant', 'overview', 'previous-version', 'unchecked'].map(id => ({ id, md5Checksum: id }));
  const plan = { checksums: { route: 'route', grant: 'grant', overview: 'overview', 'previous-version': 'old' },
    scenes: { route: 'land-road', grant: 'excluded', overview: 'land-view', 'previous-version': 'land-view' } };
  assert.deepEqual(verifiedLandPhotos(records, plan).map(file => file.id), ['overview', 'route']);
});

test('Google produksi membaca Sheet yang ditetapkan dan menyekat permintaan tulis', async () => {
  const production = { NHC_MODE: 'production', GOOGLE_PRODUCTION_SPREADSHEET_ID: 'nhc-live',
    GOOGLE_COPY_SPREADSHEET_ID: 'copy', GOOGLE_READ_ACCESS_TOKEN: 'read-token' };
  const request = googleClient({ mode: 'production' }, production, async (url, init) => {
    assert.match(url, /^https:\/\/sheets\.googleapis\.com\/v4\/spreadsheets\/nhc-live\?/);
    assert.equal(init.headers.Authorization, 'Bearer read-token');
    return Response.json({ sheets: [] });
  });
  assert.equal((await inspectHeaders(request, production)).CHAT_LOG, null);
  await assert.rejects(request('https://sheets.googleapis.com/v4/spreadsheets/nhc-live/values:batchUpdate',
    { method: 'POST' }), /membaca Google Sheets/);
});

function snapshot() {
  return { cases: [], messages: [{
    phone: peer, at: '2026-12-15T00:00:00Z', received: '2026-12-15T00:00:01Z',
    case_id: null, reason: 'No case',
    data: { id: 'new-id', source: 'messages', type: 'text', body: '=1+1' }
  }] };
}

test('Sheets membaca header sebenar dan menulis hanya kolum dipetakan dengan RAW', async () => {
  let data;
  const get = async (url, input) => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, 'sheets.googleapis.com');
    assert.match(parsed.pathname, /\/sheet-copy/);
    if (parsed.pathname.endsWith(':batchUpdate')) { data = input.data; return { totalUpdatedCells: 2 }; }
    if (parsed.pathname.endsWith(':batchGet'))
      return { valueRanges: [{ values: [['Key', 'Mesej', 'Formula'], ['legacy', '', '=TODAY()']] }] };
    return { sheets: [{ properties: { title: 'INBOUND_QUEUE', gridProperties: { rowCount: 100 } } }] };
  };
  const headers = await inspectHeaders(get, env);
  assert.deepEqual(headers.INBOUND_QUEUE, ['Key', 'Mesej', 'Formula']);
  assert.equal(headers.STAGE_2, null);
  const map = { INBOUND_QUEUE: { headers: headers.INBOUND_QUEUE, columns: { id: 'Key', body: 'Mesej' } } };
  const plan = await planSheets(get, env, snapshot(), map);
  assert.equal((await applySheets(get, plan)).totalUpdatedCells, 2);
  assert.equal(data.valueInputOption, 'RAW');
  assert.deepEqual(data.data, [
    { range: "'INBOUND_QUEUE'!A3", values: [['new-id']] },
    { range: "'INBOUND_QUEUE'!B3", values: [['=1+1']] }
  ]);
  await assert.rejects(planSheets(get, env, snapshot(), {
    INBOUND_QUEUE: { ...map.INBOUND_QUEUE, headers: ['Wrong'] }
  }), /Header/);
  await assert.rejects(planSheets(get, env, snapshot(), {
    INBOUND_QUEUE: { ...map.INBOUND_QUEUE, columns: { id: 'Key', body: 'Formula' }, existingKeys: { 'new-id': 'legacy' } }
  }), /formula/);
});

test('Meta media mengikat phone ID dan tidak membawa token ke host luar', async () => {
  const options = { mode: 'sandbox', meta: { phoneId: '123' } };
  const credentials = { META_GRAPH_VERSION: 'v24.0', META_ACCESS_TOKEN: 'fixture' };
  let requests = 0;
  const load = metaMedia(options, credentials, async (url, init) => {
    requests++;
    assert.equal(init.redirect, 'error');
    assert.match(String(url), /phone_number_id=123/);
    return Response.json({ url: 'https://example.invalid/media' });
  });
  await assert.rejects(load('456'), /Host muat turun/);
  assert.equal(requests, 1);
});

test('sandbox menyekat konfigurasi 5057 dan pangkalan data setempat', t => {
  assert.throws(() => config({
    NHC_MODE: 'sandbox', META_APP_SECRET: 'fixture', META_VERIFY_TOKEN: 'token',
    META_WABA_ID: '123', META_PHONE_NUMBER_ID: '456', META_PHONE_NUMBER: '60000005057'
  }), /5057/);
  const path = mkdtempSync(join(tmpdir(), 'nhc-mode-'));
  const local = new Store(path);
  local.close();
  t.after(() => rmSync(path, { recursive: true }));
  assert.throws(() => new Store(path, 'sandbox'), /berasingan/);
});

test('salinan Contacts dan Drive menggunakan semula contact dan fail sepadan', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-google-'));
  const store = new Store(directory, 'sandbox');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  for (const event of [opening(), inbound(), image()]) store.ingest(metaMessages(event, localMeta));
  const [{ id }] = store.snapshot().cases;
  const { materials, ...fields } = sampleReview('WTL');
  store.review(id, fields, 'QA');
  store.register(id, 'QA', {
    reference: 'WTL-202612-00001', clientId: '0077', contactId: 'people/copy',
    contactName: 'Rekod lama', raw: 'https://drive.google.com/drive/folders/old-raw', evidence: 'copy'
  });
  await saveWhatsApp(store, 'demo-image', async () => ({ bytes: png }), 'QA');
  store.review(id, { materials }, 'QA');
  const mimeType = 'application/vnd.google-apps.folder';
  const files = new Map([
    ['drive-copy', { id: 'drive-copy', mimeType }],
    ['old-raw', { id: 'old-raw', mimeType, name: 'raw', parents: ['old-client'] }],
    ['old-client', { id: 'old-client', mimeType, parents: ['drive-copy'] }]
  ]);
  const get = async (address, opts) => {
    assert.equal(opts, undefined, 'reuse does not create anything');
    const url = new URL(address);
    if (url.hostname === 'openidconnect.googleapis.com') return { email: env.GOOGLE_TEST_CONTACT_ACCOUNT, email_verified: true };
    if (url.pathname.endsWith('connections')) return { connections: [{
      resourceName: 'people/copy', names: [{ displayName: 'Rekod lama' }],
      phoneNumbers: [{ value: '+' + peer }]
    }] };
    if (url.pathname.endsWith('/files')) return { files: [{
      id: 'existing-file', md5Checksum: (await import('node:crypto')).createHash('md5').update(png).digest('hex')
    }] };
    return files.get(url.pathname.split('/').at(-1));
  };
  assert.equal(await syncContact(store, id, 'QA', get, env), 'people/copy');
  assert.equal(store.view(id).handoff, null);
  const result = await syncDrive(store, id, 'QA', get, env);
  assert.equal(result.raw, 'https://drive.google.com/drive/folders/old-raw');
  assert.equal(Object.values(result.files)[0], 'https://drive.google.com/file/d/existing-file/view');
  assert.equal(store.view(id).status, 'Ready for Stage 3');
  assert.match(store.view(id).handoff.adDraft, /Untuk Disewa/);
});

test('Drive archives matched owner material only after contact confirmation and retries without duplicates', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'nhc-owner-drive-'));
  const store = new Store(directory, 'production');
  t.after(() => { store.close(); rmSync(directory, { recursive: true }); });
  const url = 'https://www.mudah.my/for-rent-kedai-sewa-parit-buntar-perak-99000101.htm';
  const reply = inbound('owner-positive', peer, {
    context: { id: 'demo-open' }, text: { body: 'Saya pemilik. Saiz 22 x 66 kaki.' }
  });
  reply.entry[0].changes[0].value.contacts = [{ wa_id: peer, profile: { name: 'Aina Rekaan' } }];
  const askDeposit = envelope({ id: 'ask-deposit', from: localMeta.phone, to: peer, timestamp: '1797350500',
    type: 'text', text: { body: 'Berapa deposit?' } }, true);
  const deposit = inbound('deposit', peer, {
    timestamp: '1797350530', text: { body: '3400' }
  });
  for (const event of [opening('demo-open', url), reply, inbound('price', peer, {
    context: { id: 'demo-open' }, text: { body: 'Sewa RM1700 sebulan' }
  }), askDeposit, deposit, image('another-owner', '60000000102')]) store.ingest(metaMessages(event, localMeta));
  syncOwnerRegistrations(store);
  const { id } = store.get('SELECT id FROM cases WHERE phone = ?', peer);
  const folderType = 'application/vnd.google-apps.folder';
  const myDrive = { id: 'my-drive', name: 'My Drive', mimeType: folderType };
  const files = [{ id: 'automation', name: 'automation', mimeType: folderType, parents: [myDrive.id] }];
  let failMudahUpload = false;
  let failCopyUpload = false;
  let nextDriveId = files.length;
  const client = {
    status: () => ({ drive: true }),
    async driveRequest(address, init) {
      const endpoint = new URL(address);
      if (init?.binary) return files.find(entry => endpoint.pathname.endsWith('/' + entry.id)).bytes;
      if (endpoint.pathname.endsWith('/generateIds')) return { ids: ['id-' + nextDriveId++] };
      if (endpoint.pathname.endsWith('/root')) return myDrive;
      if (init?.data && init.method === 'PATCH') {
        const existing = files.find(entry => endpoint.pathname.endsWith('/' + entry.id));
        Object.assign(existing, init.data);
        if (endpoint.searchParams.has('addParents')) {
          assert.deepEqual(existing.parents, [endpoint.searchParams.get('removeParents')]);
          existing.parents = [endpoint.searchParams.get('addParents')];
        }
        return existing;
      }
      if (init?.data) {
        files.push(init.data);
        return init.data;
      }
      if (init?.body) {
        const boundary = init.type.split('boundary=')[1];
        const data = init.body.toString('latin1');
        const metadata = JSON.parse(data.split('\r\n\r\n')[1].split('\r\n')[0]);
        const content = data.slice(data.indexOf('\r\n\r\n', data.indexOf('--' + boundary, 2)) + 4,
          data.lastIndexOf('\r\n--' + boundary));
        const bytes = Buffer.from(content, 'latin1');
        const file = { ...metadata, bytes, md5Checksum: createHash('md5').update(bytes).digest('hex') };
        if (failMudahUpload && file.name.startsWith('mudah-')) {
          throw Object.assign(Error('Temporary fixture outage'), { status: 503 });
        }
        if (failCopyUpload && file.name.startsWith('CW10 - ')) {
          throw Object.assign(Error('Temporary copywriting outage'), { status: 503 });
        }
        if (init.method === 'PATCH') {
          const existing = files.find(entry => endpoint.pathname.endsWith('/' + entry.id));
          Object.assign(existing, file);
          return existing;
        }
        files.push(file);
        return file;
      }
      if (endpoint.pathname.endsWith('/files')) {
        const q = endpoint.searchParams.get('q');
        const [, parent] = q.match(/'([^']+)' in parents/);
        const names = [...q.matchAll(/name = '([^']+)'/g)].map(([, name]) => name);
        return { files: files.filter(file => !file.trashed && file.parents?.includes(parent) && (!names.length || names.includes(file.name))) };
      }
      return files.find(file => endpoint.pathname.endsWith('/' + file.id));
    }
  };
  const staff = { autoSaveAccount: () => ({ subject: 'aina', client }) };
  let listingReads = 0;
  const options = { rootId: 'root',
    loadImage: async id => { assert.equal(id, 'owner-image'); return ['image/png', png]; },
    request: async address => {
      listingReads++;
      if (address === url) return new Response(
        '<main><h1>Parit Buntar, Perak</h1><p>RM 1,700 per month</p><p>Floor Area 1,450 sq.ft</p>' +
        '<dl><dt>Completion Year</dt><dd>2022</dd><dt>Rental Deposit</dt><dd>RM 3,400</dd></dl>' +
        '<img alt="For Rent Kedai Sewa Parit Buntar Perak 1" src="https://cdn.rnudah.com/images/plain/listing.png">' +
        '<img alt="Another listing" src="https://cdn.rnudah.com/images/plain/unrelated.png"></main>');
      assert.equal(address, 'https://cdn.rnudah.com/images/plain/listing.png');
      return new Response(png);
    }
  };
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(files.length, 1);
  store.run("INSERT INTO prospect_contact_sync VALUES ('aina', ?, 'created', '2026-12-16', 0)", id);
  store.run("UPDATE owner_prospect_registrations SET withdrawn_at='2026-12-16' WHERE case_id=?", id);
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(files.length, 1);
  store.run('UPDATE owner_prospect_registrations SET withdrawn_at=NULL WHERE case_id=?', id);
  await archiveConfirmedOwners(store, staff, options);
  const firstArchive = ownerDriveStatus(store, 'aina', id);
  assert.equal(firstArchive.state, 'mudah-permission', JSON.stringify({ firstArchive, names: files.map(file => file.name) }));
  assert.equal(listingReads, 1);
  const clientFolder = files[1];
  assert.equal(clientFolder.name, '0005 - PO WTL 2026/12 Shop lot Parit Buntar Aina Rekaan');
  assert.equal(files[2].name, 'raw');
  const whatsapp = files.find(file => file.name === 'Whatsapp Raw');
  const whatsappDetails = files.find(file => file.name.startsWith('owner-details-'));
  assert.deepEqual(whatsapp.parents, [files[2].id]);
  assert.deepEqual(whatsappDetails.parents, [whatsapp.id]);
  assert.match(whatsappDetails.bytes.toString(), /Sewa RM1700 sebulan/);
  assert.match(whatsappDetails.bytes.toString(), /Reply to: Berapa deposit\?\n3400/);
  const gallery = files.find(file => file.name === 'Raw Mudah Photos');
  assert.deepEqual(gallery.parents, [files[2].id]);
  const details = files.find(file => file.name === 'Raw Mudah Details.txt');
  assert.deepEqual(details.parents, [files[2].id]);
  assert.match(details.bytes.toString(), /Asking price: RM 1,700 per month/);
  assert.match(details.bytes.toString(), /Rental deposit: RM 3,400/);
  const checkedAt = Date.now();
  const rawFlags = () => [...Object.values(store.get("SELECT details, photos FROM owner_raw_checks WHERE client_id='0005'"))];
  await syncOwnerRawChecks(store, staff, undefined, checkedAt);
  assert.deepEqual(rawFlags(), [1, 0]);
  const firstRawLink = ownerDriveStatus(store, 'aina', id).link;
  files[0].name = 'Automation System';
  clientFolder.name = 'PO WTL 2026/12 Shop lot Parit Buntar Aina Rekaan - 0005';
  whatsappDetails.parents = [files[2].id];
  store.run('INSERT INTO settings VALUES (?, ?)', 'mudah-photo-permission:99000101', 'Fixture permission');
  failMudahUpload = true;
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(ownerDriveStatus(store, 'aina', id).state, 'retry');
  assert.equal(clientFolder.name, '0005 - PO WTL 2026/12 Shop lot Parit Buntar Aina Rekaan');
  assert.equal(ownerDriveStatus(store, 'aina', id).link, firstRawLink);
  assert.deepEqual(whatsappDetails.parents, [whatsapp.id]);
  assert.equal(files.filter(file => file.parents?.includes('automation')).length, 1);
  assert.equal(ownerDriveStatus(store, 'aina', id).mudahLocalPhotos, 1);
  const local = join(directory, 'automation', '0005', 'raw', 'Raw Mudah Photos', '99000101');
  assert.deepEqual(readFileSync(join(local, readdirSync(local)[0])), png);
  assert.equal(listingReads, 3);
  store.run("UPDATE settings SET value=json_set(value, '$.retryAt', 1) WHERE key=?", 'owner-drive:aina:' + id);
  failMudahUpload = false;
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(ownerDriveStatus(store, 'aina', id).mudahPhotos, 1);
  assert.equal(listingReads, 3);
  assert.deepEqual(files.find(file => file.name.startsWith('mudah-')).parents, [gallery.id]);
  store.ingest(metaMessages(image('owner-image'), localMeta));
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(ownerDriveStatus(store, 'aina', id).source, 'WhatsApp');
  assert.equal(listingReads, 3);
  assert.equal(files.filter(file => file.mimeType === 'image/png').length, 2);
  assert.deepEqual(files.find(file => file.name.startsWith('whatsapp-')).parents, [whatsapp.id]);
  assert.equal(files.filter(file => file.name === 'Raw Mudah Details.txt').length, 1);
  await syncOwnerRawChecks(store, staff, undefined, checkedAt + 5 * 60_000);
  assert.deepEqual(rawFlags(), [1, 1]);
  store.run('DELETE FROM settings WHERE key = ?', 'mudah-photo-permission:99000101');
  const runStage2 = (edit = async () => { throw Error('Held photos must not be edited.'); }) =>
    syncOwnerStage2(store, staff, options.rootId, undefined, edit);
  await syncOwnerStage2(store, staff, options.rootId, undefined, undefined, 'another-listing');
  assert.equal(ownerStage2Status(store, 'aina', id), null);
  await runStage2();
  const held = ownerStage2Status(store, 'aina', id);
  assert.equal(held.state, 'hold');
  assert.match(held.reasons.join(' '), /registration reference/i);
  const stageFolder = files.find(file => file.name === 'Stage 2');
  assert.deepEqual(stageFolder.parents, [clientFolder.id]);
  const intakeFolder = files.find(file => file.name === 'Stage 2 Intake');
  assert.deepEqual(intakeFolder.parents, [stageFolder.id]);
  const intakeFile = files.find(file => file.name === 'Stage2 Intake.txt');
  assert.deepEqual(intakeFile.parents, [intakeFolder.id]);
  assert.match(intakeFile.bytes.toString(), /Raw Details: VERIFIED\nRaw Photos: VERIFIED/);
  const expressFile = files.find(file => file.name === 'Stage2 Express Job.txt');
  assert.deepEqual(expressFile.parents, [intakeFolder.id]);
  const expressText = expressFile.bytes.toString();
  assert.match(expressText, /ORIGINAL PHOTO INVENTORY — 2 file\(s\)/);
  assert.match(expressText, /MUDAH ADVERTISED DETAILS\nListing 99000101/);
  assert.match(expressText, /without internal approval/);
  assert.match(expressText, /without asking for owner consent, photo-use or editing permission, or staff, platform or final approval/);
  assert.match(expressText, /After verifying the poster file, render a silent 45-second MP4/);
  assert.match(expressText, /Market Research & Analysis, and USP & SEO Keyword/);
  // Simulate an archive written by the previous layout and retain its Drive file ID.
  intakeFile.name = 'Stage 2 Intake.txt';
  intakeFile.parents = [stageFolder.id];
  delete intakeFile.appProperties.nhcCaseId;
  store.run('UPDATE settings SET value = json_remove(value, ?) WHERE key = ?', '$.intakeLayout', 'owner-stage2:aina:' + id);
  await runStage2();
  assert.equal(ownerStage2Status(store, 'aina', id).report, held.report);
  assert.equal(intakeFile.name, 'Stage2 Intake.txt');
  assert.deepEqual(intakeFile.parents, [intakeFolder.id]);
  assert.equal(files.filter(file => file.appProperties?.nhcArchive === 'stage2-intake').length, 1);
  assert.ok(!files.some(file => file.name.startsWith('Photo ')));
  const review = sampleReview('WTL');
  store.review(id, { identity: { ...review.identity, evidence: 'Verified fixture identity' },
    transaction: review.transaction, property: review.property, details: { value: true, evidence: 'Legacy fixture registration' } }, 'QA');
  store.register(id, 'QA', { reference: 'WTL-202612-0017', preserveShortReference: true, evidence: 'Approved fixture reference' });
  store.run("UPDATE cases SET review = json_remove(review, '$.details') WHERE id = ?", id);
  assert.equal(store.view(id).checks.details, false);
  assert.equal(store.view(id).reference, 'WTL-202612-0017');
  files.find(file => file.mimeType === 'image/png' && file.parents.includes(whatsapp.id)).name = 'whatsapp-bangunan-hadapan.png';
  files.find(file => file.mimeType === 'image/png' && file.parents.includes(gallery.id)).name = 'mudah-99000101-ruang-dapur.png';
  const editedJpeg = Buffer.concat([Buffer.from([255, 216]), Buffer.from('edited photo fixture output'), Buffer.from([255, 217])]);
  let edits = 0;
  await runStage2(async bytes => { assert.deepEqual(bytes, png); edits++; return editedJpeg; });
  const ready = ownerStage2Status(store, 'aina', id);
  assert.equal(ready.state, 'review');
  assert.equal(ready.version, 1);
  assert.equal(edits, 2);
  assert.deepEqual(ready.assets.map(asset => asset.name), ['Photo 01 - Bangunan Hadapan - V1.jpg', 'Photo 02 - Ruang Dapur - V1.jpg']);
  const outputPhotos = files.find(file => file.name === 'Photo');
  assert.deepEqual(outputPhotos.parents, [stageFolder.id]);
  const photoVersion = files.find(file => file.name === 'V1' && file.parents.includes(outputPhotos.id));
  assert.ok(ready.assets.every(asset => files.find(file => file.id === asset.fileId).parents.includes(photoVersion.id)));
  const flatPhoto = files.find(file => file.id === ready.assets[0].fileId);
  flatPhoto.parents = [outputPhotos.id];
  store.run('UPDATE settings SET value = json_remove(value, ?) WHERE key = ?', '$.photoVersionedBatch', 'owner-stage2:aina:' + id);
  await syncOwnerStage2(store, staff, options.rootId, undefined,
    async () => assert.fail('Do not regenerate an existing batch on a manual run.'), id);
  assert.deepEqual(ownerStage2Status(store, 'aina', id), ready);
  assert.deepEqual(flatPhoto.parents, [photoVersion.id]);
  assert.throws(() => recordStage2Decision(store, 'aina', id, 2, 'APPROVE', '', 'QA'), /current photo batch/);
  await runStage2();
  assert.equal(ownerStage2Status(store, 'aina', id).decision, null);
  assert.match(files.find(file => file.name === 'Stage2 Intake.txt').bytes.toString(), /PHOTO FILES READY/);
  const configDirectory = mkdtempSync(join(tmpdir(), 'nhc-content-test-'));
  t.after(() => rmSync(configDirectory, { recursive: true, force: true }));
  const template = join(configDirectory, 'poster.svg');
  const contentConfig = join(configDirectory, 'config.json');
  writeFileSync(template, '{{photo}}{{title}}{{location}}{{price}}{{cta}}');
  const channels = Array.from({ length: 24 }, (_, index) => ({ id: 'CW' + String(index + 1).padStart(2, '0'),
    name: index === 9 ? 'Mudah.my' : 'Fixture platform ' + (index + 1), applicable: index === 8 || index === 9 }));
  channels[8].propertyTypes = ['land'];
  const contentTools = {
    listingSnapshot: async () => ({ details: { 'Asking price': 'RM1,700', Area: 'Parit Buntar', 'Property type': 'Shop lot' } }),
    searchRequest: async address => {
      assert.match(address.searchParams.get('q'), /Parit Buntar/);
      assert.doesNotMatch(address.searchParams.get('q'), /Aina|0005/);
      return Response.json({ results: [{ title: 'Fixture candidate', url: 'https://example.invalid/property', content: 'Asking rent' }] });
    },
    posterRenderer: async (_template, fields) => {
      assert.equal(fields.price, 'Harga dalam semakan');
      return png;
    },
    videoRenderer: async () => ({ bytes: Buffer.from('fixture video'), duration: 45, format: 'MP4', qa: 'Fixture QA' }),
    reportRenderer: async (sections, assets, links) => stage2Docx(sections, assets.map(asset => ({ ...asset, bytes: png })), links)
  };
  const contentRun = (config = {}) => syncStage2Content(store, staff, options.rootId, () => false, id,
    { NHC_STAGE2_POSTER_TEMPLATE: template, NHC_STAGE2_SEARCH_URL: 'https://search.example.invalid/search', ...config }, contentTools);
  const status = () => stage2ContentStatus(store, 'aina', id);
  const apply = (kind, payload) => stage2ContentInput(store, 'aina', id, kind, payload, 'QA');
  await contentRun();
  assert.equal(status().search.rows.length, 1);
  assert.equal(status().search.rows[0].status, 'PENDING VERIFICATION');
  assert.ok(status().poster);
  const researchFolder = files.find(file => file.name === 'Research' && file.parents.includes(stageFolder.id));
  assert.ok(researchFolder);
  for (const [kind, title] of [['research', 'Market Research & Analysis'], ['uspSeo', 'USP & SEO Keyword']]) {
    const output = files.find(file => file.id === status()[kind].fileId);
    assert.ok(output.parents.includes(researchFolder.id));
    assert.ok(output.name.includes(title));
    assert.ok(output.bytes.toString().startsWith(title));
  }
  const marketResearchFile = files.find(file => file.id === status().research.fileId);
  assert.match(marketResearchFile.bytes.toString(), /Raw detail sources: .*owner-details-/);
  assert.match(marketResearchFile.bytes.toString(), /Mudah live listing: RM 1,700/);
  assert.match(status().caveats.join(' '), /Price or rental terms differ/);
  assert.ok(status().video);
  assert.match(status().blockers.join(' '), /official WTL CW01/);
  writeFileSync(contentConfig, JSON.stringify({ channels: { WTL: channels } }));
  const configured = { NHC_STAGE2_CONTENT_CONFIG: contentConfig };
  apply('research', [{ register: 'F', url: 'https://example.invalid/evidence',
    finding: 'Bilik utiliti berasingan', evidence: 'Fixture verified plan', status: 'DOCUMENT VERIFIED',
    observed: '2026-12-18', marketingEligible: true }]);
  failCopyUpload = true;
  await contentRun(configured);
  const failedReport = status().copyReport;
  assert.equal(failedReport.counts.FAILED, 1);
  assert.equal(failedReport.counts['NOT APPLICABLE'], 23);
  assert.ok(!status().report);
  assert.ok(status().poster);
  assert.ok(!files.some(file => file.name === 'Poster' && file.parents.includes(stageFolder.id)));
  const copyFolder = files.find(file => file.name === 'Copywriting' && file.parents.includes(stageFolder.id));
  const cwReport = files.find(file => failedReport.url.endsWith('/' + file.id + '/view') && file.parents.includes(copyFolder.id));
  assert.ok(cwReport.name.startsWith('00 - Report CW - WTL'));
  assert.match(cwReport.bytes.toString(), /CW10 \| Mudah\.my \| FAILED/);
  assert.match(cwReport.bytes.toString(), /CW09 .*NOT APPLICABLE \| Kategori hartanah/);
  failCopyUpload = false;
  await contentRun(configured);
  assert.equal(status().copyReport.url, failedReport.url);
  assert.equal(status().copyReport.counts.GENERATED, 1);
  const drafts = files.filter(file => /^CW\d{2} - /.test(file.name) && file.parents.includes(copyFolder.id));
  assert.deepEqual(drafts.map(file => file.name.slice(0, 4)), ['CW10']);
  assert.match(drafts[0].bytes.toString(), /Bilik utiliti berasingan/);
  assert.match(drafts[0].bytes.toString(), /SEO: .+/);
  assert.match(cwReport.bytes.toString(), /CW10 \| Mudah\.my \| GENERATED/);
  assert.equal(cwReport.bytes.toString().split('\n').filter(line => /^CW\d{2} \|/.test(line)).length, 24);
  for (const [kind, name] of [['poster', 'Poster'], ['video', 'Video']]) {
    const mediaFolder = files.find(file => file.name === name && file.parents.includes(stageFolder.id));
    const output = files.find(file => file.id === status()[kind].fileId);
    assert.match(output.name, /_V\d+\.(png|mp4)$/);
    if (kind === 'poster') {
      const posterVersion = files.find(file => file.name === output.name.match(/_(V\d+)\.png$/)[1] && file.parents.includes(mediaFolder.id));
      assert.deepEqual(files.filter(file => file.parents?.includes(mediaFolder.id)).map(file => file.id), [posterVersion.id]);
      assert.deepEqual(output.parents, [posterVersion.id]);
    } else {
      assert.ok(output.parents.includes(mediaFolder.id));
    }
  }
  assert.ok(status().copy);
  const reportFile = files.find(file => file.id === status().report.fileId);
  const finalFolder = files.find(file => file.name === 'Report' && file.parents.includes(stageFolder.id));
  assert.deepEqual(reportFile.parents, [finalFolder.id]);
  assert.equal(reportFile.name, 'Master Marketing Report.docx');
  assert.equal(reportFile.bytes.subarray(0, 4).toString('hex'), '504b0304');
  assert.doesNotThrow(() => verifyStage2Docx(reportFile.bytes, 3, 5));
  const damagedReport = Buffer.from(reportFile.bytes);
  const phrase = damagedReport.indexOf('Master Marketing Report');
  damagedReport[phrase] ^= 1;
  assert.throws(() => verifyStage2Docx(damagedReport, 3, 5), /package integrity/);
  assert.match(reportFile.bytes.toString(), /Open marketing video \(MP4\)/);
  assert.match(reportFile.bytes.toString(), /CW09 \| Fixture platform 9 \| NOT APPLICABLE/);
  assert.match(reportFile.bytes.toString(), /CW10 Mudah\.my \| Included for internal preparation/);
  assert.equal(status().platformDecisions.CW10, 'INCLUDED');
  assert.equal(status().final.mode, 'automatic');
  assert.equal(status().status, 'Completed with Caveats — Not Posted');
  const reportCount = files.length;
  await contentRun(configured);
  assert.equal(files.length, reportCount);
  const videoFile = files.find(file => file.id === status().video.fileId);
  const savedVideoChecksum = videoFile.md5Checksum;
  videoFile.md5Checksum = '0'.repeat(32);
  await contentRun(configured);
  assert.equal(status().status, 'Blocked');
  assert.equal(status().final, null);
  videoFile.md5Checksum = savedVideoChecksum;
  await contentRun(configured);
  assert.equal(status().status, 'Completed with Caveats — Not Posted');
  assert.equal(status().report.fileId, reportFile.id);
  store.run('INSERT INTO settings VALUES (?, ?)', 'mudah-photo-permission:99000101', 'Fixture permission');
  for (const file of files.filter(file => file.mimeType === 'image/png')) file.trashed = true;
  await syncOwnerRawChecks(store, staff, undefined, checkedAt + 10 * 60_000);
  assert.deepEqual(rawFlags(), [1, 0]);
  const count = files.length;
  await archiveConfirmedOwners(store, staff, options);
  assert.equal(files.length, count);

  const noLinkPhone = '60000000109';
  store.ingest(metaMessages(inbound('no-link-approval', noLinkPhone,
    { text: { body: 'Saya pemilik dan setuju. Sewa RM900.' } }), localMeta));
  store.ingest(metaMessages(image('no-link-image', noLinkPhone, null), localMeta));
  const noLinkInput = { first: 'no-link-approval', last: 'no-link-image', approval: 'no-link-approval',
    owner: 'Nora Rekaan', transaction: 'WTL', type: 'Apartment', area: 'Kundang', priceMyr: 900, notes: 'Partially furnished' };
  assert.throws(() => store.openWhatsAppOwnerCase(noLinkPhone, { ...noLinkInput, approval: 'owner-positive' }, 'QA'),
    /approval from this chat/);
  const noLinkId = store.openWhatsAppOwnerCase(noLinkPhone, noLinkInput, 'QA');
  assert.equal(store.openWhatsAppOwnerCase(noLinkPhone, noLinkInput, 'QA'), noLinkId);
  assert.equal(store.view(noLinkId).review.property.priceMyr, 900);
  // New messages cannot be assigned to a manually reviewed range merely by sharing a phone number.
  store.ingest(metaMessages(image('outside-review', noLinkPhone, null), localMeta));
  assert.equal(store.get('SELECT case_id FROM messages WHERE id = ?', 'outside-review').case_id, null);
  client.create = async (phone, name, stillAllowed) => {
    assert.equal(phone, noLinkPhone);
    assert.equal(name, 'PO WTL 2026/12 Apartment Kundang Nora Rekaan - 0006');
    assert.ok(stillAllowed());
    return { state: 'created' };
  };
  await savePendingContacts(store, staff);
  await archiveConfirmedOwners(store, staff, { ...options, loadImage: async id => {
    assert.equal(id, 'no-link-image');
    return ['image/png', png];
  } });
  const noLinkArchive = ownerDriveStatus(store, 'aina', noLinkId);
  assert.equal(noLinkArchive.state, 'saved');
  assert.equal(noLinkArchive.photos, 1);
  const noLinkRaw = files.find(file => noLinkArchive.whatsappFolder.endsWith('/' + file.id));
  const archivedDetails = files.find(file => file.parents?.includes(noLinkRaw.id) && file.mimeType === 'text/plain');
  assert.match(archivedDetails.bytes.toString(), /Partially furnished/);
  assert.match(archivedDetails.bytes.toString(), /Recorded monthly rent: RM 900/);
  assert.equal(listingReads, 3);

  await syncClientSummaries(store, staff, options.rootId);
  const summaries = files.filter(file => file.name === 'Client Summary.txt');
  assert.equal(summaries.length, 2);
  const mudaSummary = summaries.find(file => file.parents.includes(clientFolder.id)).bytes.toString();
  assert.match(mudaSummary, /WTS-202612-00027/);
  assert.match(mudaSummary, /Rujukan hartanah — WTL-202612-0017/);
  assert.match(mudaSummary, /PUBLIC ADVERTISING: HOLD/);
  const whatsappSummary = summaries.find(file => !file.parents.includes(clientFolder.id)).bytes.toString();
  assert.match(whatsappSummary, /Rujukan hartanah — BELUM DIPERUNTUKKAN/);
  assert.match(whatsappSummary, /Kes WhatsApp tanpa pautan iklan/);
  assert.match(whatsappSummary, /Partially furnished/);
  await syncClientSummaries(store, staff, options.rootId);
  assert.equal(files.filter(file => file.name === 'Client Summary.txt').length, 2);

  const manualPhone = '60000000118';
  const archivedListing = 'https://www.mudah.my/rumah-sewa-kita-bayu-99000116.htm';
  const addChat = (id, timestamp, body) => {
    const payload = body ? inbound(id, manualPhone, { timestamp: String(timestamp), text: { body } }) :
      image(id, manualPhone, null);
    payload.entry[0].changes[0].value.messages[0].timestamp = String(timestamp);
    store.ingest(metaMessages(payload, localMeta));
  };
  addChat('other-address', 1797350340, 'Alamat penuh: No. 22, Jalan Seloka, Taman TTDI Jaya\nSewa RM 2000.');
  addChat('other-photo', 1797350341);
  addChat('target-address', 1797350390, 'Alamat penuh: No. 23, Jalan KB15, Kita Bayu Cybersouth\nSewa RM 2000.');
  addChat('target-photo', 1797350391);
  addChat('later-address', 1797350392, 'Alamat penuh: No. 24, Jalan Lain, Taman TTDI Jaya');
  addChat('later-photo', 1797350393);
  const manualId = store.openWhatsAppOwnerCase(manualPhone, { owner: 'Owner Contoh', transaction: 'WTL',
    listing: archivedListing, type: 'Terrace house', area: 'Kita Bayu Cybersouth' }, 'QA');
  client.create = async (phone, name, stillAllowed) => {
    assert.equal(phone, manualPhone);
    assert.ok(stillAllowed());
    return { state: 'created' };
  };
  await savePendingContacts(store, staff, undefined, manualPhone);
  const loaded = [];
  await archiveConfirmedOwners(store, staff, { ...options,
    request: async () => new Response('', { status: 403 }),
    loadImage: async id => { loaded.push(id); return ['image/png', png]; }
  }, undefined, manualPhone);
  assert.deepEqual(loaded, ['target-photo']);
  const manualArchive = ownerDriveStatus(store, 'aina', manualId);
  assert.equal(manualArchive.photos, 1);
  assert.equal(manualArchive.details, 2);
  const manualRaw = files.find(file => manualArchive.whatsappFolder.endsWith('/' + file.id));
  const manualText = files.find(file => file.parents?.includes(manualRaw.id) && file.mimeType === 'text/plain').bytes.toString();
  assert.match(manualText, /Jalan KB15/);
  assert.match(manualText, /Ruang tamu rekaan/);
  assert.doesNotMatch(manualText, /TTDI Jaya/);
  assert.equal(store.get('SELECT case_id FROM messages WHERE id = ?', 'target-photo').case_id, null);
  assert.throws(() => selectStage2ChatPhoto(store, noLinkPhone, manualId, 'outside-review', 'QA'), /this conversation/);
  selectStage2ChatPhoto(store, manualPhone, manualId, 'later-photo', 'QA');
  selectStage2ChatPhoto(store, manualPhone, manualId, 'later-photo', 'QA');
  const extraPhoto = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc0000003010100c9fe92ef0000000049454e44ae426082', 'hex');
  await archiveConfirmedOwners(store, staff, { ...options,
    request: async () => new Response('', { status: 403 }),
    loadImage: async id => ['image/png', id === 'later-photo' ? extraPhoto : png]
  }, undefined, manualPhone);
  const { photos: exportedPhotos } = await stage2ChatDraftFiles(url => client.driveRequest(url),
    manualArchive.link, 'mudah:99000116', false);
  const checksum = createHash('md5').update(extraPhoto).digest('hex');
  assert.equal(exportedPhotos.filter(photo => photo.md5Checksum === checksum).length, 1);
  assert.equal(exportedPhotos.find(photo => photo.md5Checksum === checksum).appProperties.nhcCaseId, manualId);
});
