import { evidenced } from './domain.js';

const company = 'Nilai Harta Consultant Sdn Bhd';
const staff = 'Luqman Hakim';
const pending = 'PENDING VERIFICATION';
const currency = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR', currencyDisplay: 'narrowSymbol' });
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' });
const money = value => currency.format(value);
const status = (review, item) => evidenced(review[item], true) ? 'CONFIRMED IN CASE REVIEW' :
  evidenced(review[item], false) ? 'DECLINED IN CASE REVIEW' : 'PENDING OWNER CONFIRMATION';
const line = (name, value) => name + ' — ' + value;
const numbered = values => values.map((value, index) => (index + 1) + '. ' + value);
const valueOf = value => {
  const match = String(value ?? '').match(/^\s*(?:RM\s*)?(\d[\d,]*(?:\.\d+)?)/i);
  return match ? Number(match[1].replaceAll(',', '')) : null;
};

function checksFor(type) {
  if (/land|agricultur|tanah/i.test(type) && !/landed|house/i.test(type)) return [
    'Sahkan lot, mukim, daerah, keluasan dalam geran, sempadan dan akses jalan yang sah.',
    'Asingkan kategori tanah berdaftar daripada zon perancangan. Semak sekatan kepentingan, syarat nyata dan penggunaan melalui dokumen.',
    'Sahkan utiliti, saliran, risiko banjir, keluasan boleh guna dan syarat pajakan atau pemulihan jika berkaitan.'
  ];
  if (/warehouse|factory|industrial|kilang|gudang/i.test(type)) return [
    'Sahkan zon industri, kegunaan bangunan yang diluluskan dan lesen.',
    'Sahkan kapasiti elektrik, floor loading, siling, loading bay dan akses kenderaan berat.',
    'Semak keselamatan kebakaran, alam sekitar, saliran dan keselamatan tapak.'
  ];
  if (/shop|office|commercial|kedai|restoran|restaurant/i.test(type)) return [
    'Sahkan tingkat, keluasan boleh sewa, frontage, akses berasingan dan bilangan parkir.',
    'Sahkan meter utiliti, kegunaan dan lesen, akses pemunggahan, hak papan tanda dan kapasiti elektrik.',
    'Semak tempoh fit-out, deposit ubah suai dan tanggungjawab reinstatement.',
    ...(/restoran|restaurant/i.test(type) ? ['Sahkan inventori, kitchen exhaust, grease trap, gas, lesen F&B dan kebersihan. Semak kebolehpindahan lesen dengan pihak berkuasa.'] : [])
  ];
  if (/terrace|bungalow|semi|landed|teres|banglo/i.test(type)) return [
    'Sahkan keluasan tanah dalam geran, dimensi lot, built-up sebenar dan kedudukan lot.',
    'Semak pegangan, status Bumi, jenis hak milik, arah hadapan dan kelulusan sambungan atau ubah suai.',
    'Semak struktur, parkir, sejarah banjir, status penghuni dan terma vacant possession.'
  ];
  if (/flat|apart|condo|residence|kondominium|pangsapuri/i.test(type)) return [
    'Sahkan alamat unit, blok, tingkat, keluasan strata dan parkir yang terikat pada unit.',
    'Sahkan hak milik strata, pindah milik, penyelenggaraan, sinking fund, levi dan sekatan pembeli.',
    'Semak lif, fasiliti, pengurusan bangunan, penduduk atau penyewa dan terma vacant possession.'
  ];
  return ['Sahkan jenis hartanah, lokasi tepat, hak milik, keluasan dan keadaan bagi kes ini.'];
}

