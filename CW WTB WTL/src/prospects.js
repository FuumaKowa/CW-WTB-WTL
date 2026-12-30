import { malaysiaMonth, mudahLinks, phoneOf } from './domain.js';
import { mudahUrlFields } from './mudah-url.js';
import { ownerConsent, ownerStorageOptOut } from './owner-consent.js';

const manualRegistration = "json_extract(c.review, '$.manualOwnerRegistration') = 1";

const opening = `JOIN messages o ON o.id = c.opening AND o.phone = c.phone
  AND (${manualRegistration} OR (c.listing_key GLOB 'wa-owner:*' AND o.manual_case = c.id)
  OR (o.manual_case = c.id AND json_extract(o.data, '$.source') = 'messages'
  AND mudah_listing_key(c.url) = c.listing_key)
  OR (o.manual_case = c.id AND json_extract(o.data, '$.source') = 'whatsapp_web_history'
  AND ((json_extract(o.data, '$.direction') = 'out' AND mudah_listing_key(json_extract(o.data, '$.body')) = c.listing_key)
  OR (json_extract(o.data, '$.direction') = 'in' AND json_extract(c.review, '$.restoredListing') = c.url)))
  OR (o.at IS NOT NULL AND json_extract(o.data, '$.source') = 'smb_message_echoes'
  AND json_extract(o.data, '$.type') = 'text'
  AND mudah_listing_key(json_extract(o.data, '$.body')) = c.listing_key))`;
const recipientReplies = `FROM messages r WHERE r.phone = c.phone AND r.case_id = c.id
  AND (r.manual_case = c.id
  OR r.at > o.at OR (r.at = o.at AND (r.rowid > o.rowid OR json_extract(r.data, '$.context') = o.id)))
  AND (json_extract(r.data, '$.source') = 'messages'
  OR (r.manual_case = c.id AND json_extract(r.data, '$.source') = 'whatsapp_web_history'
  AND json_extract(r.data, '$.direction') = 'in'))
  AND json_extract(r.data, '$.type') NOT IN ('reaction', 'system')`;
export const matchedRecipientReply = `SELECT MIN(coalesce(r.at, r.received)) ${recipientReplies}`;
const firstReplyId = `SELECT r.id ${recipientReplies} ORDER BY coalesce(r.at, r.received), r.rowid LIMIT 1`;

// Keep the inbox filter and buyer profile on the same reply rules.
export const hasProspectFeedback = `EXISTS (SELECT 1 FROM cases c ${opening}
  WHERE c.phone = peers.phone AND (${matchedRecipientReply}) IS NOT NULL)`;

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
const firstClientId = 5;

const prospectRows = `SELECT c.id, c.phone, c.url, c.review, c.reference, c.contact_id AS clientId, c.opened_at AS openedAt,
  existing.id AS existingClientId, existing.owner AS existingOwner,
  EXISTS (SELECT 1 FROM cases blocked WHERE blocked.phone = c.phone AND json_extract(blocked.review, '$.status') = 'Do Not Contact') AS blocked,
  (${matchedRecipientReply}) AS feedbackAt, (${firstReplyId}) AS feedbackMessageId
  FROM cases c ${opening} LEFT JOIN contacts existing ON existing.phone = c.phone`;

