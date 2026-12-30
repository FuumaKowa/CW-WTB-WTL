import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openStage2Archive, readDrivePhoto, verifyStage2DriveFile } from './google.js';
import { mudahListingSnapshot } from './mudah-url.js';
import { boundedBytes } from './media.js';
import { ownerStage2Status } from './stage2.js';
import { photoSceneLabels, propertyPhotoOrder } from './stage2-photo-order.js';
import { compareStage2Property, listingMoney, rentalPeriod } from './stage2-property-sources.js';
import { renderStage2Poster, renderStage2Video, stage2Cta, stage2Docx, verifyStage2Docx } from './stage2-render.js';

const wtsChannels = [
  'Telegram NHC COA Listing Subsale', 'Telegram NHC COA Listing New Project', 'Telegram NHC Auction Listing',
  'Telegram Group NHC Subsale', 'Telegram Group MGN Main', 'Telegram Group MGN Locality', 'PropertyGuru',
  'iProperty', 'PropMall', 'Mudah.my', 'Facebook Page Rumahlot', 'Facebook Page RumahBaru', 'Facebook Page RumahLelong',
  'Facebook Profile Rumahlot', 'Facebook Marketplace Rumahlot', 'Instagram Rumahlot', 'Threads', 'TikTok',
  'NHC Website', 'WhatsApp NHC Broadcast HotListing Locality', 'WhatsApp COA Hot Listing Locality',
  'Facebook Share Group', 'iBilik', 'SPEEDHOME'
];
const wtsExcluded = new Set([2, 3, 12, 13, 23, 24]);
const wtsExclusionReasons = {
  2: 'Channel projek baharu. Listing ini ialah WTS subsale.',
  3: 'Channel lelong. Listing ini ialah WTS subsale.',
  12: 'Halaman projek baharu. Listing ini ialah WTS subsale.',
  13: 'Halaman lelong. Listing ini ialah WTS subsale.',
  23: 'Channel sewaan. Listing ini untuk dijual.',
  24: 'Channel sewaan. Listing ini untuk dijual.'
};
const approvals = new Set(['APPROVE', 'APPROVE WITH CAVEATS']);
const rejected = new Set(['REVISE', 'REJECT']);
const choices = new Set([...approvals, 'REVISE', 'REJECT']);
const gatingPlatforms = new Set(['PropertyGuru', 'iProperty', 'PropMall', 'Mudah.my', 'iBilik', 'SPEEDHOME']);
const registers = ['D', 'S', 'N', 'Q', 'T', 'R', 'M', 'F', 'VP', 'A', 'H', 'P'];
const officialStatuses = new Set(['ADVERTISED', 'OWNER CONFIRMED', 'DOCUMENT VERIFIED', 'INDEPENDENTLY VERIFIED',
  'PHOTO OBSERVATION', 'PENDING VERIFICATION', 'CONFLICTING INFORMATION']);
const key = (subject, id) => 'stage2-content:' + subject + ':' + id;
const sha = input => createHash('sha256').update(input).digest('hex');
const md5 = input => createHash('md5').update(input).digest('hex');
const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const reportName = 'Master Marketing Report.docx';
const read = (store, name) => JSON.parse(store.get('SELECT value FROM settings WHERE key = ?', name)?.value ?? 'null');
const save = (store, name, data) =>
  store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', name, JSON.stringify(data));
const link = file => file.webViewLink ?? 'https://drive.google.com/file/d/' + file.id + '/view';
const now = () => new Date().toISOString();
const rm = amount => 'RM ' + new Intl.NumberFormat('ms-MY').format(amount);
const code = index => 'CW' + String(index + 1).padStart(2, '0');

