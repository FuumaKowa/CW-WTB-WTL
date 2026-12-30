import { localMeta } from '../src/config.js';
import { sign } from '../src/meta.js';

export const peer = '60000000101';
export const listing = 'https://www.mudah.my/apartmen-rekaan-99000001.htm';
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jewQAAAAASUVORK5CYII=', 'base64'
);
const time = 1797350340;

export function envelope(message, echo = false, meta = localMeta) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: meta.waba, changes: [{
      field: echo ? 'smb_message_echoes' : 'messages',
      value: {
        metadata: { phone_number_id: meta.phoneId, display_phone_number: meta.phone },
        [echo ? 'message_echoes' : 'messages']: [message]
      }
    }] }]
  };
}

export function opening(id = 'demo-open', url = listing, phone = peer, timestamp = time) {
  return envelope({
    id, from: localMeta.phone, to: phone, timestamp: String(timestamp),
    type: 'text', text: { body: 'Salam, saya dari NHC. ' + url }
  }, true);
}

export function inbound(id = 'demo-reply', phone = peer, extra = {}) {
  return envelope({
    id, from: phone, timestamp: String(time + 60), type: 'text',
    text: { body: 'Saya pemilik. Unit masih tersedia.' }, ...extra
  });
}

export function image(id = 'demo-image', phone = peer, context = 'demo-open') {
  return inbound(id, phone, {
    context: context ? { id: context } : undefined,
    type: 'image', image: { id: 'fixture-media', caption: 'Ruang tamu rekaan', mime_type: 'image/png' }
  });
}

export async function send(base, payload, signature) {
  const body = JSON.stringify(payload);
  return fetch(base + '/webhook', {
    method: 'POST', body,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature ?? sign(body, localMeta.secret) }
  });
}

const confirmed = evidence => ({ value: true, evidence });
export function sampleReview(transaction = 'WTS', phone = peer) {
  return {
    identity: { name: 'Aina Rekaan', phone, role: 'Owner', evidence: 'WhatsApp:demo-reply' },
    availability: confirmed('WhatsApp:demo-reply'),
    marketing: confirmed('Demo: kebenaran pemasaran direkodkan oleh penyemak'),
    photos: confirmed('Demo: izin gambar ruang tamu daripada pemilik'),
    publicAdvertising: confirmed('Demo: izin iklan awam daripada pemilik'),
    transaction,
    property: { name: 'Apartmen Rekaan', type: 'Apartmen', location: 'Bandar Rekaan', priceMyr: transaction === 'WTS' ? 320000 : 1400 },
    details: confirmed('Demo: butiran disahkan melalui panggilan'),
    materials: confirmed('Demo: gambar disemak'),
    agency: { ...confirmed('Demo: bukti persetujuan terma'), terms: 'Terma ujian dipersetujui secara bertulis' }
  };
}
