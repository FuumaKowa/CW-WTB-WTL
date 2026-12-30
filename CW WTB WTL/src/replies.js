import { phoneOf } from './domain.js';
import { verifyImage } from './media.js';
import { listingPropertyLabel } from './mudah-url.js';

const windowMs = 24 * 60 * 60 * 1000;

export function replyContext(store, phone, now = new Date()) {
  const cases = store.all('SELECT id, url, reference, review FROM cases WHERE phone = ? ORDER BY opened_at DESC', phone)
    .map(row => {
      const review = JSON.parse(row.review);
      const name = review.property?.name;
      const savedName = typeof name === 'string' ? name.trim() : '';
      return { id: row.id, listing: row.url, reference: row.reference, name,
        propertyLabel: (savedName && !savedName.startsWith('/') && !URL.canParse(savedName) ? savedName : listingPropertyLabel(row.url)) || 'Unnamed property',
        owner: review.identity?.name, status: review.status };
    });
  const incoming = store.get(
    "SELECT MAX(at) AS last FROM messages WHERE phone = ? AND at <= ? AND json_extract(data, '$.source') = 'messages'",
    phone, now.toISOString()
  );
  const deadline = incoming.last ? new Date(Date.parse(incoming.last) + windowMs) : null;
  const expiresAt = deadline?.toISOString() ?? null;
  if (cases.some(item => item.status === 'Do Not Contact'))
    return { cases, expiresAt, reason: 'Nombor ini berstatus Do Not Contact.' };
  if (cases.length && cases.every(item => item.status === 'Hold'))
    return { cases, expiresAt, reason: 'Semua kes nombor ini sedang ditangguh.' };
  if (!deadline || deadline <= now)
    return { cases, expiresAt, reason: 'Balasan memerlukan mesej masuk dalam 24 jam yang lalu.' };
  return { cases, expiresAt, reason: null };
}

function asResult(row, previous = false) {
  const stale = row.state === 'sending' && Date.now() - Date.parse(row.created_at) > 40000;
  return {
    state: stale ? 'unknown' : row.state, error: row.error, messageId: row.meta_id, previous
  };
}

export function manualSender(options, env, request = fetch) {
  if (options.mode !== 'production' || !env.META_ACCESS_TOKEN || !/^v\d+\.\d+$/.test(env.META_GRAPH_VERSION ?? ''))
    return null;
  const endpoint = 'https://graph.facebook.com/' + env.META_GRAPH_VERSION + '/' + options.meta.phoneId;
  const graphPost = (path, body, type) => request(endpoint + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + env.META_ACCESS_TOKEN, ...(type ? { 'Content-Type': type } : {}) }, body
  });
  return async ({ phone, body, replyTo, attachment }) => {
    const payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone };
    let mediaId;
    if (attachment) {
      const { bytes, mime, ext } = attachment;
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', mime);
      form.set('file', new Blob([bytes], { type: mime }), 'gambar.' + ext);
      try {
        const upload = await graphPost('/media', form);
        const data = await upload.json();
        if (upload.ok && /^\d+$/.test(data.id ?? '')) mediaId = String(data.id);
      } catch { /* Muat naik sahaja belum menghantar mesej kepada penerima. */ }
      if (!mediaId) return { state: 'rejected', error: 'Meta tidak menerima muat naik gambar. Cuba hantar semula.' };
      payload.type = 'image';
      payload.image = { id: mediaId, ...(body ? { caption: body } : {}) };
    } else {
      payload.type = 'text';
      payload.text = { body, preview_url: false };
    }
    if (replyTo) payload.context = { message_id: replyTo };
    const response = await graphPost('/messages', JSON.stringify(payload), 'application/json');
    const data = await response.json();
    const id = data.messages?.[0]?.id;
    if (response.ok && typeof id === 'string' && id)
      return { state: 'accepted', id, ...(mediaId ? { mediaId } : {}) };
    if (response.status >= 400 && response.status < 500) {
      const code = Number(data.error?.code);
      if (code === 10 && /cannot access the provided paid message account/i.test(data.error?.message ?? '')) {
        return { state: 'rejected', error: 'Meta menyekat balasan (kod 10). Pentadbir perlu memberi pengguna sistem yang digunakan aplikasi akses kepada Messaging account dan WhatsApp account untuk 5057.' };
      }
      const suffix = Number.isSafeInteger(code) && code > 0 ? ' (kod ' + code + ')' : '';
      return { state: 'rejected', error: 'Meta menolak balasan' + suffix + '.' };
    }
    return { state: 'unknown', error: 'Meta belum mengesahkan status balasan.' };
  };
}