async function searchPublicCandidates(address, original, transaction, request = fetch) {
  const endpoint = URL.parse(address);
  if (!endpoint || endpoint.username || endpoint.password ||
      !(endpoint.protocol === 'https:' || (endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1')))
    throw Error('Configure an HTTPS or local SearXNG endpoint.');
  const details = JSON.parse(original.evidence);
  const area = details.Area;
  if (typeof area !== 'string' || !area.trim()) return [];
  const subject = [details['Property type'], area].filter(Boolean).join(' ').slice(0, 150);
  const queries = [
    ['Possible duplicate advertisement', subject + ' ' + (transaction === 'WTL' ? 'sewa' : 'dijual')],
    ['Comparable or rental listing', subject + ' Malaysia asking price property listing'],
    ['Actual transaction source', subject + ' Malaysia recorded property transactions'],
    ['Location or access evidence', area.slice(0, 100) + ' Malaysia transport facilities development']
  ];
  const answers = await Promise.allSettled(queries.map(async ([kind, query]) => {
    const url = new URL(endpoint);
    url.searchParams.set('q', query);
    url.searchParams.set('format', 'json');
    const reply = await request(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
    const data = JSON.parse((await boundedBytes(reply, 1024 * 1024)).toString('utf8'));
    return (data.results ?? []).slice(0, 6).flatMap(result => {
      const source = URL.parse(typeof result.url === 'string' ? result.url : '');
      if (!source || source.protocol !== 'https:' || source.username || source.password ||
          (source.origin + source.pathname === new URL(original.url).origin + new URL(original.url).pathname)) return [];
      return [{ register: 'Q', status: 'PENDING VERIFICATION', observed: now().slice(0, 10), url: source.href,
        finding: kind + ': ' + String(result.title ?? '').slice(0, 180),
        evidence: 'Search result snippet, requires source inspection: ' + String(result.content ?? '').slice(0, 400) }];
    });
  }));
  if (!answers.some(answer => answer.status === 'fulfilled')) throw Error('The research search service is unavailable.');
  return [...new Map(answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : [])
    .map(row => { const url = new URL(row.url); return [url.origin + url.pathname, row]; })).values()];
}

export function stage2ContentStatus(store, subject, id) {
  const content = read(store, key(subject, id));
  if (!content) return null;
  const photos = ownerStage2Status(store, subject, id);
  const item = store.view(id);
  const current = Boolean(photos && photos.batch === content.batch && item.reviewVersion === content.reviewVersion &&
    item.reference === content.reference);
  return { ...content, current, mediaCurrent: current && photosReady(photos),
    researchDraft: read(store, key(subject, id) + ':inputs')?.research ?? [] };
}

function photosReady(photo) {
  return photo.state === 'review' && Boolean(photo.assets?.length) && !rejected.has(photo.decision?.value);
}

export function stage2ContentInput(store, subject, id, kind, payload, operator) {
  store.transaction(() => {
    const content = stage2ContentStatus(store, subject, id);
    const inputKey = key(subject, id) + ':inputs';
    const input = read(store, inputKey) ?? {};
    if (content?.current && content.final?.value?.startsWith('APPROVE')) throw Error('The closed revision is locked.');
    if (kind === 'research') {
      if (!Array.isArray(payload) || payload.length > 100) throw Error('Submit up to 100 research entries.');
      input.research = payload.map(row => {
        const url = URL.parse(typeof row?.url === 'string' ? row.url : '');
        if (!registers.includes(row?.register) || !url || url.protocol !== 'https:' || url.username || url.password ||
            !officialStatuses.has(row.status) || typeof row.finding !== 'string' || !row.finding.trim() ||
            row.finding.length > 500 || typeof row.evidence !== 'string' || !row.evidence.trim() ||
            row.evidence.length > 1000 || !/^\d{4}-\d{2}-\d{2}$/.test(row.observed ?? '') ||
            !Number.isFinite(Date.parse(row.observed)) || (row.amount != null && !(Number.isFinite(row.amount) && row.amount > 0)) ||
            (row.areaSqft != null && !(Number.isFinite(row.areaSqft) && row.areaSqft > 0)) ||
            (row.register === 'T' && row.amount != null && !['INDIVIDUAL', 'AGGREGATE'].includes(row.transactionScope)))
          throw Error('Every research entry needs a register, HTTPS source, finding, evidence, date and valid verification status.');
        return { register: row.register, url: url.href, status: row.status, finding: row.finding.trim(),
          evidence: row.evidence.trim(), observed: row.observed, amount: row.amount, areaSqft: row.areaSqft,
          transactionScope: row.transactionScope, independent: row.independent === true,
          marketingEligible: ['DOCUMENT VERIFIED', 'INDEPENDENTLY VERIFIED', 'OWNER CONFIRMED'].includes(row.status) &&
            ['F', 'VP', 'A', 'H', 'P'].includes(row.register) && row.marketingEligible === true };
      });
      input.researchReviewed = true;
    } else if (kind === 'price') {
      const property = store.view(id).review.property;
      const rental = store.view(id).review.transaction === 'WTL';
      if (!content?.priceReview || property.priceMyr !== content.priceReview.marketing ||
          !payload?.evidence?.trim() || payload.evidence.length > 1500 ||
          (rental && !['month', 'year', 'acre-month', 'acre-year', 'lease'].includes(payload.period)) ||
          payload.revision !== content.revision) throw Error('Supply current evidence confirming the marketing price.');
      input.price = { ...content.priceReview, period: rental ? payload.period : null, evidence: payload.evidence.trim(), operator, at: now() };
    } else {
      if (!content?.current || content.revision !== payload?.revision) throw Error('Refresh the current Stage 2 revision first.');
      if (kind === 'platforms') {
        const expected = content.channels?.filter(channel => channel.applicable && gatingPlatforms.has(channel.name)) ?? [];
        if (!content.copy || !expected.every(channel => ['YES', 'NO'].includes(payload.decisions?.[channel.id])))
          throw Error('Record YES or NO for each applicable platform first.');
        input.platforms = { revision: content.copy.hash, values: Object.fromEntries(expected.map(channel =>
          [channel.id, payload.decisions[channel.id]])) };
      } else {
        const asset = content[kind];
        const value = payload.value;
        const notes = typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 2000) : '';
        if (!['poster', 'video', 'report'].includes(kind) || !asset?.hash || asset.hash !== payload.hash ||
            !choices.has(value) || (value !== 'APPROVE' && !notes)) throw Error('Review the current file and supply notes where required.');
        if (kind === 'report' && content.caveats?.length && value === 'APPROVE')
          throw Error('Use APPROVE WITH CAVEATS to acknowledge outstanding verification.');
        input.decisions = { ...input.decisions, [kind]: {
          hash: asset.hash, value, notes, operator, at: now()
        } };
      }
    }
    store.audit(id, operator, 'stage2-content-' + kind, { previous: read(store, inputKey), next: input });
    save(store, inputKey, input);
  });
}

function researchRegister(original, staffRows) {
  const originals = original ? [original] : [];
  const duplicates = new Set([...originals, ...staffRows.filter(row => ['D', 'Q'].includes(row.register))]
    .map(row => new URL(row.url).origin + new URL(row.url).pathname));
  const seen = new Set();
  const counts = {};
  return [...originals, ...staffRows].map(row => {
    const url = new URL(row.url);
    const source = url.origin + url.pathname;
    let register = row.register;
    if (['S', 'N', 'T', 'R'].includes(register)) {
      const comparable = register + ':' + source;
      if (duplicates.has(source) || seen.has(comparable) ||
          (['S', 'N'].includes(register) && (seen.has('S:' + source) || seen.has('N:' + source))) ||
          (register !== 'T' && !row.independent)) register = 'Q';
      else seen.add(comparable);
    }
    counts[register] = (counts[register] ?? 0) + 1;
    return { ...row, register, id: register + String(counts[register]).padStart(2, '0') };
  });
}

function marketStats(rows, register) {
  const selected = rows.filter(row => row.register === register && row.amount &&
    (register === 'T' ? row.transactionScope === 'INDIVIDUAL' && ['INDEPENDENTLY VERIFIED', 'DOCUMENT VERIFIED'].includes(row.status) :
      ['ADVERTISED', 'OWNER CONFIRMED', 'INDEPENDENTLY VERIFIED', 'DOCUMENT VERIFIED'].includes(row.status)));
  const figures = selected.map(row => row.amount).sort((a, b) => a - b);
  if (!figures.length) return 'NO USABLE EVIDENCE';
  const median = values => {
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
  };
  const perSqft = selected.filter(row => row.areaSqft > 0).map(row => row.amount / row.areaSqft).sort((a, b) => a - b);
  return [figures.length + ' eligible records', 'Min ' + rm(figures[0]), 'Max ' + rm(figures.at(-1)),
    'Median ' + rm(median(figures)), 'Mean ' + rm(figures.reduce((sum, amount) => sum + amount, 0) / figures.length),
    ...(perSqft.length ? ['Median ' + rm(median(perSqft)) + '/sqft (' + perSqft.length + ' records)'] : [])].join(' | ');
}

function buildCopy(item, channelMap, rows, period) {
  const property = item.review.property ?? {};
  const lets = item.review.transaction === 'WTL';
  const action = lets ? 'Untuk Disewa' : 'Untuk Dijual';
  const units = { month: ' / bulan', year: ' / tahun', 'acre-month': ' / ekar / bulan',
    'acre-year': ' / ekar / tahun', lease: ' / tempoh pajakan' };
  const price = Number.isFinite(property.priceMyr) ? rm(property.priceMyr) + (lets ? units[period] ?? '' : '') : 'Harga dalam semakan';
  const seo = [];
  const phrases = lets ? ['untuk disewa', 'sewa', 'iklan sewa', 'cari sewa', 'senarai sewa', 'for rent',
    'rental', 'property rental', 'rental listing', 'find rentals', 'maklumat sewaan', 'harga sewa',
    'tawaran sewa', 'sewaan hartanah', 'unit untuk disewa', 'available for rent', 'asking rent',
    'rental price', 'rental property search', 'letting listing'] : ['untuk dijual', 'jualan', 'iklan jualan',
    'cari hartanah dijual', 'senarai jualan', 'for sale', 'sale', 'property sale', 'sale listing', 'find properties for sale',
    'maklumat jualan', 'harga jualan', 'tawaran hartanah', 'hartanah dijual', 'unit untuk dijual',
    'available for sale', 'asking price', 'property listing', 'property search', 'sale property details'];
  const combination = (...parts) => parts.filter(value => typeof value === 'string' && value.trim()).join(' ').trim().replace(/\s+/g, ' ');
  const bases = [...new Set([property.name, property.type, property.location,
    combination(property.name, property.location), combination(property.type, property.location),
    combination(property.name, property.type, property.location)].map(value => combination(value)).filter(Boolean))];
  for (const base of bases) for (const phrase of phrases) seo.push(base + ' ' + phrase);
  const keywords = [...new Map(seo.map(keyword => [keyword.toLowerCase(), keyword])).values()].slice(0, 60);
  const usp = [...new Map(rows.filter(row => row.marketingEligible && publicObservation(row.finding, item)).map(row => [row.finding.toLowerCase(),
    { point: row.finding, evidenceId: row.id, relevance: lets ? 'Prospective tenant' : 'Prospective buyer',
      status: row.status, eligible: true }])).values()].slice(0, 15);
  const audience = ['Rakan ejen', 'Rakan ejen', 'Rakan ejen', 'Rangkaian subsale', 'Rakan MGN', 'Rakan ejen setempat',
    'Carian hartanah', 'Semakan hartanah', 'Listing hartanah', 'Maklumat iklan', 'Hartanah pilihan', 'Projek hartanah',
    'Hartanah lelong', 'Perkongsian hartanah', 'Hartanah berdekatan', 'Dalam gambar', 'Info ringkas', 'Skrip video ringkas',
    'Penyenaraian NHC', 'Info setempat', 'Peluang kerjasama', 'Untuk komuniti setempat', 'Sewaan', 'Sewaan kediaman'];
  const drafts = channelMap.map((channel, index) => {
    if (!channel.applicable) return { ...channel, draft: null };
    const name = channel.name.toLowerCase();
    const isSearchListing = /propertyguru|iproperty|propmall|mudah|marketplace|ibilik|speedhome|website/.test(name);
    const isShort = /tiktok|threads|instagram/.test(name);
    const isAgent = /telegram|whatsapp/.test(name);
    const matchedKeywords = keywords.filter(value => value.toLowerCase().includes(property.location?.toLowerCase() ?? ''))
      .slice(0, 3);
    const selectedUsp = usp.slice(0, isShort ? 1 : 3);
    const highlights = selectedUsp.map(row => row.point);
    const heading = isSearchListing ? property.type + ' ' + action + ' di ' + property.location : action + ' | ' + property.name;
    const contact = stage2Cta + '\nhttps://wa.me/60193885057';
    const lines = [property.location, property.type, price];
    const appeal = audience[index];
    const connector = isAgent ? 'Hubungi untuk semakan maklumat dan kerjasama.' :
      /marketplace|share group/.test(name) ? 'Hubungi untuk semak ketersediaan dan atur sesi melihat.' :
        'Hubungi kami untuk maklumat lanjut.';
    const body = isShort ? [heading, lines.join(' · '), ...highlights, connector] : isSearchListing ?
      [heading, property.name, 'Lokasi: ' + property.location, 'Harga: ' + price, ...highlights, connector] :
      [index % 2 === 0 ? heading + ' — ' + appeal : appeal + ' — ' + heading,
        ...lines.map((value, field) => (index % 3 === 0 ? ['Lokasi', 'Jenis', 'Harga'][field] + ' ‒ ' : '• ') + value),
        ...highlights.map(value => '• ' + value), connector];
    return { ...channel, draft: [...body, contact].join('\n'), keywords: matchedKeywords, sources: selectedUsp.map(row => row.evidenceId) };
  });
  return { keywords, usp, drafts, action, price };
}

function publicObservation(text, item) {
  const identity = item.review.identity;
  const normalized = text.toLowerCase();
  const name = identity?.name?.trim().toLowerCase();
  return Boolean(text.trim()) && !/\b(?:\+?60|0)[\d ()-]{7,14}\d\b|\b[^\s@]+@[^\s@]+\.[^\s@]+/u.test(text) &&
    !(name && normalized.includes(name) && /\bowner\b|\bpemilik\b|\bcontact\b/.test(normalized));
}

const actions = [
  'Confirm the owner’s preferred name', 'Confirm legal ownership', 'Confirm authority to transact', 'Confirm availability',
  'Reconcile the authorised price', 'Record negotiability', 'Verify title type', 'Verify tenure and expiry',
  'Check restrictions and eligibility', 'Verify registered area and measurements', 'Confirm lot or unit identification',
  'Verify access and parking', 'Check occupancy and possession terms', 'Confirm fittings and furnishing',
  'Ask about condition and defects', 'Verify recurring charges', 'Verify utilities and facilities',
  'Resolve duplicate listings and conflicting particulars', 'Record agency fee and applicable terms',
  'Compare the raw details against the original listing', 'Record the source of each property photo', 'Retain original watermarks',
  'Review publication requirements separately', 'Check channel eligibility', 'Record unresolved items in the project register'
];

function configChannels(transaction, config, propertyType) {
  const supplied = config.channels?.[transaction];
  if (!supplied && transaction === 'WTS') return wtsChannels.map((name, index) =>
    ({ id: code(index), name, applicable: !wtsExcluded.has(index + 1), reason: wtsExclusionReasons[index + 1] }));
  if (!Array.isArray(supplied) || supplied.length !== 24 ||
      supplied.some((row, index) => row?.id !== code(index) || typeof row.name !== 'string' ||
        !row.name.trim() || typeof row.applicable !== 'boolean')) return null;
  const category = propertyPhotoOrder(propertyType);
  return supplied.map(row => {
    if (!row.applicable) return { ...row, reason: row.reason || 'Listing ini di luar skop channel dalam daftar rasmi.' };
    if (Array.isArray(row.propertyTypes) && !row.propertyTypes.includes(category))
      return { ...row, applicable: false, reason: 'Kategori hartanah ini di luar skop channel dalam daftar rasmi.' };
    if (/^(?:ibilik|speedhome)$/i.test(row.name.trim()) && (transaction !== 'WTL' || category !== 'residential'))
      return { ...row, applicable: false, reason: 'Daftar NHC mengehadkan channel ini kepada sewaan kediaman.' };
    return row;
  });
}

export async function syncStage2Content(store, staff, root, shouldStop, caseId = null, env = process.env,
  { listingSnapshot = mudahListingSnapshot, posterRenderer = renderStage2Poster, videoRenderer = renderStage2Video,
    reportRenderer = stage2Docx, searchRequest = fetch } = {}) {
  const automation = staff.autoSaveAccount();
  if (!root || !automation?.client.status().drive) return;
  const { subject, client } = automation;
  const get = (...args) => {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) throw Error('The Drive account changed.');
    return client.driveRequest(...args);
  };
  const config = env.NHC_STAGE2_CONTENT_CONFIG ? JSON.parse(await readFile(env.NHC_STAGE2_CONTENT_CONFIG, 'utf8')) : {};
  const candidates = store.all(`SELECT r.case_id AS id, t.id AS clientId, t.name, checked.raw_link AS rawLink
    FROM owner_prospect_registrations r JOIN contacts t ON t.phone = r.phone
    JOIN owner_raw_checks checked ON checked.client_id = t.id
    JOIN settings a ON a.key = ? || r.case_id AND json_extract(a.value, '$.link') = checked.raw_link
    WHERE r.withdrawn_at IS NULL AND checked.details = 1 AND checked.photos = 1
    AND (? IS NULL OR r.case_id = ?)`, 'owner-drive:' + subject + ':', caseId, caseId);
  for (const candidate of candidates) {
    if (shouldStop()) return;
    const { id, clientId, name } = candidate;
    const item = store.view(id);
    const photo = ownerStage2Status(store, subject, id);
    if (item.review.status !== 'Active' || photo?.reviewVersion !== item.reviewVersion || !photo.report) continue;
    const stateKey = key(subject, id);
    const input = read(store, stateKey + ':inputs') ?? {};
    const previous = read(store, stateKey);
    if (!caseId && previous?.final?.value?.startsWith('APPROVE') && previous.reviewVersion === item.reviewVersion && previous.reference === item.reference &&
        previous.batch === photo.batch && photosReady(photo)) continue;
    const state = { ...previous, reviewVersion: item.reviewVersion, reference: item.reference, batch: photo.batch, blockers: [], caveats: [],
      status: 'Running' };
    const reasons = state.blockers;
    const persist = () => save(store, stateKey, state);
    const check = () => {
      const current = ownerStage2Status(store, subject, id);
      const currentCase = store.view(id);
      if (shouldStop() || currentCase.reviewVersion !== item.reviewVersion || currentCase.reference !== item.reference ||
          current?.batch !== photo.batch ||
          JSON.stringify(current?.decision) !== JSON.stringify(photo.decision) ||
          read(store, stateKey + ':inputs') && sha(JSON.stringify(read(store, stateKey + ':inputs'))) !== sha(JSON.stringify(input)))
        throw Error('Stage 2 inputs changed while work was running.');
    };
    try {
      if (caseId || !state.original || state.original.url !== item.listing ||
          (state.original.status === 'PENDING VERIFICATION' && Date.now() - (state.original.checkedAt ?? 0) > 15 * 60_000)) {
        const url = URL.parse(item.listing ?? '');
        if (url && url.protocol === 'https:' && ['www.mudah.my', 'mudah.my'].includes(url.hostname)) {
          const previousOriginal = state.original?.url === url.href && state.original.status === 'ADVERTISED' ? state.original : null;
          state.original = { register: 'D', url: url.href, finding: 'Original advertisement', observed: now().slice(0, 10) };
          try {
            const snapshot = await listingSnapshot(url.href);
            const advertisedText = snapshot.details?.['Asking price'];
            const advertised = listingMoney(advertisedText);
            state.original = { ...state.original, status: 'ADVERTISED', evidence: JSON.stringify(snapshot.details),
              ...(advertised && { amount: advertised }), period: rentalPeriod(advertisedText ?? '') };
          } catch {
            state.original = previousOriginal
              ? { ...previousOriginal, refreshFailed: true, checkedAt: Date.now() }
              : { ...state.original, status: 'PENDING VERIFICATION', evidence: 'Original listing unavailable.', checkedAt: Date.now() };
          }
        } else state.original = null;
      }
      check();
      const facts = await compareStage2Property(get, item, candidate.rawLink, state.original);
      const property = facts.property;
      const rental = item.review.transaction === 'WTL';
      const resolved = input.price && input.price.marketing === item.review.property?.priceMyr &&
        input.price.advertised === state.original?.amount && input.price.evidence;
      const period = resolved ? input.price.period : facts.period;
      const sourcedPrice = resolved ? input.price.marketing : facts.price;
      const marketing = !rental || period ? sourcedPrice : null;
      const draftItem = { ...item, review: { ...item.review, property: { ...property, priceMyr: marketing } } };
      let factNotes = facts.notes;
      if (resolved) factNotes = facts.notes.filter(note => !note.startsWith('Price or rental terms differ'))
        .concat('The recorded factual correction reconciled a source discrepancy.');
      state.priceReview = null;
      check();
      const listingRecord = state.original ? Object.fromEntries(Object.entries(state.original).filter(([field]) => field !== 'checkedAt')) : null;
      const searchKey = sha(JSON.stringify([env.NHC_STAGE2_SEARCH_URL, listingRecord, item.review.transaction]));
      if (env.NHC_STAGE2_SEARCH_URL && state.original?.status === 'ADVERTISED' &&
          (state.search?.key !== searchKey || (caseId && state.search?.error))) {
        try {
          state.search = { key: searchKey, rows: await searchPublicCandidates(env.NHC_STAGE2_SEARCH_URL,
            state.original, item.review.transaction, searchRequest) };
        } catch (error) {
          state.search = { key: searchKey, error: true, rows: [] };
          console.error('Stage 2 research for %s: %s', clientId, error.message);
        }
      }
      if (state.search?.key !== searchKey) state.search = null;
      const reviewed = input.research ?? [];
      const reviewedUrls = new Set(reviewed.map(row => {
        const url = new URL(row.url);
        return url.origin + url.pathname;
      }));
      const candidates = (state.search?.rows ?? []).filter(row => {
        const url = new URL(row.url);
        return !reviewedUrls.has(url.origin + url.pathname);
      });
      const rows = researchRegister(listingRecord, [...reviewed, ...candidates]);
      const layout = env.NHC_STAGE2_POSTER_TEMPLATE ? await readFile(env.NHC_STAGE2_POSTER_TEMPLATE, 'utf8') : '';
      const channels = configChannels(item.review.transaction, config, property.type);
      const insights = env.NHC_STAGE2_LOCAL_MODEL === 'YES';
      const theme = /land|tanah/i.test(property.type ?? '') ?
        { background: '#343529', accent: '#e9ca95' } : { background: '#142b47', accent: '#f3dfb0' };
      const revision = sha(JSON.stringify(['content-express-v4', id, item.reference, item.reviewVersion, photo.batch,
        photo.decision, layout, channels, insights, rows, input.price, facts])).slice(0, 20);
      const inputsHash = sha(JSON.stringify(['consent-free-report-v1', input]));
      if (!caseId && previous?.revision === revision && previous.final?.mode === 'automatic' &&
          previous.report?.name === reportName && previous.final.inputsHash === inputsHash &&
          previous.posterVersionedId === previous.poster?.fileId) continue;
      if (previous?.revision && previous.revision !== revision) {
        save(store, stateKey + ':history:' + previous.revision, previous);
        Object.assign(state, { research: null, uspSeo: null, poster: null, video: null, copy: null,
          copyReport: null, copyFiles: null, report: null, final: null });
      }
      const version = previous?.revision === revision ? previous.version ?? 1 : (previous?.version ?? 0) + 1;
      Object.assign(state, { revision, version, channels, researchCount: rows.length });
      persist();
      const archive = await openStage2Archive(store, get, root, { id: clientId, name });
      const folder = await archive.subfolder('Content ' + revision);
      state.folder = folder.link;
      const artifact = async (label, filename, mimeType, produce, mediaFolder) => {
        if (state[label]) return state[label];
        check();
        const result = await produce();
        check();
        const destination = mediaFolder ? await archive.subfolder(mediaFolder) : folder;
        check();
        const saved = await destination.putVersionedPhoto(filename, mimeType, result.bytes, label === 'poster' ? { nhcCaseId: id } : {});
        if (saved.md5Checksum !== md5(result.bytes)) throw Error('Drive checksum did not confirm ' + filename + '.');
        const { bytes, ...data } = result;
        state[label] = { ...data, fileId: saved.id, name: filename, url: link(saved),
          hash: sha(bytes), md5: saved.md5Checksum, size: bytes.length, ...(mediaFolder && { folder: destination.link }) };
        persist();
        return state[label];
      };
      const base = item.reference || 'Client ' + clientId;
      const sortPhotos = photo.assets ?? [];
      const advertised = state.original?.amount;
      const productionReady = Boolean(item.reference && ['WTL', 'WTS'].includes(item.review.transaction) &&
        property.name && property.location && property.type && !facts.transactionConflict &&
        (facts.sources.length || state.original?.status === 'ADVERTISED'));
      const text = buildCopy(draftItem, channels ?? [], rows, period);
      const evidence = rows.map(row => row.id + ' | ' + row.status + ' | ' + row.finding + ' | ' + row.url +
        ' | ' + row.observed + ' | ' + row.evidence + (row.amount ? ' | ' + rm(row.amount) : '') +
        (row.areaSqft ? ' | ' + row.areaSqft + ' sqft' : '') +
        (row.amount && row.areaSqft ? ' | ' + rm(row.amount / row.areaSqft) + '/sqft' : '') +
        (row.transactionScope ? ' | ' + row.transactionScope : ''));
      const stats = [
        'Independent asking listings: ' + marketStats(rows, 'S'),
        'Reported rental listings: ' + marketStats(rows, 'R'),
        'Verified individual actual transactions: ' + marketStats(rows, 'T')
      ];
      await artifact('research', base + ' - Market Research & Analysis - V' + version + '.txt', 'text/plain', async () => ({
        bytes: Buffer.from(['Market Research & Analysis', 'Reference: ' + base,
          'Property: ' + (property.name ?? 'Pending') + ' | ' + (property.location ?? 'Pending'),
          'Subject asking price: ' + (advertised ? rm(advertised) : 'Source unavailable'), '',
          'Raw detail sources: ' + (facts.sources.join(', ') || 'None readable'),
          ...facts.sourcesForPrice.map(row => row.source + ': ' + rm(row.price) + (row.period ? ' / ' + row.period : '')),
          ...factNotes, '',
          ...stats, '', 'Sources and verification status', ...(evidence.length ? evidence : ['No accessible source recorded.'])
        ].join('\n'))
      }), 'Research');
      await artifact('uspSeo', base + ' - USP & SEO Keyword - V' + version + '.txt', 'text/plain', async () => ({
        bytes: Buffer.from(['USP & SEO Keyword', 'Reference: ' + base, '', 'USP (' + text.usp.length + '/15)',
          ...(text.usp.length ? text.usp.map((row, index) => (index + 1) + '. ' + row.point + ' | Evidence: ' + row.evidenceId + ' | ' + row.status) :
            ['No verified USP evidence available.']), '', 'SEO Keywords (' + text.keywords.length + '/60)',
          ...text.keywords.map((value, index) => (index + 1) + '. ' + value), '', 'SOP HOLD | MARKETING HOLD'].join('\n'))
      }), 'Research');
      if (!state.original || state.original.status === 'PENDING VERIFICATION') state.caveats.push('Original advertisement could not be verified.');
      if (state.original?.refreshFailed)
        state.caveats.push('The latest attempt to open the original listing failed. The report uses the advertisement observed on ' +
          state.original.observed + '.');
      if (!rows.some(row => row.register === 'S')) state.caveats.push('Zero verified independent matches.');
      if (!rows.some(row => row.register === 'T' && ['DOCUMENT VERIFIED', 'INDEPENDENTLY VERIFIED'].includes(row.status)))
        state.caveats.push('Actual transaction data not verified or unavailable.');
      if (state.search?.error) state.caveats.push('The configured research search tool could not return candidates.');
      if (candidates.length) state.caveats.push(candidates.length + ' search candidates remain quarantined pending source review.');
      state.caveats.push(...factNotes);
      if (!productionReady) reasons.push(...(photo.reasons?.length ? photo.reasons :
        ['Listing identity or transaction details could not be established from the available sources.']));
      if (!channels) reasons.push('The official ' + item.review.transaction + ' CW01–CW24 channel map is required.');
      const copyFolder = await archive.subfolder('Copywriting');
      const copyRows = text.drafts.length ? text.drafts : Array.from({ length: 24 }, (_, index) =>
        ({ id: code(index), name: 'Daftar channel belum tersedia' }));
      const copyFiles = state.copyFiles ??= {};
      const results = [];
      for (const row of copyRows) {
        check();
        if (!channels) {
          results.push({ ...row, status: 'PENDING', reason: 'Daftar rasmi WTS/WTL belum dikonfigurasi.' });
        } else if (!row.applicable) {
          results.push({ ...row, status: 'NOT APPLICABLE', reason: row.reason });
        } else if (!productionReady) {
          results.push({ ...row, status: 'PENDING', reason: 'Butiran asas hartanah atau rujukan masih belum lengkap.' });
        } else {
          const filename = row.id + ' - ' + base + ' - V' + version + '.txt';
          const bytes = Buffer.from([row.id + ' — ' + row.name, 'DRAFT — MARKETING HOLD', '', row.draft,
            '', 'RUJUKAN DALAMAN', 'SEO: ' + (row.keywords.join(' | ') || 'Tiada kata kunci yang sepadan.'),
            'Bukti USP: ' + (row.sources.join(', ') || 'Tiada USP disahkan.'),
            'Market Research & Analysis: ' + state.research.url, 'USP & SEO Keyword: ' + state.uspSeo.url].join('\n') + '\n');
          try {
            if (!copyFiles[row.id]) {
              const file = await copyFolder.putVersionedPhoto(filename, 'text/plain', bytes);
              if (file.md5Checksum !== md5(bytes)) throw Error('Drive could not confirm the channel file checksum.');
              copyFiles[row.id] = { name: filename, url: link(file), fileId: file.id, hash: sha(bytes),
                md5: file.md5Checksum, size: bytes.length };
              persist();
            }
            results.push({ ...row, status: 'GENERATED', file: copyFiles[row.id] });
          } catch (error) {
            check();
            console.error('%s copywriting for %s: %s', row.id, clientId, error.message);
            results.push({ ...row, status: 'FAILED', reason: 'Fail TXT gagal dijana atau disahkan dalam Drive. Cuba semula.' });
          }
        }
      }
      const counts = Object.fromEntries(['GENERATED', 'NOT APPLICABLE', 'PENDING', 'FAILED']
        .map(status => [status, results.filter(row => row.status === status).length]));
      const cwReportName = '00 - Report CW - ' + base + ' - V' + version + '.txt';
      const cwReportBytes = Buffer.from(['00 - Report CW', 'Reference: ' + base,
          'Transaction: ' + (item.review.transaction ?? 'PENDING'), 'DRAFT — MARKETING HOLD', '',
          ...Object.entries(counts).map(([status, count]) => status + ': ' + count), '',
          ...results.map(row => [row.id, row.name, row.status, row.file?.url ?? row.reason].join(' | '))
        ].join('\n') + '\n');
      const report00 = await copyFolder.writeText(cwReportName, 'stage2-cw-report-' + revision, cwReportBytes);
      if (report00.md5Checksum !== md5(cwReportBytes)) throw Error('Drive could not verify 00 - Report CW.');
      state.copyReport = { name: cwReportName, fileId: report00.id, url: link(report00), folder: copyFolder.link, counts,
        md5: report00.md5Checksum, hash: sha(cwReportBytes), size: cwReportBytes.length };
      state.copy = counts.PENDING || counts.FAILED ? null : {
        hash: sha(text.drafts.map(row => row.id + ' ' + row.name + '\n' + (row.draft ?? 'N/A')).join('\n\n'))
      };
      if (counts.FAILED) reasons.push(counts.FAILED + ' channel draft(s) could not be saved in Drive.');
      if (text.keywords.length !== 60) state.caveats.push('Only ' + text.keywords.length + ' distinct SEO phrases are available.');
      if (text.usp.length !== 15) state.caveats.push('Only ' + text.usp.length + ' evidence-supported USPs are available.');
      const decisions = input.decisions ?? {};
      const usable = step => Boolean(state[step] &&
        !(decisions[step]?.hash === state[step].hash && rejected.has(decisions[step].value)));
      if (!photosReady(photo)) reasons.push(rejected.has(photo.decision?.value) ?
        'Replace the previously rejected photo batch.' : 'The edited photo batch is still pending.');
      if (!layout) reasons.push('Configure the approved master poster template.');
      const media = async asset => ({ ...asset, bytes: await readDrivePhoto(get, asset.fileId) });
      if (productionReady && layout && photosReady(photo)) {
        await artifact('poster', base + '_Poster_V' + version + '.png', 'image/png', async () => ({
          bytes: await posterRenderer(layout, {
            title: property.name, location: property.location, type: property.type,
            price: text.price, action: text.action, ...theme
          }, (await media(sortPhotos[0])).bytes)
        }));
        if (!usable('poster')) reasons.push('Replace the previously rejected poster.');
      }
      if (productionReady && photosReady(photo) && usable('poster')) {
        const photoNotes = input.research?.filter(row => row.status === 'PHOTO OBSERVATION') ?? [];
        const caption = [property.name, property.location, text.price, stage2Cta]
          .map(line => line.slice(0, 38)).join('\n');
        await artifact('video', base + '_Video_V' + version + '.mp4', 'video/mp4', async () => {
          const scenes = [];
          for (const [index, asset] of sortPhotos.entries()) {
            check();
            const source = await media(asset);
            const verified = photoNotes.find(row => row.evidence === asset.originalId && publicObservation(row.finding, item))?.finding;
            scenes.push({ ...source, caption: verified?.slice(0, 36) ??
              (asset.scene && asset.scene !== 'other' ? photoSceneLabels[asset.scene] : 'Photo ' + (index + 1)) });
          }
          return videoRenderer(scenes, (await media(state.poster)).bytes, caption, theme);
        }, 'Video');
        if (!usable('video')) reasons.push('Replace the previously rejected video.');
      }
      const platformRows = (channels ?? []).filter(row => row.applicable && gatingPlatforms.has(row.name));
      state.platformDecisions = Object.fromEntries(platformRows.map(row => [row.id,
        state.copy && input.platforms?.revision === state.copy.hash ? input.platforms.values[row.id] ?? 'INCLUDED' : 'INCLUDED']));
      state.decisions = Object.fromEntries(Object.entries(decisions).filter(([step, value]) => state[step]?.hash === value.hash));
      if (productionReady && layout && photosReady(photo) && usable('poster') && usable('video') && state.copy &&
          state.research && state.uspSeo && state.copyReport) {
        const platform = state.platformDecisions;
        const reportVersion = sha(JSON.stringify(['verified-master-v2', revision, platform, decisions.poster, decisions.video,
          state.poster.hash, state.video.hash, state.research.hash, state.uspSeo.hash, state.copyReport.hash])).slice(0, 12);
        if (state.pendingReportVersion !== reportVersion || (state.report && state.report.reportVersion !== reportVersion)) {
          if (state.report) save(store, stateKey + ':report:' + state.report.hash, state.report);
          state.reportNumber = (state.reportNumber ?? 0) + 1;
          state.pendingReportVersion = reportVersion;
          state.report = null;
          persist();
        }
        const staffName = config.assignments?.[base] ?? 'Luqman Hakim (NHC default)';
        const review = item.review;
        const calculations = [
          ...(marketing > 0 && Number.isFinite(property.areaSqft) && property.areaSqft > 0 ?
            ['Price per recorded sqft: ' + rm(marketing / property.areaSqft)] : []),
          ...(marketing > 0 && rental && period === 'month' ? ['Annual equivalent: ' + rm(marketing * 12) + ' (12 months at the sourced rent)'] : []),
          'Agency fees and SST are pending documented terms unless recorded in the agency verification.'
        ];
        const caveats = state.caveats.map((entry, index) => 'C' + String(index + 1).padStart(2, '0') + ' ' + entry);
        const verifyAndRead = async (asset, mimeType) => {
          const file = await verifyStage2DriveFile(get, asset, mimeType);
          const bytes = await readDrivePhoto(get, asset.fileId);
          if (!bytes.length || md5(bytes) !== file.md5Checksum || (asset.hash && sha(bytes) !== asset.hash))
            throw Error('Output checksum changed for ' + asset.name + '.');
          return bytes;
        };
        const photos = [];
        for (const asset of sortPhotos) {
          check();
          photos.push({ ...asset, bytes: await verifyAndRead(asset, 'image/jpeg') });
        }
        const poster = { ...state.poster, bytes: await verifyAndRead(state.poster, 'image/png') };
        const videoInfo = await verifyStage2DriveFile(get, state.video, 'video/mp4');
        if (!state.video.qa || !Number.isFinite(state.video.duration) || Math.abs(state.video.duration - 45) > 0.1 ||
            !state.video.format || !(Number(videoInfo.size ?? state.video.size) > 0))
          throw Error('The video technical verification is incomplete.');
        const researchText = (await verifyAndRead(state.research, 'text/plain')).toString('utf8');
        const uspSeoText = (await verifyAndRead(state.uspSeo, 'text/plain')).toString('utf8');
        const cwText = (await verifyAndRead(state.copyReport, 'text/plain')).toString('utf8');
        const generated = results.filter(row => row.status === 'GENERATED');
        if (generated.length !== counts.GENERATED || results.length !== 24)
          throw Error('The copywriting register is incomplete.');
        for (const row of generated) await verifyStage2DriveFile(get, row.file, 'text/plain');
        const assets = [...photos, poster];
        const reportLinks = [
          { name: 'Open marketing video (MP4)', url: state.video.url },
          { name: 'Open Market Research & Analysis', url: state.research.url },
          { name: 'Open USP & SEO Keyword', url: state.uspSeo.url },
          { name: 'Open 00 - Report CW', url: state.copyReport.url },
          ...generated.map(row => ({ name: row.id + ' — ' + row.name, url: row.file.url }))
        ];
        if (!state.report) {
          const bytes = await reportRenderer([
              ['Master Marketing Report', base + '\n' + property.name + '\nInternal output — Express Mode'],
              ['Executive summary', [property.name, property.location, text.action, text.price, state.caveats.length +
                ' caveats recorded', 'SOP HOLD | MARKETING HOLD'].join('\n')],
              ['Registration and assignment', [clientId, item.review.transaction, 'Assigned staff: ' + staffName,
                ...(item.os ? ['Legacy OS reference: ' + item.os] : [])].join('\n')],
              ['Property facts and original listing', [JSON.stringify(property), 'Raw details: ' + (facts.sources.join(', ') || 'Unavailable'),
                state.original?.url ?? 'Original listing pending or unavailable',
                state.original?.status ?? 'PENDING VERIFICATION', state.original?.evidence ?? ''].join('\n')],
              ...(Object.keys(review.stage2Specifications ?? {}).length ? [['Staff-recorded property details',
                Object.entries(review.stage2Specifications).map(([label, value]) => label + ': ' + value).join('\n')]] : []),
              ['Owner and listing', [JSON.stringify(review.identity ?? {}), 'Availability: ' + (review.availability?.evidence ?? 'Pending'),
                'Stage 2 prepared internally using archived source materials.',
                'Watermark policy: retain watermarks', 'Agency terms: ' + (review.agency?.terms ?? 'Pending')].join('\n')],
              ['Marketing price and calculations', [text.price, ...calculations].join('\n')],
              ['Original and edited photo register', sortPhotos.map(asset => asset.originalName + ' → ' + asset.name + ' | ' + asset.link).join('\n')],
              ['Video technical register', [state.video.name, state.video.format, state.video.duration + ' seconds',
                state.video.size + ' bytes', state.video.url, state.video.qa].join('\n')],
              ['Market Research & Analysis', researchText],
              ...registers.map(register => [register + '-Series Research Register',
                evidence.filter(line => line.startsWith(register) && /\d/.test(line.charAt(register.length))).join('\n') || 'No supported entries recorded.']),
              ['USP & SEO Keyword', uspSeoText],
              ['Marketing approach', 'Use the authorised price and evidence-supported particulars. Resolve the listed caveats before considering publication.'],
              ['00 - Report CW', cwText],
              ['CW01–CW24 and channel eligibility',
                text.drafts.map(row => row.id + ' ' + row.name + ' | ' +
                (row.draft && platform[row.id] !== 'NO' ? 'Included for internal preparation' : 'N/A') + '\n' +
                (row.draft ? (platform[row.id] === 'NO' ? 'Excluded original draft — audit only\n' : '') + row.draft : 'N/A')).join('\n\n')],
              ['Verification caveats', caveats.join('\n')],
              ['Assigned staff actions', actions.map((action, index) => (index + 1) + '. ' + action).join('\n')],
              ['Recorded decisions and technical QA', [JSON.stringify(photo.decision), JSON.stringify(decisions.poster), JSON.stringify(decisions.video),
                'Photos and poster are embedded. The linked MP4 remains in the video folder. Drive checksums and the Word package were checked by the worker.',
                'SOP HOLD | MARKETING HOLD | NOT POSTED | NOT SENT', 'Nilai Harta Consultant Sdn Bhd | VE(1) 0134'].join('\n')]
            ], assets, reportLinks);
          verifyStage2Docx(bytes, assets.length, reportLinks.length);
          check();
          const reportFolder = await archive.subfolder('Report');
          const uploaded = await reportFolder.writeManagedFile(reportName, 'stage2-master-report', docxMime, bytes, { nhcCaseId: id });
          if (uploaded.md5Checksum !== md5(bytes)) throw Error('Drive could not verify the Master Marketing Report upload.');
          state.report = { name: reportName, fileId: uploaded.id, url: link(uploaded), folder: reportFolder.link,
            hash: sha(bytes), md5: uploaded.md5Checksum, size: bytes.length, reportVersion };
          persist();
        }
        check();
        await verifyStage2DriveFile(get, state.report, docxMime);
        if (usable('report')) state.final = { mode: 'automatic', at: state.final?.at ?? now(), reportHash: state.report.hash, inputsHash };
        else reasons.push('Replace the previously rejected report.');
      }
      if (reasons.length) state.final = null;
      if (state.final && state.posterVersionedId !== state.poster.fileId) {
        check();
        const finalPoster = await archive.groupStage2Media('Poster', id, [state.poster], state.folder);
        state.poster.folder = finalPoster.folder;
        state.posterVersionedId = state.poster.fileId;
      }
      state.status = state.final ? (state.caveats.length ? 'Completed with Caveats — Not Posted' : 'Completed — Not Posted') :
        reasons.length ? 'Pending Inputs' : 'Running';
      state.decisions = Object.fromEntries(Object.entries(decisions).filter(([step, value]) => state[step]?.hash === value.hash));
      check();
      persist();
    } catch (error) {
      if (!shouldStop()) {
        console.error('Stage 2 content for %s: %s', clientId, error.message);
        state.final = null;
        state.status = 'Blocked';
        reasons.push('A content file could not be generated or verified. Check the worker log and retry.');
        persist();
      }
    }
  }
}