function formatProspect(store, row) {
  const review = JSON.parse(row.review);
  const link = mudahUrlFields(row.url);
  const manual = review.manualOwnerRegistration === true;
  const optOutMessage = manual ? ownerStorageOptOut(store, row.phone) : null;
  const consent = optOutMessage ? { state: 'declined', messageId: optOutMessage } :
    row.feedbackAt ? ownerConsent(store, row, review) : { state: 'pending' };
  const canRegister = consent.state === 'granted' || (manual && consent.state !== 'declined');
  const fromLink = link.transaction;
  const reviewed = ['WTS', 'WTL'].includes(review.transaction) ? review.transaction : null;
  const transaction = fromLink && fromLink !== 'ambiguous' ? fromLink : reviewed || consent.propertyTransaction;
  const label = transaction === 'WTS' ? 'Sell' : transaction === 'WTL' ? 'WTL' : null;
  const type = clean(review.property?.type) || link.propertyType;
  const area = clean(review.property?.location) || link.area || consent.propertyArea;
  const identity = review.identity;
  const reviewedOwner = identity?.role === 'Owner' && phoneOf(identity.phone) === row.phone &&
    clean(identity.evidence) ? clean(identity.name) : '';
  const conflictingName = reviewedOwner && consent.name && reviewedOwner.toLowerCase() !== consent.name.toLowerCase();
  const client = conflictingName || (identity?.role === 'Representative') ? '' :
    reviewedOwner || consent.name || (consent.state === 'granted' ? consent.profileName : '');
  const clientId = row.clientId || (client && clean(row.existingOwner).toLowerCase() === client.toLowerCase() ? row.existingClientId : null);
  const active = review.status === 'Active' && !row.blocked;
  const missing = [];
  if (!row.feedbackAt && !manual) missing.push('Waiting for a matched recipient reply.');
  if (!canRegister) missing.push(consent.state === 'declined' ?
    'The recipient declined or withdrew approval.' : 'Waiting for a positive reply to the property outreach.');
  if (!active) missing.push('This case is on hold or marked Do Not Contact.');
  if (!label) missing.push('Open the Mudah listing and confirm WTS or WTL in the property case.');
  if (reviewed && fromLink && fromLink !== 'ambiguous' && reviewed !== fromLink)
    missing.push('The Mudah link and case transaction disagree. Review the property case.');
  if (!type || !area || !client) missing.push('Complete the property type, area and client name in the case.');
  if (!/^\d{4}$/.test(clientId ?? '') || clientId === '0000') missing.push(row.existingClientId ?
    'Review the existing client record for this phone number.' : 'Waiting for automatic Client ID assignment.');
  const month = malaysiaMonth(new Date(row.openedAt));
  const namePrefix = label && type && area && client ?
    'PO ' + label + ' ' + month.slice(0, 4) + '/' + month.slice(4) + ' ' + type + ' ' + area + ' ' + client : null;
  if (namePrefix && namePrefix.length + ' - 0000'.length > 150)
    missing.push('Shorten the contact name fields in the property case to 150 characters in total.');
  return { id: row.id, phone: row.phone, listing: row.url, reference: row.reference, title: clean(review.property?.name),
    openedAt: row.openedAt, feedbackAt: row.feedbackAt, label, missing, contactName: missing.length ? null : namePrefix + ' - ' + clientId,
    namePrefix, whatsappNotes: clean(review.whatsappNotes), priceMyr: review.property?.priceMyr,
    consent: consent.state, consentMessageId: consent.messageId, feedbackMessageId: row.feedbackMessageId, manual,
    needsListingDetails: Boolean((!reviewed || !clean(review.property?.type) || !clean(review.property?.location)) &&
      mudahLinks(row.url)[0]?.id),
    ownerName: client || null,
    ownerRegistrationName: active && canRegister && client ? client : null };
}

function assignClientId(store, prospect) {
  // Called inside the owner registration write transaction so competing workers allocate one ID per phone.
  if (store.get('SELECT 1 FROM contacts WHERE phone = ?', prospect.phone)) return;
  const { last } = store.get("SELECT MAX(CAST(id AS INTEGER)) AS last FROM contacts WHERE id GLOB '[0-9][0-9][0-9][0-9]'");
  const next = Math.max(firstClientId, (last ?? 0) + 1);
  if (next > 9999) return;
  const id = String(next).padStart(4, '0');
  const name = prospect.namePrefix ? prospect.namePrefix + ' - ' + id : prospect.ownerRegistrationName;
  store.run('INSERT INTO contacts (id, phone, owner, name) VALUES (?, ?, ?, ?)',
    id, prospect.phone, prospect.ownerRegistrationName, name);
  store.audit(prospect.id, 'NHC Owner Listing', 'allocate-client-id', { clientId: id, approvalMessageId: prospect.consentMessageId });
}

