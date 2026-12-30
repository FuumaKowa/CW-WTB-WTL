import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mudahLinks } from './domain.js';
import { openRawArchive, verifyOwnerRawFiles, writeClientSummary } from './google.js';
import { renderClientSummary } from './client-summary.js';
import { verifyImage, writeAsset } from './media.js';
import { mudahListingSnapshot, mudahUrlFields } from './mudah-url.js';
import { detectOwnerChatMaterials } from './owner-chat-material.js';
import { contactProspects } from './prospects.js';
import { answersPropertyQuestion, givesPropertyDetails } from './whatsapp-property.js';

const keyFor = (subject, id) => 'owner-drive:' + subject + ':' + id;
const digest = value => createHash('sha256').update(value).digest('hex');
const read = (store, key) => store.get('SELECT value FROM settings WHERE key = ?', key)?.value;

export function ownerDriveStatus(store, subject, id) {
  const value = read(store, keyFor(subject, id));
  return value ? JSON.parse(value) : null;
}

async function stageMudah(store, candidate, prospect, listingId, rights, reviewed, request, check) {
  const folder = join(store.directory, 'automation', candidate.clientId, 'raw', 'Raw Mudah Photos', listingId);
  const manifestKey = 'mudah-local-photos:' + candidate.clientId + ':' + listingId;
  const manifest = JSON.parse(read(store, manifestKey) ?? 'null');
  const permission = rights ? digest(rights) : null;
  if (permission && manifest?.permission === permission) {
    try {
      const files = manifest.files.map(({ sha, ext }) => {
        if (!/^[a-f0-9]{64}$/.test(sha) || !['jpg', 'png'].includes(ext)) throw Error('Invalid local image name.');
        const name = sha + '.' + ext;
        const bytes = readFileSync(join(folder, name));
        return { ...verifyImage(bytes, { sha256: sha }), name, bytes };
      });
      return { details: manifest.details, files };
    } catch { /* Fetch again if a local photo was removed or corrupted. */ }
  }
  if (reviewed && !permission) return { details: reviewed, files: [] };
  let details = reviewed;
  const files = [];
  try {
    const snapshot = await mudahListingSnapshot(prospect.listing, request);
    details = reviewed ?? snapshot.details;
    if (permission) {
      check();
      for await (const { bytes, sha, mime, ext } of snapshot.photos()) {
        check();
        const name = sha + '.' + ext;
        writeAsset(folder, name, bytes, sha);
        files.push({ name, sha, ext, mime, bytes });
      }
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', manifestKey,
        JSON.stringify({ permission, details, files: files.map(({ sha, ext }) => ({ sha, ext })) }));
    }
    return { details, files };
  } catch (error) {
    return { details, files, error: error.message };
  }
}

async function archiveMudah(store, archive, prospect, subject, listingId, staged, state) {
  const gallery = await archive.subfolder('Raw Mudah Photos');
  const listing = mudahUrlFields(prospect.listing);
  const details = staged.details ?? {
    'Listing title from URL': listing.title, 'Property type from URL': listing.propertyType, 'Area from URL': listing.area,
    'Source availability': 'Full listing details are unavailable. Verify on Mudah.'
  };
  state.mudahDetails = Boolean(staged.details);
  state.mudahPhotoFolder = gallery.link;
  const note = ['Listing ' + listingId, 'Source URL: ' + prospect.listing,
    ...Object.entries(details).filter(([, value]) => value).map(([name, value]) => name + ': ' + value)].join('\n');
  const notePrefix = 'owner-drive-mudah-note:' + subject + ':' + prospect.phone + ':';
  store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', notePrefix + listingId, note);
  const notes = store.all('SELECT value FROM settings WHERE instr(key, ?) = 1 ORDER BY key', notePrefix);
  await archive.writeText('Raw Mudah Details.txt', 'mudah-details',
    Buffer.from(['Raw Mudah Details', ...notes.map(entry => entry.value)].join('\n\n') + '\n'));
  for (const { name, mime, bytes } of staged.files) {
    await gallery.put('mudah-' + listingId + '-' + name, mime, bytes);
    state.mudahPhotos++;
  }
}

