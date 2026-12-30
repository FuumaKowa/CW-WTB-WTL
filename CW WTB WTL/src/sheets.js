const tabs = [
  'INBOUND_QUEUE', 'CHAT_LOG', 'OWNER_PROSPECTS', 'OWNER_REVIEW',
  'OWNER_SEEDING', 'RAW_EVENT_QUEUE', 'RAW_MATERIALS', 'STAGE_2'
];

function endpoint(env) {
  const key = env.NHC_MODE === 'production' ? 'GOOGLE_PRODUCTION_SPREADSHEET_ID' : 'GOOGLE_COPY_SPREADSHEET_ID';
  const id = env[key];
  if (!/^[a-zA-Z0-9_-]+$/.test(id ?? '')) throw Error('Nyatakan ' + key);
  return 'https://sheets.googleapis.com/v4/spreadsheets/' + id;
}

const tabA1 = name => "'" + name + "'";

async function metadata(get, base) {
  const data = await get(base + '?fields=spreadsheetId,properties(title),sheets(properties(title,sheetType,gridProperties))');
  return Object.fromEntries(data.sheets.filter(sheet => tabs.includes(sheet.properties.title))
    .map(sheet => [sheet.properties.title, sheet.properties.gridProperties]));
}

async function values(get, base, ranges) {
  const query = new URLSearchParams({ valueRenderOption: 'FORMULA' });
  for (const range of ranges) query.append('ranges', range);
  return (await get(base + '/values:batchGet?' + query)).valueRanges.map(range => range.values ?? []);
}

export async function inspectHeaders(get, env) {
  const base = endpoint(env);
  const grids = await metadata(get, base);
  const names = Object.keys(grids);
  const sets = names.length ? await values(get, base, names.map(name => tabA1(name) + '!1:1')) : [];
  return Object.fromEntries(tabs.map(name => {
    const index = names.indexOf(name);
    return [name, index < 0 ? null : sets[index][0] ?? []];
  }));
}

function exportRows(snapshot) {
  const messages = snapshot.messages.map(({ data, ...row }) => ({
    id: data.id, phone: row.phone, time: row.at, received: row.received, source: data.source,
    type: data.type, body: data.body, context: data.context, mediaId: data.media?.id,
    caseId: row.case_id, reason: row.reason, status: row.case_id ? 'Matched' : 'Review'
  }));
  const cases = snapshot.cases.map(item => ({
    id: item.id, phone: item.phone, listing: item.listing, opening: item.opening, status: item.status,
    reference: item.reference, os: item.os, clientId: item.contact?.id, contactName: item.contact?.name,
    contactId: item.contact?.external_id, raw: item.raw?.startsWith('https:') ? item.raw : null,
    draft: item.draft, review: item.review, checks: item.checks, fallback: item.fallback,
    transaction: item.review.transaction, property: item.review.property?.name,
    stage3: item.stage3, stage4: item.stage4, adDraft: item.handoff?.adDraft
  }));
  return {
    INBOUND_QUEUE: messages.filter(message => message.source === 'messages'),
    CHAT_LOG: messages,
    OWNER_PROSPECTS: cases,
    OWNER_REVIEW: cases,
    OWNER_SEEDING: cases,
    RAW_EVENT_QUEUE: messages.filter(message => message.mediaId),
    RAW_MATERIALS: snapshot.cases.flatMap(item => item.assets.map(asset => ({
      id: asset.id, caseId: item.id, messageId: asset.message_id, time: asset.recorded,
      source: asset.source, sha256: asset.hash, url: asset.data.driveUrl,
      caption: asset.data.caption, rightsEvidence: asset.data.rightsEvidence
    }))),
    STAGE_2: cases
  };
}

function column(number) {
  let result = '';
  for (let index = number + 1; index; index = Math.floor((index - 1) / 26)) {
    result = String.fromCharCode(65 + (index - 1) % 26) + result;
  }
  return result;
}

const cellValue = value => typeof value === 'object' && value !== null ? JSON.stringify(value) : value ?? '';

export async function planSheets(get, env, snapshot, mapping) {
  const base = endpoint(env);
  const grids = await metadata(get, base);
  const rows = exportRows(snapshot);
  const names = Object.keys(mapping);
  if (!names.length || names.some(name => !tabs.includes(name) || !grids[name]))
    throw Error('Pilih tab sedia ada yang diiktiraf dalam salinan');
  const ranges = names.map(name => tabA1(name));
  const sets = await values(get, base, ranges);
  const writes = [];
  const summary = [];
  for (const [index, name] of names.entries()) {
    const { headers: expected, columns, existingKeys = {} } = mapping[name];
    const [headers = [], ...body] = sets[index];
    if (JSON.stringify(headers) !== JSON.stringify(expected) || new Set(headers).size !== headers.length)
      throw Error('Header berbeza atau pendua pada ' + name);
    const fields = Object.entries(columns ?? {});
    if (!columns?.id || fields.some(([, target]) => !target || !headers.includes(target)) ||
        new Set(fields.map(([, target]) => target)).size !== fields.length)
      throw Error('Pemetaan kolum tidak lengkap pada ' + name);
    const keyIndex = headers.indexOf(columns.id);
    const occupied = new Map();
    for (const [row, values] of body.entries()) {
      const key = String(values[keyIndex] ?? '');
      if (!key) continue;
      if (key.startsWith('=') || occupied.has(key)) throw Error('Kunci formula atau pendua pada ' + name);
      occupied.set(key, row);
    }
    let insert = body.length;
    const used = new Set();
    const before = writes.length;
    for (const record of rows[name]) {
      const invalid = fields.find(([field]) => !Object.hasOwn(record, field));
      if (invalid) throw Error('Medan pemetaan tidak dikenali pada ' + name + ' / ' + invalid[0]);
      const translated = Object.hasOwn(existingKeys, record.id);
      const key = String(translated ? existingKeys[record.id] : record.id);
      if (!key || used.has(key) || (translated && !occupied.has(key))) throw Error('Kunci padanan tidak sah pada ' + name);
      used.add(key);
      const row = occupied.get(key) ?? insert++;
      if (row + 2 > grids[name].rowCount) throw Error('Tambah ruang baris dalam tab salinan ' + name);
      for (const [field, target] of fields) {
        const col = headers.indexOf(target);
        const old = body[row]?.[col] ?? '';
        const val = field === 'id' ? (body[row]?.[col] ?? key) : cellValue(record[field]);
        if (val === old) continue;
        if (typeof old === 'string' && old.startsWith('=')) throw Error('Pemetaan menulis pada formula dalam ' + name);
        writes.push({ range: tabA1(name) + '!' + column(col) + (row + 2), values: [[val]] });
      }
    }
    summary.push({ tab: name, rows: used.size, cells: writes.length - before });
  }
  if (writes.length > 3000) throw Error('Pelan melebihi 3000 sel. Proses tab secara berperingkat');
  return { base, writes, summary };
}

export async function applySheets(get, plan) {
  if (!plan.writes.length) return { totalUpdatedCells: 0 };
  return get(plan.base + '/values:batchUpdate', {
    method: 'POST', data: { valueInputOption: 'RAW', data: plan.writes }
  });
}