function calculations(advertised, transaction, note) {
  if (/\b(?:conflict|mismatch|berbeza|bercanggah)\b/i.test(note ?? ''))
    return ['Kiraan ditangguhkan sehingga percanggahan harga atau hartanah diselesaikan.'];
  const price = valueOf(advertised?.['Asking rent'] ?? advertised?.['Advertised price'] ??
    advertised?.['Asking price'] ?? advertised?.['Asking rental']);
  if (!price || !['WTS', 'WTL'].includes(transaction)) return ['Data harga atau transaksi belum cukup untuk kiraan.'];
  const area = valueOf(advertised?.['Built-up area'] ?? advertised?.['Floor area']);
  const advertisedLand = advertised?.['Land area'] ?? '';
  const land = valueOf(advertisedLand) * (/(?:acre|ekar)/i.test(advertisedLand) ? 43560 : 1);
  const commission = transaction === 'WTS' ? price * 0.03 : price;
  const sst = commission * 0.08;
  const total = commission + sst;
  const deposit = valueOf(advertised?.['Rental deposit']);
  return [
    'Asas kiraan ialah ' + money(price) + ' dalam iklan. Fi di bawah ialah formula standard dalaman dan tertakluk kepada persetujuan.',
    ...(area ? [line('Kadar bagi keluasan bangunan', money(price / area) + '/sq ft' + (transaction === 'WTL' ? '/bulan' : ''))] : []),
    ...(land ? [line('Keluasan tanah', land.toLocaleString('en-MY') + ' sq ft'), line('Kadar tanah', money(price / land) + '/sq ft')] : []),
    line('Komisen', money(commission)), line('SST 8% atas komisen', money(sst)), line('Jumlah fi agensi', money(total)),
    ...(transaction === 'WTS' ? [line('Anggaran hasil selepas fi agensi sahaja', money(price - total)),
      'Rental yield memerlukan data sewaan dan kos yang boleh disahkan.'] :
      [line('Sewa tahunan pada kadar iklan', money(price * 12)),
        ...(deposit ? [line('Deposit sewa yang diiklankan', money(deposit)),
          line('Sewa bulan pertama + deposit sewa sahaja', money(price + deposit) + ' (deposit lain dan caj tenancy masih perlu disahkan)')] :
          ['Kos masuk dan pecahan deposit masih perlu disahkan.'])])
  ];
}

