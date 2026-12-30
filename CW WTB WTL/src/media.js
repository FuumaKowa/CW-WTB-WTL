import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localRaw, present } from './domain.js';

const limit = 5 * 1024 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fileType(bytes) {
  if (bytes.length < 24 || bytes.length > limit) throw Error('Saiz gambar tidak sah');
  if (bytes.subarray(0, 8).equals(pngSignature) && bytes.toString('ascii', 12, 16) === 'IHDR' &&
      bytes.readUInt32BE(16) && bytes.readUInt32BE(20) && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND')
    return { mime: 'image/png', ext: 'png' };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes.at(-2) === 255 && bytes.at(-1) === 217) return { mime: 'image/jpeg', ext: 'jpg' };
  throw Error('Fail bukan JPEG atau PNG yang disokong');
}

export function writeAsset(folder, filename, bytes, sha) {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, filename);
  if (existsSync(path)) {
    if (hash(readFileSync(path)) !== sha) throw Error('Fail sedia ada tidak sepadan dengan hash');
    return path;
  }
  const temporary = join(folder, '.' + randomUUID() + '.partial');
  try {
    const fd = openSync(temporary, 'wx');
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  return path;
}

export function verifyImage(bytes, declared = {}) {
  const { mime, ext } = fileType(bytes);
  const sha = hash(bytes);
  if (declared.mime_type && declared.mime_type !== mime) throw Error('Jenis MIME tidak sepadan');
  if (declared.sha256 && ![sha, Buffer.from(sha, 'hex').toString('base64')].includes(declared.sha256))
    throw Error('Hash WhatsApp tidak sepadan');
  return { mime, ext, sha };
}

function save(store, id, bytes, messageId, source, metadata, operator, declared = {}) {
  const { mime, ext, sha } = verifyImage(bytes, declared);
  return store.transaction(() => {
    const item = store.view(id);
    if (item.review.status !== 'Active' || !item.raw) throw Error('Kes aktif dengan folder raw diperlukan');
    if (messageId && store.get('SELECT case_id FROM messages WHERE id = ?', messageId)?.case_id !== id)
      throw Error('Padanan gambar sudah berubah');
    const key = messageId ? 'wa:' + messageId : source + ':' + id + ':' + sha;
    const previous = store.get('SELECT * FROM materials WHERE id = ?', key);
    if (previous && (previous.hash !== sha || previous.case_id !== id)) throw Error('Konflik bahan sedia ada');
    const path = writeAsset(join(store.directory, localRaw(item.contact)), sha + '.' + ext, bytes, sha);
    if (previous) return JSON.parse(previous.data);
    const data = { ...metadata, path, mime, originalSource: source };
    store.run('INSERT INTO materials VALUES (?, ?, ?, ?, ?, ?, ?)',
      key, id, messageId, source, new Date().toISOString(), sha, JSON.stringify(data));
    store.audit(id, operator, 'raw-material', { key, sha, source });
    return data;
  });
}

export async function saveWhatsApp(store, messageId, load, operator) {
  const row = store.get('SELECT * FROM messages WHERE id = ?', messageId);
  const message = row ? JSON.parse(row.data) : null;
  try {
    if (!row?.case_id || !message.media || message.source !== 'messages')
      throw Error('Gambar masuk belum mempunyai padanan kes');
    const item = store.view(row.case_id);
    if (item.review.status !== 'Active' || !item.raw) throw Error('Kes belum boleh menerima bahan');
    const previous = store.get('SELECT * FROM materials WHERE id = ?', 'wa:' + messageId);
    if (previous?.case_id === row.case_id) {
      const existing = JSON.parse(previous.data);
      if (existsSync(existing.path) && hash(readFileSync(existing.path)) === previous.hash) return existing;
    }
    const cached = store.get('SELECT value FROM settings WHERE key = ?', 'media-cache:' + messageId);
    const backup = cached ? JSON.parse(cached.value) : null;
    const local = backup && existsSync(backup.path) ? readFileSync(backup.path) : null;
    const { bytes, declared } = local && hash(local) === backup.hash ? { bytes: local } : await load(message.media.id);
    const saved = save(store, row.case_id, bytes, messageId, 'WhatsApp', {
      caption: message.body, mediaId: message.media.id, messageTime: message.at
    }, operator, { ...declared, ...message.media });
    store.run('DELETE FROM media_errors WHERE id = ?', messageId);
    return saved;
  } catch (error) {
    if (row) store.run('INSERT OR REPLACE INTO media_errors VALUES (?, ?, ?)', messageId, error.message, new Date().toISOString());
    throw error;
  }
}

export function recordFallback(store, id, input, operator) {
  const candidate = store.view(id);
  if (candidate.status !== 'Owner Review' || (candidate.checks.materials && candidate.checks.details))
    throw Error('Gunakan sandaran hanya jika butiran atau bahan masih kurang');
  if (input.url !== candidate.listing || !['Unavailable', 'Reviewed'].includes(input.status) ||
      (input.status === 'Unavailable' && !present(input.reason))) throw Error('Catat pautan dan hasil semakan Mudah');
  if (input.status === 'Reviewed' && !present(input.notes)) throw Error('Catat butiran yang masih perlu disahkan');
  const result = {
    url: candidate.listing, status: input.status, reason: input.reason, notes: input.notes,
    verification: 'Pending Verification', at: new Date().toISOString()
  };
  if (input.path) {
    if (input.status !== 'Reviewed' || !present(input.rightsEvidence)) throw Error('Bukti hak memperoleh dan menyimpan gambar diperlukan');
    save(store, id, readFileSync(input.path), null, 'Mudah', {
      url: result.url, rightsEvidence: input.rightsEvidence, caption: input.caption,
      verification: 'Pending Verification'
    }, operator);
  }
  store.transaction(() => {
    store.audit(id, operator, 'mudah', result);
    store.run('UPDATE cases SET fallback = ? WHERE id = ?', JSON.stringify(result), id);
  });
  return result;
}

export async function boundedBytes(response, max = limit) {
  if (!response.ok) throw Object.assign(Error('Perkhidmatan media menjawab HTTP ' + response.status), { status: response.status });
  if (Number(response.headers.get('content-length')) > max) throw Error('Fail media terlalu besar');
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > max) throw Error('Fail media terlalu besar');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function metaMedia(options, env, request = fetch) {
  if (!['sandbox', 'production'].includes(options.mode) || !/^v\d+\.\d+$/.test(env.META_GRAPH_VERSION ?? '') || !env.META_ACCESS_TOKEN)
    throw Error('Media Meta memerlukan versi Graph dan token bagi nombor yang dikonfigurasi');
  const get = url => request(url, {
    headers: { Authorization: 'Bearer ' + env.META_ACCESS_TOKEN }, redirect: 'error',
    signal: AbortSignal.timeout(15000)
  });
  return async id => {
    if (!/^\d+$/.test(id)) throw Error('ID media Meta tidak sah');
    const graph = 'https://graph.facebook.com/' + env.META_GRAPH_VERSION + '/' + id +
      '?phone_number_id=' + encodeURIComponent(options.meta.phoneId);
    const declared = JSON.parse(await boundedBytes(await get(graph), 64 * 1024));
    const url = URL.parse(declared.url);
    if (url?.origin !== 'https://lookaside.fbsbx.com' || url.username || url.password)
      throw Error('Host muat turun media Meta tidak diluluskan');
    const bytes = await boundedBytes(await get(url));
    return { bytes, declared };
  };
}