const matchedMaterialsKey = id => 'owner-matched-chat-materials:' + id;
const reviewedPhotosKey = id => 'owner-reviewed-whatsapp-photos:' + id;

export function selectStage2ChatPhoto(store, phone, caseId, messageId, operator) {
  store.transaction(() => {
    const item = store.view(caseId);
    if (item.phone !== phone || item.review.status !== 'Active' || !store.get(
      'SELECT 1 FROM owner_prospect_registrations WHERE case_id = ? AND phone = ? AND withdrawn_at IS NULL', caseId, phone))
      throw Error('Select an active registered listing in this conversation.');
    const message = store.get(`SELECT case_id, manual_case, json_extract(data, '$.type') AS type,
      json_extract(data, '$.media.id') AS mediaId FROM messages WHERE id = ? AND phone = ?`, messageId, phone);
    if (message?.type !== 'image' || !message.mediaId) throw Error('Select an available photo from this conversation.');
    if ([message.case_id, message.manual_case].some(id => id && id !== caseId) || store.get(
      `SELECT 1 FROM settings s JOIN cases c ON s.key = 'owner-reviewed-whatsapp-photos:' || c.id,
      json_each(s.value, '$.photos') p WHERE c.phone = ? AND c.id <> ?
      AND json_extract(p.value, '$.messageId') = ?`, phone, caseId, messageId))
      throw Error('This photo is linked to another listing.');
    const key = reviewedPhotosKey(caseId);
    const current = JSON.parse(read(store, key) ?? '{"photos":[]}');
    if (current.photos.some(photo => photo.messageId === messageId)) return;
    current.photos.push({ messageId });
    store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, JSON.stringify(current));
    store.audit(caseId, operator, 'select-stage2-whatsapp-photo', { messageId });
  });
}

function ownerMaterials(store, prospect) {
  const selection = read(store, matchedMaterialsKey(prospect.id));
  const reviewed = read(store, reviewedPhotosKey(prospect.id));
  const selectedPhotos = new Set(JSON.parse(reviewed ?? '{"photos":[]}').photos.map(photo => photo.messageId));
  const rows = store.all(`SELECT m.id, coalesce(m.at, m.received) AS at, json_extract(m.data, '$.type') AS type,
      nullif(trim(json_extract(m.data, '$.body')), '') AS body, json_extract(m.data, '$.media.id') AS mediaId,
      (json_extract(m.data, '$.source') = 'messages' OR (json_extract(m.data, '$.source') = 'whatsapp_web_history'
        AND json_extract(m.data, '$.direction') = 'in')) AS fromOwner,
      CASE WHEN json_extract(m.data, '$.context') IS NOT NULL THEN json_extract(quoted.data, '$.body')
      ELSE (SELECT json_extract(prior.data, '$.body') FROM messages prior
        WHERE prior.case_id = m.case_id AND prior.phone = m.phone AND (prior.at, prior.rowid) < (m.at, m.rowid)
          AND json_extract(prior.data, '$.source') IN ('smb_message_echoes', 'nhc_manual_reply')
          AND json_extract(prior.data, '$.type') = 'text'
        ORDER BY prior.at DESC, prior.rowid DESC LIMIT 1)
      END AS prompt
    FROM messages m LEFT JOIN messages quoted ON quoted.id = json_extract(m.data, '$.context')
      AND quoted.phone = m.phone AND quoted.case_id = m.case_id
      AND json_extract(quoted.data, '$.source') IN ('smb_message_echoes', 'nhc_manual_reply')
    WHERE m.phone = ? AND (fromOwner OR (json_extract(m.data, '$.type') = 'image'
      AND m.id IN (SELECT json_extract(value, '$.messageId') FROM json_each(?, '$.photos'))))
    AND ((? IS NULL AND m.case_id = ? AND coalesce(m.at, m.received) >= ?)
      OR (m.id IN (SELECT value FROM json_each(?)) AND (m.case_id IS NULL OR m.case_id = ?))
      OR (json_extract(m.data, '$.type') = 'image'
        AND m.id IN (SELECT json_extract(value, '$.messageId') FROM json_each(?, '$.photos'))
        AND (m.case_id IS NULL OR m.case_id = ?)))
    ORDER BY coalesce(m.at, m.received), m.rowid`, prospect.phone, reviewed ?? null, selection ?? null, prospect.id, prospect.openedAt,
  selection ?? null, prospect.id, reviewed ?? null, prospect.id);
  const photos = rows.filter(row => row.type === 'image' && row.mediaId)
    .map(row => selectedPhotos.has(row.id) ? { ...row, exportedFor: prospect.id } : row);
  const details = rows.flatMap(({ id, at, type, body, prompt, mediaId, fromOwner }) => {
    if (!body || !fromOwner) return [];
    if ((type === 'image' && mediaId) || (type === 'text' && (selection || givesPropertyDetails(body)))) return [{ id, at, body }];
    if (type === 'text' && answersPropertyQuestion(body, prompt)) return [{ id, at, body, prompt }];
    return [];
  });
  return { photos, details };
}

