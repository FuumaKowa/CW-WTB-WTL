import { mudahLinks } from './domain.js';
import { storedWhatsAppBody } from './meta.js';
import { mudahUrlFields } from './mudah-url.js';
import { givesPropertyDetails } from './whatsapp-property.js';

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
  .replace(/\b(?:jln|jalan)\b/g, 'jalan').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const addressLine = /(?:^|\n)[ \t]*(?:[-*•][ \t]*)?(?:(?:alamat(?: penuh)?|(?:full )?address|location|lokasi)\s*[:\-]\s*([^\r\n]+)|((?:no\.?\s*\d|(?:jalan|jln|lorong)\s+)[^\r\n]+))/i;
const addressOf = body => {
  const match = addressLine.exec(body);
  return normalize(match?.[1] ?? match?.[2]);
};
const streetOf = address => address.match(/^(?:no )?\d+[a-z]?\s+[^,]+/)?.[0]
  .replace(/^(?:no )?/, '').split(' ').slice(0, 4).join(' ') ?? '';
const hasPhrase = (body, phrase) => phrase && (' ' + body + ' ').includes(' ' + phrase + ' ');
const sameStreet = (first, second) => Boolean(first && second &&
  (first === second || first.startsWith(second + ' ') || second.startsWith(first + ' ')));
const maxGap = 30 * 60_000;
const inbound = data => data.source === 'messages' ||
  (data.source === 'whatsapp_web_history' && data.direction === 'in');

export function detectOwnerChatMaterials(store, phone, caseId) {
  const candidates = store.all('SELECT id, listing_key, url, review FROM cases WHERE phone = ?', phone).map(row => {
    const review = JSON.parse(row.review);
    const area = normalize(review.property?.location || mudahUrlFields(row.url).area);
    const title = normalize(review.property?.name);
    return { id: row.id, key: row.listing_key, area, title,
      street: streetOf(addressOf(review.whatsappNotes ?? '')) };
  });
  const rows = store.all(`SELECT id, case_id, manual_case, coalesce(at, received) AS time, data
    FROM messages WHERE phone = ? ORDER BY coalesce(at, received), rowid`, phone);
  let active = null;
  let activeStreet = '';
  let blockImplicit = false;
  let lastEvidence = 0;
  const associations = new Map();
  const matches = [];

  for (const row of rows) {
    const data = JSON.parse(row.data);
    const body = storedWhatsAppBody(data) ?? '';
    const address = addressOf(body);
    const street = streetOf(address);
    const links = mudahLinks(body);
    const at = Date.parse(row.time);
    if (at - lastEvidence > maxGap) { active = null; activeStreet = ''; }

    if (row.manual_case) {
      if (active !== row.manual_case) activeStreet = '';
      active = row.manual_case;
      blockImplicit = false;
      lastEvidence = at;
    } else if (links.length) {
      const sameListing = links.length === 1 ? candidates.find(candidate => candidate.key === links[0].key) : null;
      active = sameListing?.id ?? null;
      activeStreet = sameListing?.street ?? '';
      blockImplicit = !active;
      lastEvidence = at;
    } else if (address) {
      const text = normalize(body);
      const exact = candidates.filter(candidate => sameStreet(candidate.street, street));
      const byArea = candidates.filter(candidate => !candidate.street &&
        (hasPhrase(text, candidate.area) || hasPhrase(text, candidate.title)));
      const options = exact.length ? exact : byArea;
      const found = options.length === 1 ? options[0].id : null;
      const changedAddress = active && active === found && activeStreet && street && !sameStreet(activeStreet, street);
      active = changedAddress ? null : found;
      activeStreet = active ? street : '';
      blockImplicit = !active;
      lastEvidence = at;
    } else if (!blockImplicit && row.case_id && row.case_id !== active) {
      if (active !== row.case_id) activeStreet = '';
      active = row.case_id;
      lastEvidence = at;
    }

    const related = row.manual_case || (data.context ? associations.get(data.context) ?? active : active);
    if (!related) continue;
    associations.set(row.id, related);
    if (related !== caseId || (row.case_id && row.case_id !== caseId) || !inbound(data)) continue;
    if ((data.type === 'image' && data.media?.id) || (data.type === 'text' && (address || givesPropertyDetails(body)))) {
      matches.push(row.id);
      if (related === active) lastEvidence = at;
    }
  }
  return matches;
}