export async function sendManualReply(store, input, send) {
  const { requestId, phone, body, caseId = null, replyTo = null, actor } = input;
  const attachment = input.image && { bytes: input.image, ...verifyImage(input.image) };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId ?? ''))
    throw Error('ID permintaan balasan tidak sah');
  if (phoneOf(phone) !== phone || !phone || typeof body !== 'string' || (!attachment && (!body.trim() || body.length > 4096)))
    throw Error('Nombor WhatsApp dan balasan sehingga 4,096 aksara diperlukan');
  if (attachment && body.length > 1024) throw Error('Kapsyen gambar mesti 1,024 aksara atau kurang');
  if (typeof send !== 'function') throw Error('Akses penghantaran WhatsApp belum tersedia');

  const row = store.transaction(() => {
    const old = store.get('SELECT * FROM outbound_replies WHERE request_id = ?', requestId);
    if (old) {
      const oldImage = store.get('SELECT sha FROM outbound_reply_images WHERE request_id = ?', requestId);
      if (old.phone !== phone || old.body !== body || old.reply_to !== replyTo || (caseId && old.case_id !== caseId) || oldImage?.sha !== attachment?.sha)
        throw Error('Permintaan balasan ini sudah digunakan');
      return old;
    }

    const now = new Date();
    const { cases, reason } = replyContext(store, phone, now);
    if (reason) throw Error(reason);
    const selectedMessage = replyTo && store.get(
      "SELECT id, case_id FROM messages WHERE id = ? AND phone = ? AND json_extract(data, '$.source') = 'messages'", replyTo, phone
    );
    if (replyTo && !selectedMessage) throw Error('Petikan mesti daripada mesej masuk dalam perbualan ini');
    if (caseId && selectedMessage?.case_id && selectedMessage.case_id !== caseId)
      throw Error('Petikan mesej dikenal pasti untuk kes lain');

    const selectedId = caseId ?? selectedMessage?.case_id ?? (cases.length === 1 ? cases[0].id : null);
    if (cases.length && !selectedId) throw Error('Pilih kes untuk balasan ini');
    if (selectedId && cases.find(item => item.id === selectedId)?.status !== 'Active')
      throw Error('Pilih kes aktif dalam perbualan ini');

    store.run('INSERT INTO outbound_replies VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)',
      requestId, phone, selectedId, replyTo, body, actor, now.toISOString(), 'sending');
    if (attachment) store.run('INSERT INTO outbound_reply_images VALUES (?, ?)', requestId, attachment.sha);
    return null;
  });
  if (row) return asResult(row, true);

  let outcome;
  try { outcome = await send({ phone, body, replyTo, ...(attachment ? { attachment } : {}) }); }
  catch { outcome = { state: 'unknown', error: 'Sambungan terputus sebelum Meta mengesahkan balasan.' }; }
  store.transaction(() => {
    const reply = store.get('SELECT * FROM outbound_replies WHERE request_id = ?', requestId);
    store.run('UPDATE outbound_replies SET state = ?, meta_id = ?, error = ? WHERE request_id = ?',
      outcome.state, outcome.id ?? null, outcome.error ?? null, requestId);
    if (outcome.state === 'accepted') {
      const data = { source: 'nhc_manual_reply', type: attachment ? 'image' : 'text', body, context: replyTo,
        ...(attachment ? { media: { id: outcome.mediaId } } : {}) };
      store.run(`
        INSERT OR IGNORE INTO messages (id, phone, at, received, data, case_id, manual_case)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, outcome.id, phone, reply.created_at, reply.created_at, JSON.stringify(data), reply.case_id, reply.case_id);
    }
    if (reply.case_id) store.audit(reply.case_id, actor, 'whatsapp-manual-reply',
      { requestId, replyTo, state: outcome.state, messageId: outcome.id ?? null });
  });
  return { state: outcome.state, error: outcome.error, messageId: outcome.id };
}
