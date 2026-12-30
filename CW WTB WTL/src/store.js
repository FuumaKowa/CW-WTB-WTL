import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { categoryViews } from './data-tables.js';
import { draft, localRaw, malaysiaMonth, mudahLinks, phoneOf, present, requirements } from './domain.js';
import { storedWhatsAppBody } from './meta.js';
import { verifyImage } from './media.js';
import { listingPropertyLabel, mudahUrlFields } from './mudah-url.js';

const json = JSON.stringify;
const parse = JSON.parse;
const digest = value => createHash('sha256').update(value).digest('hex');
const statuses = ['Active', 'Hold', 'Do Not Contact'];

// Case lists and conversation tooltips must follow the same current revision.
export function marketingProgress(creative, publication) {
  if (!creative?.current) return null;
  const entries = publication?.current ? publication.entries : [];
  if (!entries.length) {
    const approved = creative.approval === 'Approved';
    const changes = creative.approval === 'Changes Requested';
    return { stage: 3, label: 'Stage 3 · ' + (changes ? 'Changes requested' : creative.approval),
      last: approved ? 'Marketing content approved' : changes ? 'Changes requested' : 'Marketing draft saved',
      pending: [approved ? 'Publication review' : changes ? 'Creative revisions' : 'Marketing content approval'] };
  }
  const remaining = entries.filter(entry => entry.status !== 'Published');
  if (!remaining.length) return { stage: 4, label: 'Stage 4 · Published',
    last: 'Publication recorded', pending: ['Result report'] };
  const partial = remaining.length < entries.length;
  const approved = remaining.every(entry => entry.status === 'Approved');
  return { stage: 4, label: 'Stage 4 · ' + (partial ? 'Partially published' : approved ? 'Approved' : 'Pending'),
    last: partial ? 'Publication recorded' : 'Publication review recorded',
    pending: remaining.map(e => (e.status === 'Approved' ? 'Manual publication' : 'Publication review') + ' · ' + e.platform) };
}
const newReview = { status: 'Active' };
const historyPrefix = 'wa-history:';
const nativeMessageId = id => id.startsWith('wamid.') ? Buffer.from(id.slice(6), 'base64').toString('latin1').replace(/\0+$/, '') : id;
const normalizedText = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

function checkListingReference(store, id, transaction, reference, allowShort) {
  const digits = allowShort ? '{4,5}' : '{5}';
  const parts = reference.match(new RegExp('^(' + transaction + '-\\d{6}-)(\\d' + digits + ')(-[A-Z0-9-]+)?$'));
  if (!parts) throw Error('Rujukan lama tidak sepadan dengan transaksi');
  const [, head, sequence, suffix = ''] = parts;
  const padded = sequence.padStart(5, '0');
  const short = padded.startsWith('0') ? padded.slice(1) : padded;
  if (store.get('SELECT 1 FROM cases WHERE id <> ? AND reference IN (?, ?)', id, head + padded + suffix, head + short + suffix))
    throw Error('Rujukan sudah digunakan oleh kes lain');
}

