import { mudahLinks } from './domain.js';
import { boundedBytes, verifyImage } from './media.js';

const propertyTypes = [
  ['Apartment', /\b(?:apartment|apartmen|pangsapuri|flat)\b/i],
  ['Condominium', /\b(?:condominium|kondominium|condo)\b/i],
  ['Terrace house', /\b(?:terrac(?:e|ed)(?: house)?|rumah teres)\b/i],
  ['Semi-detached house', /\b(?:semi d|semid|semi detached|rumah berkembar)\b/i],
  ['Bungalow', /\b(?:bungalow|banglo)\b/i],
  ['Land', /\b(?:land|tanah)\b/i],
  ['Shop lot', /\b(?:shop ?lot|lot kedai|rumah kedai|kedai sewa|kedai untuk disewa)\b/i],
  ['Office', /\b(?:office|pejabat)\b/i],
  ['Warehouse', /\b(?:warehouse|gudang)\b/i],
  ['Factory', /\b(?:factory|kilang)\b/i]
];

function listingTitle(listing) {
  const url = URL.parse(typeof listing === 'string' ? listing : '');
  if (!url || !['https:', 'http:'].includes(url.protocol) || !['www.mudah.my', 'mudah.my'].includes(url.hostname)) return '';
  const slug = url.pathname.match(/\/([^/]+)-\d+\.htm\/?$/i)?.[1];
  if (!slug) return '';
  try { return decodeURIComponent(slug).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  catch { return ''; }
}

export function mudahUrlFields(listing) {
  const title = listingTitle(listing);
  const words = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const sell = /\b(?:want to sell|for sale|untuk di ?jual|wts)\b/.test(words);
  const rent = /\b(?:want to let|to let|for rent|for rental|untuk di ?sewa|wtl|(?:rumah|kedai|bilik|tanah) sewa)\b/.test(words);
  const transaction = sell && rent ? 'ambiguous' : sell ? 'WTS' : rent ? 'WTL' : null;
  const types = propertyTypes.filter(([, pattern]) => pattern.test(words));
  const explicitArea = title.match(/\b(?:for sale in|for rent in|to let in|untuk dijual di|untuk disewa di) ([\p{L}][\p{L} .']{1,75})$/iu)?.[1].trim();
  const shopArea = title.match(/\bkedai (?:sewa|untuk disewa) ([\p{L}][\p{L} .']{1,55}) (?:perak|kedah|perlis|selangor|johor|pahang|kelantan|terengganu|melaka|negeri sembilan|pulau pinang|kuala lumpur|putrajaya|sabah|sarawak|labuan)$/iu)?.[1];
  const area = explicitArea || shopArea?.replace(/\b[a-z]/g, letter => letter.toUpperCase());
  return { title: title || null, transaction, propertyType: types.length === 1 ? types[0][0] : null, area: area || null };
}

export function listingPropertyLabel(listing) {
  return listingTitle(listing)
    .replace(/^(?:for rent|for sale|want to sell|want to let|untuk dijual|untuk disewa)\s+/i, '')
    .replace(/\s+(?:for rent|for sale|untuk dijual|untuk disewa)$/i, '')
    .replace(/(?:^|\s)\p{L}/gu, letter => letter.toUpperCase());
}

export function mudahGalleryImageKey(name) {
  return /^([a-f0-9]{32}-\d{12,24})\.[a-z0-9]+$/i.exec(name)?.[1].toLowerCase();
}

const decodeHtml = value => value
  .replace(/&(?:nbsp|amp|quot|apos|#39|#x27);/gi, token => ({
    '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&#x27;': "'"
  })[token.toLowerCase()]);
const textFromHtml = html => decodeHtml(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const attribute = (tag, name) => decodeHtml(tag.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(["\'])(.*?)\\1', 'i'))?.[2] ?? '');

const propertyTypePattern = /^(?:(?:\d+|Single|Double|Triple)[ -]storey\s+)?(?:Retail space|Shop\s?lot|Shop house|Service[ds]? (?:residence|apartment)|Apartment|Condominium|Flat|Terrace[d]? house|Semi-detached house|Bungalow|(?:Agricultural|Residential|Commercial|Industrial) land|Land|Office(?: space)?|Warehouse|Factory|Industrial space|Room)\b/i;
const listingCategory = /^((?:.*?)\S)\s+(?:for\s+(sale|rent)|untuk\s+(dijual|disewa))(?=\s*[,|]|$)/i;
const malaysiaRegion = /\b(?:Johor|Kedah|Kelantan|Melaka|Negeri Sembilan|Pahang|Perak|Perlis|Pulau Pinang|Penang|Sabah|Sarawak|Selangor|Terengganu|Kuala Lumpur|Putrajaya|Labuan)\b/i;

export function mudahBrowserFields(listing, evidence) {
  const requested = mudahLinks(listing)[0];
  const url = URL.parse(evidence?.url ?? '');
  const observed = url && mudahLinks(url.href)[0];
  if (!requested?.id || observed?.id !== requested.id || url.protocol !== 'https:') return null;
  const normalize = value => typeof value === 'string' && value.length <= 250 ? value.replace(/\s+/g, ' ').trim() : '';
  const title = normalize(evidence.title);
  const category = normalize(evidence.category);
  const heading = normalize(evidence.heading);
  const property = normalize(evidence.propertyType);
  if (!title.endsWith(requested.id + ' | Mudah.my')) return null;
  const advertised = [title, category].map(value => value.match(listingCategory)).filter(Boolean);
  const transaction = new Set(advertised.map(match => /^(?:sale|dijual)$/i.test(match[2] ?? match[3]) ? 'WTS' : 'WTL'));
  const fromUrl = mudahUrlFields(listing).transaction;
  if (fromUrl && fromUrl !== 'ambiguous') transaction.add(fromUrl);
  const type = property.match(propertyTypePattern)?.[0] || (!property &&
    advertised.map(match => match[1].match(propertyTypePattern)?.[0]).find(Boolean));
  const place = title.slice(0, -(` ${requested.id} | Mudah.my`).length).split(',').slice(1).map(part => part.trim());
  const lastMetric = place.findLastIndex(part => /^\d[\d.,]*\s*(?:Bedroom|sq\.?ft|Acre|Hectare)/i.test(part));
  const area = malaysiaRegion.test(heading) && !listingCategory.test(heading) ? heading :
    (malaysiaRegion.test(place.at(-1) ?? '') ? place.slice(lastMetric + 1).join(', ') : '');
  if (!advertised.length || transaction.size !== 1 || !type || !area || area.length > 100) return null;
  return { transaction: [...transaction][0], type, area };
}

function advertisedFields(html, main, text, heading, source, fromUrl) {
  const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].find(([tag]) =>
    attribute(tag, 'rel').toLowerCase() === 'canonical');
  const canonicalUrl = canonical && URL.parse(attribute(canonical[0], 'href'), source.url);
  if (canonical && mudahLinks(canonicalUrl?.href)[0]?.id !== source.id)
    throw Error('The Mudah response points to a different listing.');

  const title = textFromHtml(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const categories = [title, ...[...main.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map(([, heading]) => textFromHtml(heading))].flatMap(value => {
      const match = value.match(listingCategory);
      const type = match?.[1].match(propertyTypePattern)?.[0];
      return type || /^others$/i.test(match?.[1] ?? '') ?
        [{ type, transaction: /^(?:sale|dijual)$/i.test(match[2] ?? match[3]) ? 'WTS' : 'WTL' }] : [];
    });
  const transactions = new Set(categories.map(category => category.transaction));
  if (fromUrl.transaction && fromUrl.transaction !== 'ambiguous') transactions.add(fromUrl.transaction);
  const typed = text.match(/\b(?:Property Type|Jenis Hartanah)\s+([^\n]{1,90})/i)?.[1];
  const type = typed?.match(propertyTypePattern)?.[0] || categories.find(category => category.type)?.type || fromUrl.propertyType;
  const area = heading.length <= 100 && malaysiaRegion.test(heading) && !listingCategory.test(heading) ? heading : null;
  return {
    transaction: transactions.size === 1 ? [...transactions][0] : null,
    transactionConflict: transactions.size > 1,
    type,
    area: area || fromUrl.area
  };
}

export async function mudahListingSnapshot(listing, request = fetch) {
  const source = mudahLinks(listing)[0];
  if (!source?.id) throw Error('The Mudah listing URL is invalid.');
  const page = new URL(source.url);
  page.protocol = 'https:';
  page.hostname = 'www.mudah.my';
  page.search = page.hash = '';
  const get = url => request(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  const html = (await boundedBytes(await get(page.href), 4 * 1024 * 1024)).toString('utf8');
  const main = (html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? html)
    .split(/<h[1-6]\b[^>]*>\s*(?:You May Also Like|Similar (?:Ads|Listings)|Iklan Serupa)/i)[0];
  const text = textFromHtml(main).split(/You May Also Like|Similar (?:Ads|Listings)|Iklan Serupa/i)[0];
  const heading = main.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const area = heading ? textFromHtml(heading) : '';
  const fromUrl = mudahUrlFields(listing);
  const advertised = advertisedFields(html, main, text, area, source, fromUrl);
  const grab = pattern => text.match(pattern)?.[1] ?? null;
  const details = {
    'Property type': advertised.type,
    'Area': area && area.length <= 100 ? area : fromUrl.area,
    'Transaction': advertised.transaction === 'WTL' ? 'Rental' : advertised.transaction === 'WTS' ? 'Sale' : null,
    'Asking price': grab(/\b(RM\s*[\d,.]+(?:\s*(?:per month|sebulan))?)/i),
    'Floor area': grab(/\b([\d,.]+\s*(?:sq\.?\s*ft\.?|sqft|kps))\b/i),
    'Completion year': grab(/\b(?:Completion Year|Tahun Siap)\s+(\d{4})\b/i),
    'Rental deposit': grab(/\b(?:Rental Deposit|Deposit Sewa)\s+(RM\s*[\d,.]+)/i),
    'Bedrooms': grab(/\b(?:Bedrooms?|Bilik Tidur)\s+(\d+)\b/i) || grab(/\b(\d+)\s+Beds?\b/i),
    'Bathrooms': grab(/\b(?:Bathrooms?|Bilik Mandi)\s+(\d+)\b/i) || grab(/\b(\d+)\s+Baths?\b/i),
    'Furnishing': grab(/\bFurnishing\s+(Partially Furnished|Fully Furnished|Unfurnished)\b/i),
    'Tenure': grab(/\b(Freehold|Leasehold)\b/i),
    'Parking': /\bFacilities\s+Parking\b/i.test(text) ? 'Listed' : null
  };
  if (!details['Asking price'] && !details['Floor area'] && !details.Bedrooms &&
      !/\b(?:Property Type|Jenis Hartanah)\b/i.test(text))
    throw Error('The Mudah response did not contain readable property details.');
  // Use gallery images matching the listing's title. Similar-property cards often use the same CDN.
  const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const galleryLabels = new Set([normalize(listingTitle(listing)), normalize(area), normalize(area.split(',')[0])].filter(Boolean));
  const photos = new Set();
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const alt = normalize(attribute(tag, 'alt') ?? '').replace(/ \d+$/, '');
    if (!galleryLabels.has(alt)) continue;
    const url = URL.parse(attribute(tag, 'src'));
    if (url?.origin === 'https://cdn.rnudah.com' && !url.username && !url.password && url.pathname.startsWith('/images/'))
      photos.add(url.origin + url.pathname);
  }
  return {
    advertised,
    details,
    galleryKeys: [...new Set([...photos].map(url => mudahGalleryImageKey(new URL(url).pathname.split('/').at(-1))).filter(Boolean))],
    async *photos() {
      if (!photos.size) throw Error('No matching Mudah listing photos were found.');
      for (const url of [...photos].slice(0, 20)) {
        const bytes = await boundedBytes(await get(url));
        yield { ...verifyImage(bytes), bytes };
      }
    }
  };
}