export async function archiveConfirmedOwners(store, staff, options, shouldStop = () => false, phone = null) {
  const account = staff.autoSaveAccount();
  if (!options.rootId || !account?.client.status().drive) return;
  const { subject, client } = account;
  const candidates = store.all(`SELECT c.id, c.phone, contact.id AS clientId, contact.name FROM prospect_contact_sync s
    JOIN cases c ON c.id = s.case_id JOIN contacts contact ON contact.phone = c.phone
    JOIN owner_prospect_registrations r ON r.case_id = c.id AND r.phone = c.phone AND r.withdrawn_at IS NULL
    WHERE s.subject = ? AND s.state IN ('created', 'existing') AND (? IS NULL OR c.phone = ?)
    ORDER BY s.checked_at, c.id`, subject, phone, phone);
  let processed = 0;
  for (const candidate of candidates) {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject || (!phone && processed >= 3)) return;
    const currentProspect = () => contactProspects(store, candidate.phone).find(item => item.id === candidate.id);
    const prospect = currentProspect();
    if (!prospect?.contactName || !/^\d{4}$/.test(candidate.clientId)) continue;
    if (phone) {
      const matches = detectOwnerChatMaterials(store, candidate.phone, prospect.id);
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', matchedMaterialsKey(prospect.id), JSON.stringify(matches));
    }
    const { photos, details } = ownerMaterials(store, prospect);
    const listingId = mudahLinks(prospect.listing)[0]?.id;
    const archiveId = listingId ?? 'whatsapp-' + prospect.id;
    const rawReview = listingId ? read(store, 'mudah-reviewed-details:' + listingId) : null;
    const rights = listingId ? read(store, 'mudah-photo-permission:' + listingId)?.trim() || options.mudahRights?.trim() : null;
    const recordedPrice = !listingId && prospect.priceMyr ?
      (prospect.label === 'WTL' ? 'Recorded monthly rent: RM ' : 'Recorded asking price: RM ') + prospect.priceMyr : '';
    const fingerprint = digest(JSON.stringify([7, options.rootId, candidate.clientId, candidate.name, prospect.listing, photos, details,
      rights ?? null, rawReview ?? null, ...(prospect.whatsappNotes ? [prospect.whatsappNotes] : []),
      ...(recordedPrice ? [{ recordedPrice }] : [])]));
    const previous = ownerDriveStatus(store, subject, candidate.id);
    if (previous?.fingerprint === fingerprint && (!previous.retryAt || (!phone && previous.retryAt > Date.now()))) continue;
    processed++;
    const check = () => {
      if (shouldStop() || staff.autoSaveAccount()?.subject !== subject || currentProspect()?.contactName !== prospect.contactName)
        throw Error('The owner case or Google connection changed.');
    };
    const state = { fingerprint, link: previous?.link, photos: 0, details: details.length, source: null,
      mudahPhotos: 0, mudahLocalPhotos: 0 };
    try {
      const archive = await openRawArchive(store, (...args) => {
        check();
        return client.driveRequest(...args);
      }, options.rootId, { id: candidate.clientId, name: candidate.name });
      state.link = archive.link;
      const notesPrefix = 'owner-details-' + archiveId + '-';
      const hasDetails = details.length > 0 || Boolean(prospect.whatsappNotes);
      const whatsapp = photos.length || hasDetails ? await archive.subfolder('Whatsapp Raw', file =>
        file.appProperties?.nhcSha256 &&
          ((hasDetails && file.name.startsWith(notesPrefix)) ||
            (photos.length && /^whatsapp-[a-f0-9]{64}\.(?:png|jpg)$/.test(file.name)))) : null;
      if (whatsapp) state.whatsappFolder = whatsapp.link;
      if (hasDetails) {
        const source = listingId ? ['Mudah listing', prospect.listing] : ['WhatsApp property case', prospect.title];
        const reviewedNotes = prospect.whatsappNotes ? ['Reviewed property details', prospect.whatsappNotes, ''] : [];
        const notes = Buffer.from([...source, '', ...(recordedPrice ? [recordedPrice, ''] : []), ...reviewedNotes, 'Property details from the owner on WhatsApp',
          ...details.map(row => [row.at, row.prompt ? 'Reply to: ' + row.prompt : null,
            row.body + '\n'].filter(Boolean).join('\n'))].join('\n'));
        await whatsapp.put(notesPrefix + digest(notes).slice(0, 12) + '.txt', 'text/plain', notes);
      }
      let missingPhotos = false;
      if (photos.length) {
        state.source = 'WhatsApp';
        for (const photo of photos) {
          check();
          const image = await options.loadImage(photo.id).catch(() => null);
          if (!image) continue;
          const [, bytes] = image;
          const { sha, mime, ext } = verifyImage(bytes);
          await whatsapp.put('whatsapp-' + sha + '.' + ext, mime, bytes,
            photo.exportedFor ? { nhcCaseId: photo.exportedFor } : undefined);
          state.photos++;
        }
        missingPhotos = state.photos < photos.length;
      }
      const staged = listingId ? await stageMudah(store, candidate, prospect, listingId, rights,
        rawReview ? JSON.parse(rawReview) : null, options.request, check) : null;
      state.mudahLocalPhotos = staged?.files.length ?? 0;
      if (staged) await archiveMudah(store, archive, prospect, subject, listingId, staged, state);
      if (staged?.error && (rights || !state.mudahDetails)) {
        state.error = 'Mudah photo or listing access failed. The portal will retry.';
        throw Error(staged.error);
      }
      if (missingPhotos) {
        state.whatsappError = 'Some WhatsApp photos are unavailable. The portal will retry.';
        throw Error(state.whatsappError);
      }
      state.state = listingId && !rights ? 'mudah-permission' : 'saved';
    } catch (error) {
      if (shouldStop()) return;
      state.state = 'retry';
      state.retryAt = Date.now() + 30 * 60_000;
      console.error('Owner archive will retry for Client ID %s: %s', candidate.clientId, error.message);
      state.error ??= state.whatsappError ?? (error.status ? 'Google Drive returned HTTP ' + error.status + '.' :
        listingId && !state.mudahDetails ? 'The portal could not retrieve the full Mudah details.' :
        rights && !state.mudahPhotos ? 'The Mudah photos could not be archived.' :
        'Some property files could not be archived.');
    }
    store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', keyFor(subject, candidate.id), JSON.stringify(state));
  }
}