export class Store {
  constructor(directory, mode = 'local') {
    this.directory = directory;
    this.mode = mode;
    mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(join(directory, 'nhc.sqlite'));
    this.db.function('mudah_listing_key', { deterministic: true }, body => {
      const links = mudahLinks(typeof body === 'string' ? body : '');
      return links.length === 1 && links[0].id ? links[0].key : null;
    });
    this.db.function('mudah_url_fields', { deterministic: true }, url => json(mudahUrlFields(url)));
    this.db.function('whatsapp_message_body', { deterministic: true }, value => storedWhatsAppBody(parse(value)));
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS staff_sessions (
        id_hash TEXT PRIMARY KEY, subject TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, phone TEXT, at TEXT, received TEXT NOT NULL, data TEXT NOT NULL,
        case_id TEXT REFERENCES cases(id), reason TEXT, manual_case TEXT REFERENCES cases(id)
      );
      CREATE INDEX IF NOT EXISTS messages_phone ON messages(phone, at);
      CREATE TABLE IF NOT EXISTS whatsapp_history_attachments (
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        filename TEXT NOT NULL, mime TEXT NOT NULL, contents BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS outbound_replies (
        request_id TEXT PRIMARY KEY, phone TEXT NOT NULL, case_id TEXT REFERENCES cases(id),
        reply_to TEXT, body TEXT NOT NULL, operator TEXT NOT NULL, created_at TEXT NOT NULL,
        state TEXT NOT NULL, meta_id TEXT UNIQUE, error TEXT
      );
      CREATE INDEX IF NOT EXISTS outbound_replies_phone ON outbound_replies(phone, created_at);
      CREATE TABLE IF NOT EXISTS outbound_reply_images (
        request_id TEXT PRIMARY KEY REFERENCES outbound_replies(request_id), sha TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY, phone TEXT NOT NULL, listing_key TEXT NOT NULL, url TEXT NOT NULL,
        opening TEXT NOT NULL REFERENCES messages(id), opened_at TEXT NOT NULL,
        review TEXT NOT NULL, reference TEXT UNIQUE, os TEXT UNIQUE,
        contact_id TEXT REFERENCES contacts(id), raw_ref TEXT, creative TEXT, publication TEXT,
        fallback TEXT,
        UNIQUE(phone, listing_key)
      );
      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, name TEXT NOT NULL,
        external_id TEXT UNIQUE
      );
      CREATE TABLE IF NOT EXISTS owner_raw_checks (
        client_id TEXT PRIMARY KEY REFERENCES contacts(id), raw_link TEXT NOT NULL,
        details INTEGER CHECK (details IN (0, 1)), photos INTEGER CHECK (photos IN (0, 1)),
        checked_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS prospect_contact_sync (
        subject TEXT NOT NULL, case_id TEXT NOT NULL REFERENCES cases(id),
        state TEXT NOT NULL, checked_at TEXT NOT NULL, retry_at INTEGER NOT NULL,
        PRIMARY KEY (subject, case_id)
      );
      CREATE TABLE IF NOT EXISTS owner_prospect_registrations (
        case_id TEXT PRIMARY KEY REFERENCES cases(id), name TEXT NOT NULL, phone TEXT NOT NULL,
        consent_message_id TEXT REFERENCES messages(id), registered_at TEXT NOT NULL,
        withdrawn_at TEXT
      );
      CREATE TABLE IF NOT EXISTS owner_prospect_feedback (
        case_id TEXT PRIMARY KEY REFERENCES cases(id), message_id TEXT NOT NULL REFERENCES messages(id),
        feedback_at TEXT NOT NULL, owner_name TEXT
      );
      CREATE TABLE IF NOT EXISTS materials (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id),
        message_id TEXT REFERENCES messages(id), source TEXT NOT NULL, recorded TEXT NOT NULL,
        hash TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS media_errors (id TEXT PRIMARY KEY, reason TEXT NOT NULL, at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (
        seq INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), at TEXT NOT NULL,
        operator TEXT NOT NULL, action TEXT NOT NULL, data TEXT NOT NULL
      );
      ${categoryViews}
    `);
    this.run('INSERT OR IGNORE INTO settings VALUES (?, ?)', 'mode', mode);
    if (this.get('SELECT value FROM settings WHERE key = ?', 'mode').value !== mode) {
      this.close();
      throw Error('Gunakan direktori data berasingan untuk setiap mod');
    }
    this.transaction(() => {
      if (!this.all('PRAGMA table_info(owner_prospect_registrations)').some(column =>
        column.name === 'consent_message_id' && column.notnull)) return;
      this.db.exec(`
        DROP VIEW IF EXISTS owner_listing_activity;
        DROP VIEW IF EXISTS owner_listing_registered;
        CREATE TABLE owner_registrations_migration (
          case_id TEXT PRIMARY KEY REFERENCES cases(id), name TEXT NOT NULL, phone TEXT NOT NULL,
          consent_message_id TEXT REFERENCES messages(id), registered_at TEXT NOT NULL, withdrawn_at TEXT
        );
        INSERT INTO owner_registrations_migration SELECT * FROM owner_prospect_registrations;
        DROP TABLE owner_prospect_registrations;
        ALTER TABLE owner_registrations_migration RENAME TO owner_prospect_registrations;
        ${categoryViews}
      `);
    });
  }

  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  close() { this.db.close(); }

  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  ingest(messages, received = new Date().toISOString()) {
    return this.transaction(() => {
      let stored = 0;
      const peers = new Set();
      for (const message of messages) {
        const added = this.run(
          'INSERT OR IGNORE INTO messages (id, phone, at, received, data, reason) VALUES (?, ?, ?, ?, ?, ?)',
          message.id, message.phone, message.at, received, json(message),
          message.phone ? null : 'Nombor pelanggan tidak tersedia'
        );
        if (!added.changes) continue;
        stored++;
        if (message.phone) {
          const nativeId = nativeMessageId(message.id);
          const history = this.all(`SELECT id FROM messages m WHERE phone = ? AND id GLOB 'wa-history:*' AND manual_case IS NULL
            AND NOT EXISTS (SELECT 1 FROM cases c WHERE c.opening = m.id)`, message.phone);
          for (const { id } of history) {
            if (!nativeId.endsWith(id.slice(historyPrefix.length))) continue;
            this.run(`INSERT OR IGNORE INTO whatsapp_history_attachments
              SELECT ?, filename, mime, contents FROM whatsapp_history_attachments WHERE message_id = ?`, message.id, id);
            this.run('DELETE FROM messages WHERE id = ?', id);
          }
        }
        if (message.phone) peers.add(message.phone);
      }
      for (const phone of peers) this.match(phone);
      return stored;
    });
  }

  importWhatsAppHistory(peer, profileName, records) {
    if (phoneOf(peer) !== peer && !/^@[a-z0-9_.]{2,50}$/.test(peer)) throw Error('Invalid WhatsApp identity.');
    return this.transaction(() => {
      const current = this.all('SELECT id, at, data FROM messages WHERE phone = ?', peer);
      const received = new Date().toISOString();
      let added = 0;
      for (const record of records) {
        const { id: originalId, at, direction, body, attachment } = record;
        if (!/^[0-9A-F]{18,40}$/.test(originalId) || !['in', 'out'].includes(direction) ||
            !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at) || !Number.isFinite(Date.parse(at)) ||
            typeof body !== 'string' || (!body.trim() && !attachment)) throw Error('Invalid WhatsApp history message.');
        const id = historyPrefix + originalId;
        if (attachment) {
          const { filename, bytes, type } = attachment;
          if (typeof filename !== 'string' || filename !== basename(filename) || /[\\/\u0000-\u001f]/.test(filename) ||
              !filename.trim() || filename.length > 200 || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 25 * 1024 * 1024 ||
              !['image', 'document'].includes(type)) throw Error('Invalid WhatsApp history attachment.');
          const mime = type === 'image' ? verifyImage(bytes).mime : 'application/octet-stream';
          const row = current.find(item => item.id === id || nativeMessageId(item.id).endsWith(originalId));
          const target = row?.id ?? id;
          if (!row || row.id === id) {
            const message = { id, at, profileName, source: 'whatsapp_web_history', direction, type,
              body: body || (row ? storedWhatsAppBody(parse(row.data)) : ''),
              ...(type === 'image' ? { media: { id } } : { attachmentName: filename }) };
            this.run(`INSERT INTO messages (id, phone, at, received, data) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET data = excluded.data WHERE messages.phone = excluded.phone`,
            id, peer, at, received, json(message));
          }
          const owner = this.get('SELECT phone FROM messages WHERE id = ?', target);
          if (owner?.phone !== peer) throw Error('The history attachment belongs to a different conversation.');
          added += Number(this.run('INSERT OR IGNORE INTO whatsapp_history_attachments VALUES (?, ?, ?, ?)',
            target, filename, mime, bytes).changes);
          continue;
        }
        const exists = current.some(row => nativeMessageId(row.id).endsWith(originalId) || (
          parse(row.data).source === 'nhc_manual_reply' && direction === 'out' &&
          row.at?.slice(0, 16) === at.slice(0, 16) && normalizedText(storedWhatsAppBody(parse(row.data))) === normalizedText(body)
        ));
        if (exists) continue;
        const message = { id, at, profileName, source: 'whatsapp_web_history', direction, type: 'text', body };
        added += Number(this.run('INSERT OR IGNORE INTO messages (id, phone, at, received, data) VALUES (?, ?, ?, ?, ?)',
          id, peer, at, received, json(message)).changes);
      }
      return added;
    });
  }

  match(phone) {
    const rows = this.all("SELECT * FROM messages WHERE phone = ? AND id NOT GLOB 'wa-history:*' ORDER BY at, rowid", phone);
    const messages = rows.map(row => ({ ...row, ...parse(row.data), manual: row.manual_case }));
    const cases = this.all(`SELECT c.*,
      CASE WHEN json_extract(c.review, '$.manualOwnerRegistration') = 1 OR
        (o.manual_case = c.id AND json_extract(o.data, '$.source') = 'messages') THEN 1 ELSE 0 END AS manual_opening
      FROM cases c LEFT JOIN messages o ON o.id = c.opening
      WHERE c.phone = ? AND c.listing_key NOT GLOB 'wa-owner:*'`, phone);
    const listingCases = new Map(cases.map(item => [item.listing_key, item]));
    for (const message of messages) {
      message.links = ['text', 'image'].includes(message.type) ? mudahLinks(message.body) : [];
      const [link] = message.links;
      if (message.source !== 'smb_message_echoes' || message.type !== 'text' ||
          !message.at || message.links.length !== 1 || !link.id) continue;
      const existing = listingCases.get(link.key);
      if (existing) {
        existing.outreachAt ??= message.at;
        if (message.at < existing.opened_at) {
          this.run('UPDATE cases SET opening = ?, opened_at = ? WHERE id = ?', message.id, message.at, existing.id);
          existing.opened_at = message.at;
        }
        continue;
      }
      const id = randomUUID();
      this.run(`
        INSERT INTO cases (id, phone, listing_key, url, opening, opened_at, review)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, id, phone, link.key, link.url, message.id, message.at, json(newReview));
      listingCases.set(link.key, { id, listing_key: link.key, opened_at: message.at });
    }
    const matched = new Map();
    for (const message of messages) {
      if (message.manual) {
        matched.set(message.id, { id: message.manual });
        continue;
      }
      const candidates = [...listingCases.values()].filter(item => message.at && item.opened_at <= message.at);
      const [link] = message.links;
      let chosen;
      let reason;
      if (message.links.length > 1 || (link && !link.id)) {
        reason = 'Pautan Mudah belum jelas';
      } else if (link) {
        chosen = candidates.find(item => item.listing_key === link.key);
        reason = 'Iklan Mudah belum dipadankan';
      } else if (message.context) {
        const context = matched.get(message.context);
        chosen = candidates.find(item => item.id === context?.id);
        reason = 'Mesej balasan belum dipadankan';
      } else {
        const outreach = candidates.filter(item => !item.manual_opening || (item.outreachAt && item.outreachAt <= message.at));
        if (outreach.length === 1) [chosen] = outreach;
        reason = outreach.length > 1 ? 'Beberapa iklan untuk nombor yang sama' : 'Mesej pembukaan belum dipadankan';
      }
      if (chosen) matched.set(message.id, chosen);
      this.run('UPDATE messages SET case_id = ?, reason = ? WHERE id = ?',
        chosen?.id ?? null, chosen ? null : reason, message.id);
    }
  }

  caseRow(id) {
    const row = this.get('SELECT * FROM cases WHERE id = ?', id);
    if (!row) throw Error('Kes tidak dijumpai');
    return row;
  }

  // Staff automation records per-listing confirmations separately from sandbox receipts.
  staffHandoff(row, contact, assets) {
    const sources = this.all(`SELECT s.subject, r.raw_link AS raw, p.value AS photos, d.value AS content
      FROM owner_prospect_registrations o
      JOIN prospect_contact_sync s ON s.case_id = o.case_id AND s.state IN ('existing','created')
      JOIN settings a ON a.key = 'owner-drive:' || s.subject || ':' || o.case_id
      JOIN owner_raw_checks r ON r.client_id = ? AND r.details = 1 AND r.photos = 1
        AND r.raw_link = json_extract(a.value, '$.link')
      JOIN settings p ON p.key = 'owner-stage2:' || s.subject || ':' || o.case_id
      JOIN settings d ON d.key = 'stage2-content:' || s.subject || ':' || o.case_id
      WHERE o.case_id = ? AND o.phone = ? AND o.withdrawn_at IS NULL`, contact.id, row.id, contact.phone);
    if (sources.length !== 1 || contact.phone !== row.phone) return null;
    const { subject, raw, photos, content } = sources[0];
    const stage = parse(photos), output = parse(content);
    if (stage.rawLink !== raw || (row.raw_ref !== raw && row.raw_ref !== localRaw(contact)) ||
        stage.state !== 'review' || ['REJECT', 'REVISE'].includes(stage.decision?.value) ||
        stage.reviewVersion !== digest(row.review) || output.reviewVersion !== stage.reviewVersion ||
        !stage.batch || output.batch !== stage.batch || output.reference !== row.reference ||
        !output.final?.reportHash || output.final.reportHash !== output.report?.hash || output.blockers?.length) return null;
    const originals = new Map(stage.assets.map(file => [file.originalHash, file.originalId]));
    if (!assets.length || !assets.every(asset => originals.get(asset.hash))) return null;
    for (const asset of assets) asset.data.driveUrl = 'https://drive.google.com/file/d/' + originals.get(asset.hash) + '/view';
    return { subject, raw, revision: output.revision, reportHash: output.final.reportHash,
      report: output.report.url, poster: output.poster?.url, photos: stage.photoFolder,
      copyFolder: output.copyReport?.folder, caveats: output.caveats ?? [] };
  }

  view(id) {
    const row = this.caseRow(id);
    const review = parse(row.review);
    const peerBlocked = this.all('SELECT review FROM cases WHERE phone = ?', row.phone)
      .some(peer => parse(peer.review).status === 'Do Not Contact');
    if (peerBlocked) review.status = 'Do Not Contact';
    const assets = this.all(`
      SELECT materials.* FROM materials LEFT JOIN messages ON messages.id = materials.message_id
      WHERE materials.case_id = ? AND materials.source <> 'Archived'
        AND (materials.message_id IS NULL OR messages.case_id = materials.case_id)
      ORDER BY materials.id
    `, id).map(item => ({ ...item, data: parse(item.data) }));
    const receipts = this.mode === 'sandbox' && row.raw_ref?.startsWith('https:')
      ? this.get('SELECT value FROM settings WHERE key = ?', 'drive-case:' + id) : null;
    const drive = receipts ? parse(receipts.value) : null;
    if (drive?.raw === row.raw_ref) {
      for (const asset of assets) asset.data.driveUrl = drive.files[asset.hash] ?? null;
    }
    const checks = requirements(review, row.phone, assets);
    checks.materials &&= assets.every(asset => review.materials.assetIds?.includes(asset.id));
    for (const name of Object.keys(checks)) {
      const evidence = review[name]?.evidence;
      if (checks[name] && typeof evidence === 'string' && evidence.startsWith('WhatsApp:') &&
          this.get('SELECT case_id FROM messages WHERE id = ?', evidence.slice(9).trim())?.case_id !== id) {
        checks[name] = false;
      }
    }
    const contact = row.contact_id ? this.get('SELECT * FROM contacts WHERE id = ?', row.contact_id) : null;
    const staffSource = this.mode === 'production' && contact && row.raw_ref && row.reference
      ? this.staffHandoff(row, contact, assets) : null;
    const contactVerified = !!staffSource || !!contact?.external_id && this.get('SELECT value FROM settings WHERE key = ?',
      'contact-verified:' + contact.id)?.value === contact.external_id;
    const ready = review.status === 'Active' && Object.values(checks).every(Boolean) &&
      !!row.reference && !!contact && !!row.raw_ref &&
      (this.mode === 'local' || (this.mode === 'production' ? !!staffSource :
        contactVerified && assets.every(asset => !!asset.data.driveUrl))) && !this.get(`
        SELECT 1 FROM materials JOIN messages ON messages.id = materials.message_id
        WHERE materials.case_id = ? AND messages.case_id IS NOT materials.case_id
      `, id);
    const handoff = ready ? {
      reference: row.reference, os: row.os, listing: row.url, transaction: review.transaction,
      property: review.property, identity: review.identity, availability: review.availability,
      permissions: { marketing: review.marketing, photos: review.photos, publicAdvertising: review.publicAdvertising },
      agency: review.agency, detailsEvidence: review.details.evidence, materialsEvidence: review.materials.evidence,
      raw: staffSource?.raw ?? row.raw_ref, materials: assets, ...(staffSource && { staffSource }),
      adDraft: [review.transaction === 'WTS' ? 'Untuk Dijual' : 'Untuk Disewa',
        review.property.name + ', ' + review.property.location, review.property.type,
        'RM ' + new Intl.NumberFormat('ms-MY').format(review.property.priceMyr) +
          (review.transaction === 'WTL' ? ' / bulan' : ''),
        ...(Array.isArray(review.property.features) ? review.property.features.filter(present) : [])].join('\n')
    } : null;
    const creative = row.creative ? parse(row.creative) : null;
    const revision = handoff ? this.handoffRevision(id, handoff) : null;
    const creativeCurrent = !!revision && creative?.revision === revision;
    const publication = row.publication ? parse(row.publication) : null;
    const stage3 = creative && { ...creative, current: creativeCurrent };
    const stage4 = publication && { ...publication, current: creativeCurrent && publication.creativeRevision === digest(row.creative) };
    const progress = marketingProgress(stage3, stage4);
    return {
      id, phone: row.phone, opening: row.opening, listing: row.url, review, checks,
      reviewVersion: digest(row.review),
      status: progress?.label ?? (ready ? 'Ready for Stage 3' : review.status === 'Active' ? 'Owner Review' : review.status),
      contact, contactVerified, raw: row.raw_ref, reference: row.reference, os: row.os,
      draft: draft(review, checks, row.url), assets, handoff,
      fallback: row.fallback ? parse(row.fallback) : null,
      stage3, stage4
    };
  }

  audit(id, operator, action, data) {
    if (!present(operator)) throw Error('Nama operator diperlukan');
    this.run('INSERT INTO audit (case_id, at, operator, action, data) VALUES (?, ?, ?, ?, ?)',
      id, new Date().toISOString(), operator, action, json(data));
  }

  handoffRevision(id, handoff) {
    const lastReview = this.get("SELECT MAX(seq) AS seq FROM audit WHERE case_id = ? AND action = 'review'", id);
    return digest(json([handoff, lastReview.seq]));
  }

  link(messageId, id, operator, evidence, replaceStored = false) {
    this.transaction(() => {
      const row = this.caseRow(id);
      const message = this.get('SELECT * FROM messages WHERE id = ?', messageId);
      if (!message || (message.phone && message.phone !== row.phone) || !present(evidence))
        throw Error('Padanan manual memerlukan bukti dan nombor yang serasi');
      const previous = this.get('SELECT * FROM materials WHERE message_id = ? AND case_id <> ?', messageId, id);
      if (previous) {
        if (replaceStored !== true) throw Error('Gambar sudah difailkan. Sahkan pembetulan dengan replaceStored');
        this.audit(previous.case_id, operator, 'archive-mismatched-material', { messageId, newCase: id, evidence });
        this.run('UPDATE materials SET id = ?, source = ?, message_id = NULL WHERE id = ?',
          'archive:' + randomUUID(), 'Archived', previous.id);
        this.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', 'media-cache:' + messageId,
          json({ hash: previous.hash, path: parse(previous.data).path }));
      }
      this.audit(id, operator, 'link', { messageId, evidence });
      this.run('UPDATE messages SET phone = ?, manual_case = ?, case_id = ?, reason = NULL WHERE id = ?',
        row.phone, id, id, messageId);
      this.match(row.phone);
    });
  }

  openCase(messageId, listing, operator, evidence) {
    return this.transaction(() => {
      const links = mudahLinks(listing);
      const [link] = links;
      const message = this.get('SELECT * FROM messages WHERE id = ?', messageId);
      if (links.length !== 1 || !link.id || !message?.phone || !present(evidence))
        throw Error('Nombor pelanggan, satu pautan iklan Mudah dan bukti padanan diperlukan');
      if (message.case_id) throw Error('Mesej sudah mempunyai padanan. Buka kes yang dipadankan');
      if (this.get('SELECT id FROM cases WHERE phone = ? AND listing_key = ?', message.phone, link.key))
        throw Error('Kes untuk iklan ini sudah ada. Padankan mesej dengan kes sedia ada');
      const id = randomUUID();
      this.run('INSERT INTO cases (id, phone, listing_key, url, opening, opened_at, review) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, message.phone, link.key, link.url, message.id, message.at ?? message.received, json(newReview));
      this.audit(id, operator, 'open-case', { messageId, listing: link.url, evidence });
      this.run('UPDATE messages SET manual_case = ?, case_id = ?, reason = NULL WHERE id = ?', id, id, message.id);
      this.match(message.phone);
      return id;
    });
  }

  openWhatsAppOwnerCase(phone, input, operator) {
    return this.transaction(() => {
      if (!['WTS', 'WTL'].includes(input.transaction)) throw Error('Choose sale or rental.');
      if (input.priceMyr != null && (!Number.isFinite(input.priceMyr) || input.priceMyr <= 0))
        throw Error('Enter a valid asking price or monthly rent in RM.');
      const [link] = mudahLinks(input.listing);
      if (input.listing && (!link?.id || link.url !== input.listing || /\s/.test(input.listing)))
        throw Error('Enter the full URL of one Mudah property listing.');
      const listing = link?.url ?? '';
      const transaction = mudahUrlFields(listing).transaction;
      if (transaction === 'ambiguous') throw Error('The listing URL mentions both sale and rent. Confirm the correct listing.');
      if (transaction && transaction !== input.transaction)
        throw Error('The listing URL and selected transaction disagree. Select ' + (transaction === 'WTL' ? 'Rent' : 'Sell') + '.');
      const registrationKey = input.first || input.last ? [input.first, input.last] :
        [input.transaction, input.type, input.area, input.notes].map(normalizedText);
      const key = link?.key ?? 'wa-owner:' + digest(json([phone, ...registrationKey]));
      const existing = this.get('SELECT id FROM cases WHERE phone = ? AND listing_key = ?', phone, key);
      if (existing) {
        if (!link || this.get(`SELECT 1 FROM audit WHERE case_id = ? AND action = 'open-whatsapp-owner-case'
          AND json_extract(data, '$.first') IS ? AND json_extract(data, '$.last') IS ?
          AND json_extract(data, '$.approval') IS ?`, existing.id, input.first || null, input.last || null, input.approval || null)) return existing.id;
        throw Error('This Mudah listing is already linked to this conversation. Open the existing listing to review it.');
      }
      if (this.get("SELECT 1 FROM cases WHERE phone = ? AND json_extract(review, '$.status') = 'Do Not Contact'", phone))
        throw Error('This number is marked Do Not Contact.');
      const message = id => this.get(`SELECT id, rowid, case_id, coalesce(at, received) AS time, data FROM messages
        WHERE id = ? AND phone = ? AND json_extract(data, '$.source') = 'messages'`, id, phone);
      const first = input.first ? message(input.first) : null;
      const last = input.last ? message(input.last) : null;
      const approval = input.approval ? message(input.approval) : null;
      const answer = approval ? parse(approval.data) : null;
      if (input.approval && (!first || !last || !answer || !['text', 'button', 'interactive'].includes(answer.type) ||
          !storedWhatsAppBody(answer)?.trim()))
        throw Error('Select the first and last owner messages and a written approval from this chat.');
      if ((input.first || input.last) && (!first || !last))
        throw Error('Select both the first and last owner messages, or leave both blank.');
      if (first && (first.time > last.time || (first.time === last.time && first.rowid > last.rowid)))
        throw Error('First owner message must come before or be the same as Last owner message.');
      const rows = first ? this.all(`SELECT id, case_id FROM messages
        WHERE phone = ? AND json_extract(data, '$.source') = 'messages'
        AND (coalesce(at, received), rowid) BETWEEN (?, ?) AND (?, ?)`,
      phone, first.time, first.rowid, last.time, last.rowid) : [];
      if (approval && !rows.some(row => row.id === approval.id))
        throw Error('Select an Owner approval message within the first and last messages.');
      if (rows.some(row => row.case_id))
        throw Error('This message range includes messages already linked to another listing. Select an unassigned range.');
      const evidence = approval ? 'WhatsApp:' + approval.id : 'Manual owner registration by ' + operator;
      const review = { ...newReview, transaction: input.transaction,
        identity: { role: 'Owner', phone, name: input.owner, evidence },
        ...(approval ? { ownerConsent: { value: true, evidence } } : { manualOwnerRegistration: true }),
        property: { name: listingPropertyLabel(listing) || input.type + ' ' + input.area, type: input.type, location: input.area,
          ...(input.priceMyr != null ? { priceMyr: input.priceMyr } : {}) },
        whatsappNotes: input.notes };
      const id = randomUUID();
      const anchor = first ?? this.get('SELECT id FROM messages WHERE phone = ? ORDER BY coalesce(at, received) DESC, rowid DESC LIMIT 1', phone);
      if (!anchor) throw Error('Conversation not found.');
      this.run('INSERT INTO cases (id, phone, listing_key, url, opening, opened_at, review) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, phone, key, listing, anchor.id, first?.time ?? new Date().toISOString(), json(review));
      for (const row of rows)
        this.run('UPDATE messages SET manual_case = ?, case_id = ?, reason = NULL WHERE id = ?', id, id, row.id);
      this.audit(id, operator, 'open-whatsapp-owner-case', {
        approval: approval?.id ?? null, first: first?.id ?? null, last: last?.id ?? null, listing
      });
      return id;
    });
  }

  openRestoredOwnerCase(phone, input, operator) {
    return this.transaction(() => {
      if (phoneOf(phone) !== phone || !['WTS', 'WTL'].includes(input.transaction) ||
          ![input.owner, input.name, input.type, input.area].every(present))
        throw Error('Verify the owner’s phone and property details.');
      const peer = input.username ?? phone;
      let verifiedListing;
      let historyPhone = peer;
      if (peer !== phone) {
        if (!/^@[a-z0-9_.]{2,50}$/.test(peer)) throw Error('Invalid restored WhatsApp username.');
        const native = this.get("SELECT id FROM messages WHERE id = ? AND phone = ? AND json_extract(data, '$.source') = 'smb_message_echoes'",
          input.verifiedEcho, phone);
        const original = native && this.all(`SELECT id FROM messages WHERE phone = ?
          AND json_extract(data, '$.source') = 'whatsapp_web_history' AND json_extract(data, '$.direction') = 'out'`, peer)
          .find(row => nativeMessageId(native.id).endsWith(row.id.slice(historyPrefix.length)));
        const linked = this.get('SELECT value FROM settings WHERE key = ?', 'restored-chat-phone:' + peer)?.value;
        if ((!original && linked !== phone) || (linked && linked !== phone))
          throw Error('The restored username does not match the confirmed WhatsApp number.');
        if (linked === phone) historyPhone = phone;
        verifiedListing = this.get('SELECT value FROM settings WHERE key = ?', 'restored-chat-listing:' + peer)?.value;
      }
      const linksFromHistory = mudahLinks(verifiedListing ?? '');
      const history = this.all(`SELECT id, at, data, case_id FROM messages
        WHERE phone = ? AND at IS NOT NULL AND json_extract(data, '$.source') = 'whatsapp_web_history'
        ORDER BY at, rowid`, historyPhone).map(row => ({ ...row, ...parse(row.data) }));
      const openingIndex = history.findIndex(row => row.id === input.opening);
      const opening = history[openingIndex];
      const links = opening?.direction === 'out' ? mudahLinks(storedWhatsAppBody(opening) ?? '') : linksFromHistory;
      const [link] = links;
      if (links.length !== 1 || !link.id)
        throw Error('Select the original outbound Mudah link from this chat.');
      const existing = this.get('SELECT id, opening FROM cases WHERE phone = ? AND listing_key = ?', phone, link.key);
      if (opening && existing?.opening === opening.id) return existing.id;
      if (existing) throw Error('Review the existing case for this Mudah listing.');
      if (!opening) throw Error('Select the first recovered WhatsApp message.');
      if (this.get("SELECT 1 FROM cases WHERE phone = ? AND json_extract(review, '$.status') = 'Do Not Contact'", phone))
        throw Error('This number is marked Do Not Contact.');
      const following = history.slice(openingIndex + 1);
      const nextListing = following.findIndex(row => row.direction === 'out' &&
        mudahLinks(storedWhatsAppBody(row) ?? '').some(item => item.key !== link.key));
      const thread = nextListing < 0 ? following : following.slice(0, nextListing);
      const answer = thread.find(row => row.id === input.approval && row.direction === 'in');
      if (opening.case_id || thread.some(row => row.case_id) || !answer ||
          !['text', 'button', 'interactive'].includes(answer.type) || !storedWhatsAppBody(answer)?.trim())
        throw Error('Select a written owner approval in the unassigned chat following this listing.');
      const verified = { value: true, evidence: 'WhatsApp:' + answer.id };
      const review = { ...newReview, transaction: input.transaction, ownerConsent: verified,
        identity: { role: 'Owner', phone, name: input.owner, evidence: verified.evidence },
        property: { name: input.name, type: input.type, location: input.area } };
      if (opening.direction === 'in') review.restoredListing = link.url;
      const id = randomUUID();
      this.run('INSERT INTO cases (id, phone, listing_key, url, opening, opened_at, review) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, phone, link.key, link.url, opening.id, opening.at, json(review));
      for (const row of [opening, ...thread])
        this.run('UPDATE messages SET phone = ?, manual_case = ?, case_id = ?, reason = NULL WHERE id = ?', phone, id, id, row.id);
      if (peer !== phone)
        this.run('INSERT OR IGNORE INTO settings VALUES (?, ?)', 'restored-chat-phone:' + peer, phone);
      this.match(phone);
      this.audit(id, operator, 'open-restored-owner-case', { opening: opening.id, approval: answer.id,
        ...(peer !== phone ? { username: peer, verifiedEcho: input.verifiedEcho } : {}) });
      return id;
    });
  }

  review(id, update, operator, expectedVersion) {
    this.transaction(() => {
      const row = this.caseRow(id);
      if (expectedVersion !== undefined && expectedVersion !== digest(row.review))
        throw Error('Kes sudah dikemas kini. Muat semula butiran sebelum menyimpan');
      const previous = parse(row.review);
      const next = { ...previous, ...update };
      if (update.property && json(update.property) !== json(previous.property) && !update.details)
        next.details = null;
      if (update.materials?.value === true) {
        const included = this.view(id).assets.map(asset => asset.id);
        if (!included.length) throw Error('Simpan dan semak bahan sebelum mengesahkannya');
        next.materials = { ...update.materials, assetIds: included };
      }
      if (!statuses.includes(next.status)) throw Error('Status semakan tidak sah');
      if (next.status !== previous.status && !present(update.statusEvidence)) throw Error('Nyatakan bukti status');
      if (previous.status === 'Do Not Contact' && next.status !== previous.status)
        throw Error('Do Not Contact memerlukan proses pembatalan berasingan');
      if (row.contact_id && (next.transaction !== previous.transaction ||
          (next.identity?.name ?? '').trim().toLowerCase() !== (previous.identity?.name ?? '').trim().toLowerCase()))
        throw Error('Hubungan pemilik atau transaksi telah didaftarkan. Rujuk penyelia untuk pembetulan');
      const evidenceFields = ['identity', 'availability', 'marketing', 'photos', 'publicAdvertising', 'details', 'materials', 'agency', 'ownerConsent'];
      for (const field of evidenceFields) {
        const item = update[field];
        if (typeof item?.evidence !== 'string' || !item.evidence.startsWith('WhatsApp:')) continue;
        const record = this.get('SELECT case_id, data FROM messages WHERE id = ?', item.evidence.slice(9).trim());
        if (record?.case_id !== id || parse(record.data).source !== 'messages')
          throw Error('Bukti WhatsApp mesti datang daripada pelanggan untuk kes ini');
      }
      this.audit(id, operator, 'review', update);
      this.run('UPDATE cases SET review = ? WHERE id = ?', json(next), id);
    });
  }

  register(id, operator, legacy = {}, date = new Date()) {
    this.transaction(() => {
      const item = this.view(id);
      if (item.review.status !== 'Active' || !item.checks.identity || !item.checks.details)
        throw Error('Sahkan identiti dan butiran kes aktif sebelum pendaftaran');
      if (item.contact) return;
      const { identity, property, transaction } = item.review;
      const month = malaysiaMonth(date);
      let contact = this.get('SELECT * FROM contacts WHERE phone = ?', item.phone);
      if (legacy.raw && (!/^https:\/\/drive\.google\.com\/[^\s]+$/.test(legacy.raw) || !legacy.clientId))
        throw Error('Pautan Drive lama memerlukan Client ID yang disahkan');
      if (Object.keys(legacy).length && !present(legacy.evidence))
        throw Error('Bukti padanan daftar lama diperlukan');
      if (contact && (contact.owner.trim().toLowerCase() !== identity.name.trim().toLowerCase() ||
          (legacy.clientId && legacy.clientId !== contact.id) ||
          (legacy.contactId && legacy.contactId !== contact.external_id)))
        throw Error('Contact bagi nombor ini memerlukan semakan manusia');
      if (!contact) {
        if (legacy.contactId && !present(legacy.contactName)) throw Error('Kekalkan nama contact lama');
        const last = this.get("SELECT MAX(CAST(id AS INTEGER)) AS last FROM contacts WHERE id NOT LIKE 'TEST-%'").last ?? 0;
        const clientId = legacy.clientId ?? (this.mode === 'local' ? String(last + 1).padStart(4, '0') : null);
        if (!/^\d{4}$/.test(clientId ?? '') || clientId === '0000')
          throw Error('Client ID empat digit daripada daftar yang disahkan diperlukan');
        const name = legacy.contactName ?? ('PO ' + transaction + '-' + month.slice(2) + ' ' +
          clientId + ' ' + property.name.trim() + ' ' + identity.name.trim());
        this.run('INSERT INTO contacts VALUES (?, ?, ?, ?, ?)',
          clientId, item.phone, identity.name.trim(), name, legacy.contactId ?? null);
        contact = { id: clientId, name };
      }
      const prefix = transaction + '-' + month + '-';
      let reference = legacy.reference;
      if (reference) checkListingReference(this, id, transaction, reference, legacy.preserveShortReference === true);
      if (!reference && this.mode === 'local') {
        const refs = this.all('SELECT reference FROM cases WHERE reference LIKE ?', 'TEST-' + prefix + '%');
        const last = refs.reduce((max, row) => Math.max(max, Number(row.reference.slice(16, 21))), 0);
        if (last >= 99999) throw Error('Siri rujukan ujian sudah penuh');
        reference = 'TEST-' + prefix + String(last + 1).padStart(5, '0');
      }
      if (!reference) throw Error('Rujukan daripada daftar yang disahkan diperlukan');
      const linked = this.all("SELECT DISTINCT raw_ref FROM cases WHERE contact_id = ? AND raw_ref LIKE 'https:%'", contact.id);
      if (!legacy.raw && linked.length > 1) throw Error('Beberapa folder lama bagi contact ini. Sahkan folder kes');
      const raw = legacy.raw ?? linked[0]?.raw_ref ?? localRaw(contact);
      this.audit(id, operator, 'register', { reference, ...legacy });
      this.run('UPDATE cases SET contact_id = ?, reference = ?, os = ?, raw_ref = ? WHERE id = ?',
        contact.id, reference, legacy.os ?? null, raw, id);
    });
  }

  assignOwnerListingReference(id, phone, reference, operator) {
    this.transaction(() => {
      const listing = this.get(`SELECT c.reference, json_extract(c.review, '$.transaction') AS transactionType
        FROM cases c JOIN owner_prospect_registrations r ON r.case_id = c.id AND r.phone = c.phone
        JOIN contacts t ON t.phone = c.phone
        WHERE c.id = ? AND c.phone = ? AND r.withdrawn_at IS NULL AND json_extract(c.review, '$.status') = 'Active'`, id, phone);
      if (!listing) throw Error('Select an active registered owner listing.');
      if (listing.reference === reference) return;
      if (listing.reference) throw Error('This listing already has a reference. Refresh the profile.');
      if (!['WTS', 'WTL'].includes(listing.transactionType))
        throw Error('Set the listing transaction type in Stage 1 first.');
      checkListingReference(this, id, listing.transactionType, reference, false);
      const month = Number(reference.slice(8, 10));
      if (month < 1 || month > 12) throw Error('Enter a valid month in the property reference.');
      this.run('UPDATE cases SET reference = ? WHERE id = ?', reference, id);
      this.audit(id, operator, 'assign-listing-reference', { reference });
    });
  }

  ensureOwnerListingReference(id) {
    return this.transaction(() => {
      const listing = this.get(`SELECT c.reference, c.url, r.registered_at AS registeredAt,
        json_extract(c.review, '$.transaction') AS transactionType
        FROM cases c JOIN owner_prospect_registrations r ON r.case_id = c.id AND r.phone = c.phone
        JOIN contacts t ON t.phone = c.phone
        WHERE c.id = ? AND r.withdrawn_at IS NULL AND json_extract(c.review, '$.status') = 'Active'`, id);
      if (!listing || listing.reference) return listing?.reference ?? null;
      const type = listing.transactionType;
      const linkedType = mudahUrlFields(listing.url).transaction;
      if (!['WTS', 'WTL'].includes(type) || (['WTS', 'WTL'].includes(linkedType) && linkedType !== type)) return null;
      const registered = new Date(listing.registeredAt);
      if (!Number.isFinite(registered.getTime())) return null;
      const prefix = type + '-' + malaysiaMonth(registered) + '-';
      let last = 0;
      for (const row of this.all('SELECT reference FROM cases WHERE reference LIKE ?', prefix + '%')) {
        const match = /^(\d{4,5})(?:-[A-Z0-9-]+)?$/.exec(row.reference.slice(prefix.length));
        if (match) last = Math.max(last, Number(match[1]));
      }
      if (last >= 99999) return null;
      const reference = prefix + String(last + 1).padStart(5, '0');
      this.run('UPDATE cases SET reference = ? WHERE id = ?', reference, id);
      this.audit(id, 'NHC Stage 2', 'assign-listing-reference', { reference, previousSequence: last, automatic: true });
      return reference;
    });
  }

  workflowVersion(item) {
    const last = this.get('SELECT MAX(seq) AS seq FROM audit WHERE case_id = ?', item.id);
    return digest(json([item.reviewVersion, item.handoff, item.stage3, item.stage4, last.seq]));
  }

  currentWorkflow(id, version) {
    const item = this.view(id);
    if (version !== undefined && version !== this.workflowVersion(item))
      throw Error('This case has changed. Refresh before saving.');
    return item;
  }

  creative(id, data, operator, version) {
    this.transaction(() => {
      const item = this.currentWorkflow(id, version);
      if (!item.handoff || !['Draft', 'Approved', 'Changes Requested'].includes(data.approval) ||
          !present(data.adDraft) || !present(data.photoReview) || !present(data.posterReview))
        throw Error('Serahan sedia dan catatan semakan kreatif diperlukan');
      const record = { ...data, revision: this.handoffRevision(id, item.handoff) };
      this.audit(id, operator, 'stage3', record);
      this.run('UPDATE cases SET creative = ? WHERE id = ?', json(record), id);
    });
  }

  publication(id, data, operator, version) {
    this.transaction(() => {
      const item = this.currentWorkflow(id, version);
      const platform = data.platform?.trim();
      const link = present(data.url) ? URL.parse(data.url) : null;
      if (!item.stage3?.current || item.stage3.approval !== 'Approved' || !present(platform) ||
          !['Pending', 'Approved', 'Published'].includes(data.status) ||
          (present(data.url) && (link?.protocol !== 'https:' || link.username || link.password)) ||
          (data.status === 'Published' && (!link || !present(data.evidence))))
        throw Error('Semakan kreatif diluluskan, platform dan bukti penerbitan manual diperlukan');
      const row = this.caseRow(id);
      const previous = row.publication ? parse(row.publication) : null;
      const creativeRevision = digest(row.creative);
      const entries = previous?.creativeRevision === creativeRevision ? previous.entries : [];
      const record = { creativeRevision, entries: [...entries.filter(entry =>
        entry.platform.toLowerCase() !== platform.toLowerCase()), { ...data, platform }] };
      this.audit(id, operator, 'stage4', { ...data, platform });
      this.run('UPDATE cases SET publication = ? WHERE id = ?', json(record), id);
    });
  }

  snapshot() {
    return {
      cases: this.all('SELECT id FROM cases ORDER BY opened_at, id').map(row => this.view(row.id)),
      messages: this.all('SELECT * FROM messages ORDER BY received, rowid').map(row => ({ ...row, data: parse(row.data) })),
      mediaErrors: this.all('SELECT * FROM media_errors ORDER BY at'),
      audit: this.all('SELECT * FROM audit ORDER BY seq').map(row => ({ ...row, data: parse(row.data) }))
    };
  }
}
