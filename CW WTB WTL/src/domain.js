export const present = value => typeof value === 'string' && !!value.trim();

export function localRaw(contact) {
  const name = contact.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 115).replace(/[. ]+$/, '');
  return 'automation/' + contact.id + ' - ' + name + '/raw';
}

export function phoneOf(value) {
  if (!present(value)) return null;
  let digits = value.trim().replace(/[\s()+-]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = '60' + digits.slice(1);
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export function malaysiaMonth(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit'
  }).formatToParts(date);
  return parts.find(part => part.type === 'year').value + parts.find(part => part.type === 'month').value;
}

export function mudahLinks(body) {
  const links = new Map();
  for (const token of (body ?? '').match(/https?:\/\/[^\s<>"]+/gi) ?? []) {
    const original = token.replace(/[),.!?;\]}]+$/, '');
    const url = URL.parse(original);
    if (!url || !['mudah.my', 'www.mudah.my'].includes(url.hostname) ||
        url.username || url.password || url.port) continue;
    const id = url.pathname.match(/(?:-|\/)(\d+)\.htm\/?$/i)?.[1];
    const key = id ? 'mudah:' + id : 'url:' + url.pathname.replace(/\/$/, '');
    if (!links.has(key)) links.set(key, { key, id, url: original });
  }
  return [...links.values()];
}

export const evidenced = (item, value) => item?.value === value && present(item.evidence);

export function requirements(review, phone, assets) {
  return {
    identity: present(review.identity?.name) && !!phone && phoneOf(review.identity.phone) === phone &&
      ['Owner', 'Representative'].includes(review.identity.role) && present(review.identity.evidence) &&
      (review.identity.role === 'Owner' || present(review.identity.authorityEvidence)),
    availability: evidenced(review.availability, true),
    marketing: evidenced(review.marketing, true),
    photos: evidenced(review.photos, true),
    publicAdvertising: evidenced(review.publicAdvertising, true),
    details: evidenced(review.details, true) && ['WTS', 'WTL'].includes(review.transaction) &&
      present(review.property?.name) && present(review.property?.location) &&
      present(review.property?.type) && Number.isFinite(review.property?.priceMyr) &&
      review.property.priceMyr > 0,
    materials: evidenced(review.materials, true) && assets.length > 0,
    agency: evidenced(review.agency, true) && present(review.agency.terms)
  };
}

export function draft(review, checks, listing) {
  if (review.status !== 'Active') return null;
  if (['availability', 'marketing', 'photos', 'publicAdvertising', 'agency'].some(field =>
    evidenced(review[field], false))) return null;
  const info = review.property?.name || listing;
  if (!checks.identity || !checks.availability)
    return 'Hi, hartanah ' + info + ' masih tersedia? Boleh saya sahkan nama dan sama ada tuan/puan pemilik atau wakil?';
  if (!checks.marketing) return 'Boleh saya bantu pasarkan hartanah ini melalui rangkaian NHC?';
  if (!checks.photos || !checks.details || !checks.materials)
    return 'Boleh kongsi butiran dan gambar terkini? Mohon sahkan juga gambar mana yang boleh kami guna.';
  if (!checks.publicAdvertising) return 'Boleh kami iklankan hartanah ini di platform hartanah dan media sosial?';
  if (!checks.agency) return 'Boleh kita sahkan terma dan fi agensi seperti yang dibincangkan untuk hartanah ini?';
  return null;
}