export function contactProspects(store, phone) {
  return store.all(prospectRows + ' WHERE c.phone = ? ORDER BY o.at DESC, c.id', phone).map(row => formatProspect(store, row));
}

export function syncOwnerRegistrations(store, phone = null) {
  store.transaction(() => {
    store.run(`DELETE FROM owner_prospect_feedback AS f
      WHERE (? IS NULL OR f.case_id IN (SELECT id FROM cases WHERE phone = ?)) AND NOT EXISTS (
      SELECT 1 FROM cases c ${opening} WHERE c.id = f.case_id AND (${matchedRecipientReply}) IS NOT NULL)`, phone, phone);
    const rows = store.all(prospectRows + ' WHERE (? IS NULL OR c.phone = ?) AND ((' + matchedRecipientReply +
      ') IS NOT NULL OR ' + manualRegistration +
      ' OR EXISTS (SELECT 1 FROM owner_prospect_registrations x WHERE x.case_id = c.id)) ORDER BY feedbackAt, o.at, c.id',
    phone, phone);
    const now = new Date().toISOString();
    for (const row of rows) {
      const prospect = formatProspect(store, row);
      if (prospect.feedbackMessageId) {
        store.run(`INSERT INTO owner_prospect_feedback VALUES (?, ?, ?, ?)
          ON CONFLICT(case_id) DO UPDATE SET message_id = excluded.message_id, feedback_at = excluded.feedback_at, owner_name = excluded.owner_name
          WHERE owner_prospect_feedback.message_id IS NOT excluded.message_id OR
            owner_prospect_feedback.feedback_at IS NOT excluded.feedback_at OR owner_prospect_feedback.owner_name IS NOT excluded.owner_name`,
        prospect.id, prospect.feedbackMessageId, prospect.feedbackAt, prospect.ownerName);
      }
      if (prospect.ownerRegistrationName) {
        if (store.mode === 'production') assignClientId(store, prospect);
        store.run(`INSERT INTO owner_prospect_registrations VALUES (?, ?, ?, ?, ?, NULL)
          ON CONFLICT(case_id) DO UPDATE SET name = excluded.name, consent_message_id = excluded.consent_message_id, withdrawn_at = NULL
          WHERE owner_prospect_registrations.name <> excluded.name OR
            owner_prospect_registrations.consent_message_id IS NOT excluded.consent_message_id OR
            owner_prospect_registrations.withdrawn_at IS NOT NULL`,
        prospect.id, prospect.ownerRegistrationName, prospect.phone, prospect.consentMessageId ?? null, now);
      } else if (prospect.consent !== 'granted') {
        store.run('UPDATE owner_prospect_registrations SET withdrawn_at = ? WHERE case_id = ? AND withdrawn_at IS NULL', now, prospect.id);
      }
    }
  });
}

export function pendingContactProspects(store, subject, now) {
  return store.all(`${prospectRows}
    LEFT JOIN prospect_contact_sync s ON s.case_id = c.id AND s.subject = ?
    WHERE (c.contact_id IS NOT NULL OR existing.id IS NOT NULL)
      AND ((${matchedRecipientReply}) IS NOT NULL OR ${manualRegistration})
      AND (s.case_id IS NULL OR (s.state IN ('retry', 'uncertain') AND s.retry_at <= ?))
    ORDER BY coalesce(s.retry_at, 0), o.at, c.id`, subject, now)
    .map(row => formatProspect(store, row)).filter(prospect => prospect.contactName ||
      (prospect.ownerRegistrationName && prospect.needsListingDetails));
}
