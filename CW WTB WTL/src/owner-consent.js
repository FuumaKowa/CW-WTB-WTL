import { storedWhatsAppBody } from './meta.js';
import { ownerPropertyFields, suppliesPropertyValue } from './whatsapp-property.js';

export const ownerConsentPrompt = 'Jika anda pemilik hartanah ini, adakah anda bersetuju NHC mendaftarkan anda dalam Owner Listing dan menyimpan nama serta nombor WhatsApp anda dalam Google Contacts NHC? Jika setuju, balas SETUJU NHC: Nama penuh. Jika tidak setuju, balas TIDAK SETUJU NHC. Anda boleh tarik balik dengan membalas TARIK BALIK NHC.';

const tidy = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
const ownerIntent = /\b(?:(?:saya|kami|sy|i|we) (?:nak|mahu|ingin|want to|need to)|(?:boleh|tolong|mohon|please) (?:bantu(?: saya)?|help(?: me)?))\s+(?:cari(?:kan)?\s+(?:tenant|penyewa|pembeli|buyer)|jual|sewakan|pasarkan|find\s+(?:a\s+)?(?:tenant|buyer)|sell|let|market|list)\b/i;
const approval = /^(?:ya|yes|ye|boleh|ok(?:ay)?|baik|setuju|approved|i agree|sure)(?:[\s,.!👍✅]+(?:boleh|setuju|silakan|teruskan|please proceed|go ahead))?[\s,.!👍✅]*$/iu;
const optOut = /^(?:tidak setuju nhc|tarik balik nhc)[.!]?$/i;
const refusal = /\b(?:(?:saya|kami|sy|i|we)\s+)?(?:tak|tidak|x|don't|do not|not)\s+(?:berminat|interested|(?:nak|mahu|want to)\s+(?:jual|sewakan|pasarkan|sell|let|market)|(?:boleh|setuju|agree to)\s+(?:pasarkan|market|jual|sell|sewakan|let))\b|\b(?:jangan hubungi|stop contacting|wrong number|salah nombor)\b/i;
const refusesStorage = /\b(?:jangan|do not|don't|(?:tak|tidak)\s+(?:setuju|benarkan|boleh))\b.{0,36}\b(?:simpan|save|daftar|register)\b/i;
const qualified = /\b(?:kalau|jika|if|unless|only if)\b/i;
const ownListing = /\b(?:saya|kami|sy|i am|i'm|we are)\s+(?:(?:the|adalah)\s+)?(?:owner|pemilik|tuan rumah)\b/i;
const deniesOwnership = /\b(?:bukan|not|wakil|representative)\b/i;
const refersToOwnHome = /\b(?:my (?:house|property|unit)|rumah saya|unit saya|hartanah saya)\b/i;
const invitesBuyer = /\b(?:customer|buyer|pembeli)\b.*\b(?:let me know|beritahu saya|maklumkan saya|hubungi saya)\b/i;
const validName = name => name.length >= 2 && name.length <= 100 && /^[\p{L}\p{M}][\p{L}\p{M} .,'’@/-]+$/u.test(name) &&
  !/\b(?:bukan|wakil|ejen|agent|representative|tidak|tak|jangan|not|cancel)\b/i.test(name);
const marketingRequest = body => !/\b(?:gambar|foto|photos?|images?)\b/i.test(body) &&
  /\b(?:boleh|izin|may|can|can we)\b.{0,72}\b(?:pasarkan|market(?:kan)?|sewakan|sell|jual|cari(?:kan)?\s+(?:tenant|penyewa|buyer|pembeli)|find\s+(?:a\s+)?(?:tenant|buyer))\b/i.test(body);
const outgoing = source => source === 'smb_message_echoes' || source === 'nhc_manual_reply';

export function ownerStorageOptOut(store, phone) {
  const messages = store.all(`SELECT id, data FROM messages WHERE phone = ?
    AND json_extract(data, '$.type') IN ('text','button','interactive')
    AND (json_extract(data, '$.source') = 'messages' OR
      (json_extract(data, '$.source') = 'whatsapp_web_history' AND json_extract(data, '$.direction') = 'in'))
    ORDER BY coalesce(at, received) DESC, rowid DESC`, phone);
  for (const message of messages) {
    const body = tidy(storedWhatsAppBody(JSON.parse(message.data)));
    if (optOut.test(body) || refusesStorage.test(body)) return message.id;
    if (/^setuju nhc:\s*(.{2,100})$/iu.test(body)) return undefined;
  }
}

export function ownerConsent(store, row, review) {
  const messages = store.all(`SELECT m.id, m.data, m.manual_case, q.data AS quoted FROM messages m
    LEFT JOIN messages q ON q.id = json_extract(m.data, '$.context') AND q.phone = m.phone AND q.case_id = m.case_id
      AND (coalesce(q.at, q.received), q.rowid) < (coalesce(m.at, m.received), m.rowid)
    WHERE m.case_id = ? AND m.phone = ? AND coalesce(m.at, m.received) >= ? AND json_extract(m.data, '$.type') IN ('text','button','interactive','image')
    ORDER BY coalesce(m.at, m.received), m.rowid`, row.id, row.phone, row.openedAt);
  let promptSeen = false;
  let lastOutgoing = '';
  let profileName = '';
  let result = { state: 'pending' };
  let ownerInvitedLead = false;
  const areas = new Map();
  const transactions = new Set();
  const reviewed = review.ownerConsent;
  const reviewedId = /^WhatsApp:(.+)$/.exec(reviewed?.evidence ?? '')?.[1]?.trim();
  for (const message of messages) {
    const data = JSON.parse(message.data);
    const reviewedHistory = data.source === 'whatsapp_web_history' &&
      data.direction === 'in' && message.manual_case === row.id;
    const originalBody = storedWhatsAppBody(data) ?? '';
    const body = tidy(originalBody);
    if (outgoing(data.source)) {
      if (body === ownerConsentPrompt) promptSeen = true;
      lastOutgoing = body;
      continue;
    }
    if (data.source !== 'messages' && !reviewedHistory) continue;
    const profile = tidy(data.profileName);
    if (validName(profile)) profileName = profile;
    if (data.type === 'image') continue;
    if (optOut.test(body) || refusal.test(body) || refusesStorage.test(body)) {
      result = { state: 'declined', messageId: message.id };
      ownerInvitedLead = false;
      areas.clear();
      transactions.clear();
      continue;
    }
    if (message.id === reviewedId) {
      result = { state: reviewed.value === true ? 'granted' : 'declined', messageId: message.id };
      continue;
    }
    if (reviewedHistory) continue;
    const accepted = promptSeen && /^setuju nhc:\s*(.{2,100})$/iu.exec(body);
    const name = accepted && accepted[1].trim();
    if (name && validName(name)) {
      result = { state: 'granted', messageId: message.id, name };
      continue;
    }
    const quoted = message.quoted ? JSON.parse(message.quoted) : null;
    const request = data.context ? (outgoing(quoted?.source) ? tidy(storedWhatsAppBody(quoted)) : '') :
      data.type === 'text' ? lastOutgoing : '';
    if (data.type === 'text' && marketingRequest(request) && refersToOwnHome.test(body) && invitesBuyer.test(body))
      ownerInvitedLead = true;
    const sharesOwnProperty = ownListing.test(body) && !deniesOwnership.test(body) && suppliesPropertyValue(body);
    const sharesInvitedProperty = ownerInvitedLead && suppliesPropertyValue(body);
    const positive = !qualified.test(body) &&
      (data.type === 'text' && (ownerIntent.test(body) || sharesOwnProperty || sharesInvitedProperty) ||
        approval.test(body) && marketingRequest(request));
    if (positive && result.state !== 'granted') result = { state: 'granted', messageId: message.id };
    if (data.type === 'text' && result.state === 'granted') {
      const { area, transaction } = ownerPropertyFields(originalBody);
      if (area) areas.set(area.toLowerCase(), area);
      if (transaction) transactions.add(transaction);
    }
  }
  return { ...result, profileName,
    ...(areas.size === 1 ? { propertyArea: areas.values().next().value } : {}),
    ...(transactions.size === 1 ? { propertyTransaction: transactions.values().next().value } : {}) };
}