function renderCase(contact, item) {
  const { prospect: p, record, advertised: ad, note, listingId, registration, receipt, archive, material } = item;
  const review = record.review;
  const type = ad?.['Property type'] ?? review.property?.type ?? 'Jenis hartanah belum disahkan';
  const title = ad?.['Property name'] ?? p.title ?? '';
  const area = ad?.Area ?? review.property?.location ?? pending;
  const description = title || type;
  const transaction = p.label === 'Sell' ? 'WTS' : p.label === 'WTL' ? 'WTL' : null;
  const typeLabel = transaction ?? 'TRANSAKSI KES BELUM DISAHKAN';
  const ref = record.reference ?? 'BELUM DIPERUNTUKKAN';
  const isArchived = ['created', 'existing'].includes(receipt?.state);
  const actionStatus = record.reference ? record.status.toUpperCase() : 'OWNER BERDAFTAR — PENDAFTARAN HARTANAH MENUNGGU SEMAKAN';
  const locationChecks = checksFor(type);
  const calculated = calculations(ad, transaction, note);
  const ownerFacts = [];
  if (review.whatsappNotes) ownerFacts.push(review.whatsappNotes);
  if (!/\b(?:mismatch|berbeza|bercanggah)\b/i.test(note ?? ''))
    ownerFacts.push(...material.details.map(row => row.body.replace(/\s+/g, ' ').trim()));
  const whatsapp = 'https://wa.me/' + contact.phone;
  const source = p.listing || 'Kes WhatsApp tanpa pautan iklan.';
  return [
    '*A. REGISTRATION OVERVIEW*',
    line('Client ID', contact.id), line('Rujukan hartanah', ref), line('Status', actionStatus),
    line('Staf lalai untuk semakan', staff), line('Hartanah', description), line('Kawasan dalam rekod', area),
    ...(!p.listing && p.priceMyr ? [line(transaction === 'WTL' ? 'Sewa bulanan dalam rekod' : 'Harga diminta dalam rekod',
      money(p.priceMyr))] : []),
    line('Nama contact', contact.owner), line('Nombor', '+' + contact.phone), whatsapp, source,
    ...(note ? [line('PENDING VERIFICATION', note)] : []), '',
    '*B. COMPLETE STAFF MARKETING ASSIGNMENT*',
    '*📋 STAFF MARKETING ASSIGNMENT — ' + typeLabel + '*',
    line('REF', ref), line('ASSIGNED TO', staff + ' (staf lalai; tugasan rasmi belum direkod)'),
    'STAGE 2 — MARKETING PREPARATION (draf semakan dalaman)', line('REGISTRATION', actionStatus),
    line('DATE', date.format(new Date(registration.registered_at)) + ' (tarikh daftar owner)'),
    'Hi Luqman, semak ' + description + ' di ' + area + '. Sahkan hartanah dan kebenaran owner sebelum menyediakan bahan pemasaran.', '',
    '*🏠 PROPERTY DETAILS*',
    '*ADVERTISED DETAILS*',
    ...(ad ? Object.entries(ad).map(([name, value]) => line(name, value)) : [p.listing ?
      'Butiran daripada halaman asal belum dapat disahkan. Semak pautan asal atau dapatkan tangkapan layar iklan.' :
      'Tiada sumber iklan untuk kes WhatsApp ini.']),
    '*CALCULATED DETAILS*', ...calculated,
    '*REGISTRATION PROVIDED DETAILS*', line('Contact', contact.owner + ' (+' + contact.phone + ')'),
    line('Staf lalai', staff), line('Kelulusan pemasaran awam', status(review, 'publicAdvertising')),
    '*OWNER CONFIRMED DETAILS*',
    ...(ownerFacts.length ? ownerFacts.map(value => line('Maklumat yang diberi dalam WhatsApp', value)) :
      ['Tiada butiran hartanah khusus yang boleh disahkan daripada balasan owner bagi kes ini.']),
    '*PENDING OWNER CONFIRMATION*',
    'Sahkan harga terkini, status tersedia, dokumen pemilikan, kuasa menjual/menyewa dan izin penggunaan gambar.', '',
    '*👤 OWNER / ADVERTISER DETAILS*',
    line('Contact WhatsApp', contact.owner + ' (+' + contact.phone + ')'), whatsapp,
    line('Pengiklan Mudah', ad?.Advertiser ?? pending),
    line('Profil pengiklan', ad?.['Advertiser profile'] ?? pending),
    'Pertalian antara contact, pengiklan dan pemilik berdaftar masih perlu disahkan dengan dokumen.',
    line('Availability', status(review, 'availability')), line('Marketing permission', status(review, 'marketing')),
    line('Commission agreement', status(review, 'agency')), '',
    '*🔗 ORIGINAL LISTING*', source, '',
    '*📌 ORIGINAL LISTING — PREVIOUSLY REPORTED ADVERTISED DETAILS*',
    line('Platform / Listing ID', listingId ? 'Mudah / ' + listingId : 'WhatsApp / tiada ID iklan'),
    line('Gambar pada iklan', ad?.['Listing photos'] ?? pending),
    line('Foto WhatsApp diarkibkan', String(archive?.photos ?? 0)),
    ...(archive?.whatsappFolder ? [archive.whatsappFolder] : []),
    line('Ringkasan iklan', ad?.['Advertised description'] ?? pending),
    ...(ad?.Facilities ? [line('Fasiliti diiklankan', ad.Facilities)] : []),
    ...(ad?.['Special conditions'] ? [line('Syarat iklan', ad['Special conditions'])] : []),
    ...(note ? [line('Percanggahan / perkara untuk semakan', note)] : []), '',
    '*📍 LOCATION HIGHLIGHTS*',
    line('Kelebihan lokasi menurut iklan', ad?.['Advertised location'] ?? pending),
    'Kemudahan berdekatan dan akses perlu disahkan mengikut alamat tepat. Profil buyer/tenant ialah potensi untuk semakan staf.', '',
    '*⚠️ IMPORTANT — PROPERTY VERIFICATION*', ...(note ? [note] : []), ...locationChecks, '',
    '*📌 IMPORTANT VERIFICATION CHECKLIST*',
    ...numbered(['Sahkan nama pemilik berdaftar dan kuasa menjual/menyewa.', ...locationChecks,
      'Sahkan harga atau sewa, ketersediaan, hak guna gambar dan terma fi secara berasingan.']), '',
    '*📌 ASSIGNED AGENT ACTION ITEMS*',
    ...numbered(['Padankan hartanah yang tepat dengan owner dan semak isu pada laporan ini.',
      'Minta dokumen, harga terkini dan bahan gambar yang dibenarkan.',
      'Rekod kebenaran pemasaran, persetujuan fi dan kemas kini registry sebelum publikasi atau handoff.']), '',
    '*📌 OWNER SEEDING STATUS — 5 SOP*',
    line('SOP 1 — Availability & owner name', status(review, 'availability') + ' | nama contact: ' + contact.owner),
    line('SOP 2 — Permission to market', status(review, 'marketing')),
    line('SOP 3 — Updated info & photos', status(review, 'photos') + ' | ' + (archive?.photos ?? 0) + ' foto WhatsApp dalam arkib'),
    line('SOP 4 — Public advertising permission', status(review, 'publicAdvertising')),
    line('SOP 5 — Commission fee', status(review, 'agency')), '',
    '*📌 REGISTRATION STATUS*', actionStatus,
    line('Google Contacts', isArchived ? 'Nombor disahkan dalam Google Contacts' : 'Menunggu penyimpanan atau pengesahan'),
    'PUBLIC ADVERTISING: HOLD untuk fail ringkasan ini. Sahkan semua kebenaran dan rujuk status kes sebelum penerbitan.', '',
    '*C. PROPERTY CALCULATIONS*', ...calculated, '',
    '*D. MONTHLY SUMMARY LISTING — NEW ENTRY*',
    ...(record.reference ? [
      '*' + record.reference + '*', line('Property', description + ', ' + area),
      line('Advertised price / rent', ad?.['Advertised price'] ?? ad?.['Asking rent'] ?? ad?.['Asking price'] ?? pending),
      line('Name', contact.owner), line('Contact', '+' + contact.phone), ...(note ? [line('Remarks', note)] : []), source
    ] : ['Entri bulanan menunggu rujukan rasmi. Client ID bukan nombor rujukan WTS/WTL.']), '',
    '*E. MASTER REGISTRY CHECKPOINT*',
    'Checkpoint yang dibekalkan dalam Master Prompt 2026, tertakluk kepada rekonsiliasi dengan registry rasmi.',
    'Nov 2026 — WTS-202611-00088 | WTL-202611-00019',
    'Dis 2026 — WTS-202612-00026 (26) | WTL-202612-00015 (15) | Jumlah 41',
    'Rujukan seterusnya menurut checkpoint — WTS-202612-00027 | WTL-202612-00016', '',
    '*F. REGISTRATION NOTES*',
    'Maklumat iklan, laporan WhatsApp dan kiraan digunakan untuk semakan dalaman. Rekod rasmi dan izin pemasaran perlu disahkan secara berasingan.',
    ...(note ? [note] : [])
  ].join('\n');
}

export function renderClientSummary(contact, cases) {
  return ['*CLIENT SUMMARY — ' + contact.id + '*', company, 'VE(1) 0134', 'Person in charge — Shahril Nizam',
    '', cases.map(item => renderCase(contact, item)).join('\n\n--------------------\n\n'),
    '', company, 'VE(1) 0134', ''].join('\n');
}
