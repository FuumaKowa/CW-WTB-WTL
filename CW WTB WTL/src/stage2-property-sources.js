import { mudahLinks } from './domain.js';
import { readDrivePhoto, stage2ChatDraftFiles } from './google.js';
import { listingPropertyLabel } from './mudah-url.js';
import { ownerPropertyFields } from './whatsapp-property.js';

export function listingMoney(text) {
  const match = /\bRM\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d.,]|\s*[kKmM]\b)/i.exec(String(text ?? ''));
  const price = match ? Number(match[1].replaceAll(',', '')) : null;
  return Number.isFinite(price) && price > 0 ? price : null;
}

export function rentalPeriod(text) {
  if (/\/\s*(?:ekar|acre)\s*\/\s*(?:tahun|year)|per\s+acre\s+per\s+year/i.test(text)) return 'acre-year';
  if (/\/\s*(?:ekar|acre)\s*\/\s*(?:bulan|month)|per\s+acre\s+per\s+month/i.test(text)) return 'acre-month';
  if (/\b(?:setahun|per year|annually)\b|\/\s*(?:tahun|year)\b/i.test(text)) return 'year';
  if (/\b(?:sebulan|per month|monthly|sewa bulanan)\b|\/\s*(?:bulan|month)\b/i.test(text)) return 'month';
  return null;
}

const comparableText = value => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export async function compareStage2Property(get, item, rawLink, advertised) {
  const listing = mudahLinks(item.listing)[0];
  const { details } = await stage2ChatDraftFiles(get, rawLink, listing ? 'mudah:' + listing.id : item.id, false);
  const rawPrices = [];
  const sources = [];
  let rawArea;
  let rawType;
  let archivedPrice;
  let archivedPeriod;
  const rawTransactions = new Set();
  for (const file of details) {
    if (Number(file.size) > 256 * 1024) continue;
    const bytes = await readDrivePhoto(get, file.id);
    if (!bytes.length || bytes.length > 256 * 1024) continue;
    const text = bytes.toString('utf8').replace(/\r\n/g, '\n').trim();
    if (file.name === 'Raw Mudah Details.txt') {
      const section = text.split(/(?=^Listing \d+\s*$)/m).find(part => part.split('\n')[0].trim() === 'Listing ' + listing?.id);
      if (!section) continue;
      const priceLine = section.split('\n').find(line => /^Asking price:/i.test(line));
      archivedPrice = listingMoney(priceLine);
      archivedPeriod = rentalPeriod(priceLine ?? '');
    } else {
      const fields = ownerPropertyFields(text);
      rawArea ??= fields.area;
      rawType ??= text.match(/^\s*[-*•]?\s*(?:property type|jenis hartanah|jenis rumah)\s*:\s*([^\r\n]{2,80})/im)?.[1]?.trim();
      if (fields.transaction) rawTransactions.add(fields.transaction);
      for (const line of text.split('\n')) {
        if (/^\s*Reply to:/i.test(line) || /\b(?:deposit|perabot|furniture|fee|caj|yuran)\b/i.test(line) ||
            !/^\s*(?:[-*•]\s*)?(?:(?:recorded )?(?:asking |marketing |monthly )?(?:price|rent(?:al)?)|harga(?: jualan| sewa)?|sewa(?: bulanan)?|RM\s*[\d,]+(?:[.]\d+)?)\b/i.test(line)) continue;
        const price = listingMoney(line);
        if (price) rawPrices.push({ price, period: rentalPeriod(line), source: file.name });
      }
    }
    sources.push(file.name);
  }
  const snapshot = advertised?.status === 'ADVERTISED' ? JSON.parse(advertised.evidence) : {};
  const recorded = item.review.property ?? {};
  const property = {
    ...recorded,
    name: recorded.name || (listing && listingPropertyLabel(listing.url)) || null,
    type: rawType || recorded.type || snapshot['Property type'] || null,
    location: rawArea || recorded.location || snapshot.Area || null
  };
  const notes = [];
  for (const [label, raw, original] of [['Property type', rawType || recorded.type, snapshot['Property type']],
    ['Location', rawArea || recorded.location, snapshot.Area]]) {
    const first = comparableText(raw);
    const second = comparableText(original);
    if (first && second && !first.includes(second) && !second.includes(first)) {
      notes.push(label + ' is described differently in the raw/registered record and Mudah. Both sources are recorded.');
    }
  }
  const sourcesForPrice = [
    ...rawPrices,
    ...(advertised?.amount ? [{ price: advertised.amount, period: advertised.period, source: 'Mudah live listing' }] :
      archivedPrice ? [{ price: archivedPrice, period: archivedPeriod, source: 'Archived Mudah listing' }] : [])
  ];
  const amounts = [...new Set(sourcesForPrice.map(value => value.price))];
  const periods = [...new Set(sourcesForPrice.map(value => value.period).filter(Boolean))];
  const conflict = amounts.length > 1 || periods.length > 1 ||
    (amounts.length === 1 && recorded.priceMyr > 0 && recorded.priceMyr !== amounts[0]);
  if (conflict) notes.push('Price or rental terms differ between sources. The marketing drafts omit the amount pending factual reconciliation.');
  if (listing && advertised?.status !== 'ADVERTISED') notes.push('The original Mudah listing could not be opened. Available archived details are kept as reference.');
  const liveTransaction = snapshot.Transaction === 'Rental' ? 'WTL' : snapshot.Transaction === 'Sale' ? 'WTS' : null;
  const transactionConflict = [liveTransaction, ...rawTransactions].some(value => value && value !== item.review.transaction);
  if (transactionConflict) notes.push('Raw details and the original listing do not agree with the recorded transaction type.');
  const price = conflict ? null : amounts[0] ?? null;
  if (!price && !conflict) notes.push('No supported price was found in the raw details or Mudah listing.');
  if (price && item.review.transaction === 'WTL' && periods.length === 0) {
    notes.push('The rental period is unconfirmed. The marketing drafts omit the amount.');
  }
  return { property, sources, sourcesForPrice, conflict, transactionConflict, notes, price, period: periods[0] ?? null };
}