export async function syncClientSummaries(store, staff, rootId, shouldStop = () => false, phone = null) {
  const account = staff.autoSaveAccount();
  if (!rootId || !account?.client.status().drive) return;
  const { subject, client } = account;
  const contacts = store.all(`SELECT DISTINCT t.id,t.phone,t.name,t.owner FROM contacts t
    JOIN owner_prospect_registrations r ON r.phone=t.phone AND r.withdrawn_at IS NULL
    WHERE (? IS NULL OR t.phone = ?) ORDER BY t.id`, phone, phone);
  for (const contact of contacts) {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) return;
    const data = contactProspects(store, contact.phone).filter(p => p.ownerRegistrationName).flatMap(prospect => {
      const registration = store.get('SELECT registered_at FROM owner_prospect_registrations WHERE case_id=? AND withdrawn_at IS NULL', prospect.id);
      if (!registration) return [];
      const listingId = mudahLinks(prospect.listing)[0]?.id;
      const advertised = listingId ? JSON.parse(read(store, 'mudah-reviewed-details:' + listingId) ?? 'null') : null;
      const note = listingId ? read(store, 'owner-summary-note:' + listingId) : null;
      const archive = ownerDriveStatus(store, subject, prospect.id);
      const receipt = store.get('SELECT state FROM prospect_contact_sync WHERE subject=? AND case_id=?', subject, prospect.id);
      const material = ownerMaterials(store, prospect);
      return [{ prospect, listingId, advertised, note, archive, receipt, material, registration, record: store.view(prospect.id) }];
    });
    if (!data.length) continue;
    const bytes = Buffer.from(renderClientSummary(contact, data));
    const hash = digest(bytes);
    const key = 'owner-summary:' + subject + ':' + contact.id;
    const previous = JSON.parse(read(store, key) ?? 'null');
    if (previous?.hash === hash && (!previous.retryAt || previous.retryAt > Date.now())) continue;
    try {
      const link = await writeClientSummary(store, (...args) => {
        if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) throw Error('The Google connection changed.');
        return client.driveRequest(...args);
      }, rootId, { id: contact.id, name: contact.name }, bytes);
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, JSON.stringify({ hash, link }));
    } catch (error) {
      if (shouldStop()) return;
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key,
        JSON.stringify({ hash, link: previous?.link, retryAt: Date.now() + 10 * 60_000 }));
      console.error('Client summary will retry for Client ID %s: %s', contact.id, error.message);
    }
  }
}

