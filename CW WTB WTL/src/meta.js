import { createHmac, timingSafeEqual } from 'node:crypto';
import { phoneOf } from './domain.js';

export function sameSecret(actual, expected) {
  if (typeof actual !== 'string') return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sign(body, secret) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

const array = value => Array.isArray(value) ? value : [];

export function whatsappBody(message) {
  let text;
  switch (message?.type) {
    case 'text': text = message.text?.body; break;
    case 'interactive':
      text = message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title;
      break;
    case 'button': text = message.button?.text; break;
    default: text = message?.image?.caption;
  }
  return typeof text === 'string' ? text : '';
}

export function storedWhatsAppBody(message) {
  return message.body || whatsappBody(message.original);
}

export function metaMessages(payload, meta) {
  const messages = [];
  if (payload?.object !== 'whatsapp_business_account') return messages;
  for (const entry of array(payload.entry)) {
    if (entry?.id !== meta.waba) continue;
    for (const change of array(entry.changes)) {
      const value = change?.value;
      const field = change?.field;
      if (value?.metadata?.phone_number_id !== meta.phoneId ||
          phoneOf(value.metadata.display_phone_number) !== meta.phone) continue;
      const echo = field === 'smb_message_echoes';
      if (!echo && field !== 'messages') continue;
      for (const message of array(echo ? value.message_echoes : value.messages)) {
        if (typeof message?.id !== 'string' || !message.id ||
            (echo && message.from && phoneOf(message.from) !== meta.phone)) continue;
        const userId = echo ? message.to_user_id : message.from_user_id;
        const contact = array(value.contacts).find(item => userId && item?.user_id === userId);
        const phone = phoneOf((echo ? message.to : message.from) || contact?.wa_id);
        const profile = !echo && (array(value.contacts).find(item => phone && phoneOf(item?.wa_id) === phone) ||
          (contact && (!contact.wa_id || phoneOf(contact.wa_id) === phone) ? contact : null));
        const profileName = typeof profile?.profile?.name === 'string' ? profile.profile.name.trim().slice(0, 200) : '';
        const seconds = Number(message.timestamp);
        const at = Number.isSafeInteger(seconds) && seconds > 0 && seconds < 253402300800
          ? new Date(seconds * 1000).toISOString() : null;
        messages.push({
          id: message.id, phone, userId, at, source: echo ? 'smb_message_echoes' : 'messages',
          type: message.type ?? 'unknown', body: whatsappBody(message),
          context: typeof message.context?.id === 'string' ? message.context.id : null,
          ...(profileName ? { profileName } : {}),
          media: typeof message.image?.id === 'string' ? message.image : null, original: message
        });
      }
    }
  }
  return messages;
}
