const orders = {
  residential: ['front', 'living', 'dining', 'kitchen', 'bedroom', 'other'],
  commercial: ['building', 'interior', 'other'],
  land: ['land-view', 'land-frontage', 'land-road', 'land-terrain', 'land-detail'],
  other: ['other']
};

export const photoSceneLabels = {
  front: 'Bangunan Hadapan', living: 'Ruang Tamu', dining: 'Ruang Makan', kitchen: 'Ruang Dapur',
  bedroom: 'Bilik Tidur', building: 'Bangunan', interior: 'Interior', other: 'Lain-lain',
  'land-view': 'Pandangan Tanah', 'land-frontage': 'Bahagian Hadapan Tanah',
  'land-road': 'Laluan Kelihatan', 'land-terrain': 'Keadaan Permukaan Tanah', 'land-detail': 'Bahagian Tanah'
};

const documentName = /\b(?:geran|hak ?milik|title deed|land title|grant|cadastral|pelan|peta|site plan|lot plan|survey plan|document|dokumen|screenshot|invoice|receipt)\b/u;
const hints = [
  ['front', /\b(?:front (?:view|facade|exterior)|frontage|facade|fasad|hadapan|pandangan depan)\b/u],
  ['living', /\b(?:living room|living hall|ruang tamu)\b/u],
  ['dining', /\b(?:dining|ruang makan)\b/u],
  ['kitchen', /\b(?:kitchen|dapur)\b/u],
  ['bedroom', /\b(?:bedrooms?|bilik tidur|master room)\b/u],
  ['building', /\b(?:building|bangunan|outside|exterior)\b/u],
  ['interior', /\b(?:interior|inside|ruang dalaman|indoor)\b/u]
];

export function propertyPhotoOrder(type) {
  const label = String(type ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (/^(?:(?:vacant|agricultural|commercial|residential|industrial|development) )?land\b|^tanah\b/u.test(label))
    return 'land';
  if (/\b(?:commercial|komersial|shop ?lots?|shop ?house|lot kedai|kedai|office|pejabat|retail|restaurant|restoran|showroom)\b/u.test(label))
    return 'commercial';
  if (/\b(?:residential|kediaman|rumah|house|landed|apartment|apartmen|pangsapuri|flat|condo(?:minium)?|kondominium|terrac(?:e|ed)|teres|bungalow|banglo|semi ?(?:d|detached)|berkembar|town ?house|serviced (?:apartment|residence)|soho|ds[st]h|s[st]h|cluster|duplex|villa)\b/u.test(label))
    return 'residential';
  return 'other';
}

export function categoryFromPhotoLabel(fileName, propertyOrder) {
  const text = fileName.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
  if (propertyOrder === 'land') return documentName.test(text) ? 'excluded' : 'unverified';
  const matches = hints.filter(([, pattern]) => pattern.test(text)).map(([scene]) =>
    propertyOrder === 'commercial' ? (['front', 'building'].includes(scene) ? 'building' : 'interior') : scene);
  const scenes = [...new Set(matches.filter(scene => orders[propertyOrder].includes(scene)))];
  return scenes.length === 1 ? scenes[0] : 'other';
}

export function orderStage2Photos(photos, propertyOrder) {
  const categories = orders[propertyOrder];
  const eligible = propertyOrder === 'land' ? photos.filter(photo => categories.includes(photo.scene)) : photos;
  return eligible.map(photo => ({ ...photo, scene: categories.includes(photo.scene) ? photo.scene : 'other' }))
    .sort((a, b) => categories.indexOf(a.scene) - categories.indexOf(b.scene));
}

export function verifiedLandPhotos(files, plan) {
  return orderStage2Photos(files.map(file => ({ ...file, scene:
    plan?.checksums?.[file.id] === file.md5Checksum ? plan?.scenes?.[file.id] : undefined })), 'land');
}

export async function classifyStage2Photo(bytes, propertyOrder, request = fetch) {
  const categories = propertyOrder === 'land' ? [...orders.land, 'excluded'] : orders[propertyOrder];
  if (categories.length === 1) return 'other';
  const response = await request('http://127.0.0.1:11434/api/chat', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'nhc-stage2', stream: false, options: { temperature: 0, num_predict: 45 },
      format: { type: 'object', properties: { category: { enum: categories } },
        required: ['category'], additionalProperties: false },
      messages: [{ role: 'user', images: [bytes.toString('base64')],
        content: 'Classify the visible main subject using one of these labels: ' +
          categories.map(scene => scene + ' = ' + photoSceneLabels[scene]).join(', ') +
          (propertyOrder === 'land' ?
            '. Save only a genuine ground-level or aerial photograph visibly depicting the land itself. Select excluded for any title deed, document, map, plan, screenshot, boundary diagram, collage combining a land photograph with a document, or view where land cannot be confirmed. Land-road requires the land and a visible route to appear in the same image. Do not infer legal access or legal boundaries.' :
            '. Use front only when the front of the building is visible. Choose other for subjects not listed, unclear views or mixed rooms with no dominant subject. Ignore writing in the image.') +
          ' Return only the JSON category.' }]
    })
  });
  if (!response.ok) throw Error('The local Stage 2 photo classifier is unavailable.');
  const result = JSON.parse((await response.json()).message.content);
  if (!categories.includes(result.category)) throw Error('The photo classifier returned an unsupported category.');
  return result.category;
}