export async function syncOwnerRawChecks(store, staff, shouldStop = () => false, now = Date.now(), phone = null) {
  const account = staff.autoSaveAccount();
  if (!account?.client.status().drive) return;
  const { subject, client } = account;
  const archives = store.all(`WITH records AS (
    SELECT t.id AS clientId, json_extract(a.value, '$.link') AS rawLink,
      json_extract(a.value, '$.mudahDetails') AS mudahDetails, s.checked_at AS archivedAt, a.key AS archiveKey
    FROM contacts t JOIN cases c ON c.phone = t.phone
    JOIN prospect_contact_sync s ON s.case_id = c.id AND s.subject = ? AND s.state IN ('created', 'existing')
    JOIN settings a ON a.key = 'owner-drive:' || s.subject || ':' || c.id
    WHERE json_extract(a.value, '$.link') IS NOT NULL AND (? IS NULL OR t.phone = ?) AND EXISTS (
      SELECT 1 FROM owner_prospect_registrations r WHERE r.phone = t.phone AND r.withdrawn_at IS NULL
    )
  ), ranked AS (
    SELECT records.*, max(coalesce(mudahDetails, 0)) OVER (PARTITION BY clientId, rawLink) AS hasMudahDetails,
      row_number() OVER (PARTITION BY clientId ORDER BY archivedAt DESC, archiveKey) AS position
    FROM records
  )
  SELECT ranked.clientId, ranked.rawLink, ranked.hasMudahDetails FROM ranked
  LEFT JOIN owner_raw_checks checked ON checked.client_id = ranked.clientId AND checked.raw_link = ranked.rawLink
  WHERE position = 1 AND (? IS NOT NULL OR checked.checked_at IS NULL OR checked.checked_at <= ?)
  ORDER BY coalesce(checked.checked_at, 0), ranked.clientId LIMIT 5`, subject, phone, phone, phone, now - 5 * 60_000);
  for (const { clientId, rawLink, hasMudahDetails } of archives) {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) return;
    let flags;
    try {
      flags = await verifyOwnerRawFiles((...args) => client.driveRequest(...args), rawLink, Boolean(hasMudahDetails));
    } catch (error) {
      console.error('Raw files could not be verified for Client ID %s: %s', clientId, error.message);
    }
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) return;
    store.run(`INSERT INTO owner_raw_checks VALUES (?, ?, ?, ?, ?) ON CONFLICT(client_id) DO UPDATE SET
      raw_link = excluded.raw_link, details = excluded.details, photos = excluded.photos, checked_at = excluded.checked_at
      WHERE excluded.checked_at >= owner_raw_checks.checked_at`, clientId, rawLink,
    flags ? Number(flags.details) : null, flags ? Number(flags.photos) : null, now);
  }
}
