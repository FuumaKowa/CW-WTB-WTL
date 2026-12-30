import { matchedRecipientReply } from './prospects.js';

export const categoryViews = `
  CREATE VIEW IF NOT EXISTS owner_listing_activity AS
    SELECT c.id AS case_id, c.listing_key, coalesce(f.owner_name, r.name) AS name, c.phone,
      coalesce(c.contact_id, known.id) AS client_id, f.message_id AS feedback_message_id, f.feedback_at,
      coalesce(nullif(json_extract(m.data, '$.body'), ''),
        json_extract(m.data, '$.original.interactive.button_reply.title'),
        json_extract(m.data, '$.original.interactive.list_reply.title'), json_extract(m.data, '$.original.button.text')) AS feedback_body,
      r.consent_message_id, r.registered_at, r.withdrawn_at,
      CASE WHEN coalesce(f.owner_name, r.name) IS NOT NULL THEN 'Owner' ELSE 'Owner prospect' END AS category,
      CASE WHEN r.withdrawn_at IS NOT NULL THEN 'Consent withdrawn'
        WHEN r.case_id IS NULL AND f.owner_name IS NULL THEN 'Owner details pending'
        WHEN r.case_id IS NULL THEN 'Awaiting consent'
        WHEN coalesce(c.contact_id, known.id) IS NULL THEN 'Awaiting Client ID'
        ELSE 'Registered' END AS status
    FROM cases c
    LEFT JOIN owner_prospect_feedback f ON f.case_id = c.id
    LEFT JOIN owner_prospect_registrations r ON r.case_id = c.id
    LEFT JOIN contacts known ON known.phone = c.phone AND lower(trim(known.owner)) = lower(trim(coalesce(f.owner_name, r.name)))
    LEFT JOIN messages m ON m.id = f.message_id
    WHERE f.case_id IS NOT NULL OR r.case_id IS NOT NULL;

  CREATE VIEW IF NOT EXISTS owner_listing_registered AS
    SELECT c.id AS case_id, c.listing_key, r.name, r.phone, coalesce(c.contact_id, known.id) AS client_id,
      r.consent_message_id, r.registered_at, r.withdrawn_at
    FROM owner_prospect_registrations r JOIN cases c ON c.id = r.case_id
    LEFT JOIN contacts known ON known.phone = r.phone AND lower(trim(known.owner)) = lower(trim(r.name));

  CREATE VIEW IF NOT EXISTS owner AS
    WITH confirmed AS (
      SELECT c.phone, json_extract(c.review, '$.identity.name') AS name,
        c.opened_at, count(*) OVER (PARTITION BY c.phone) AS case_count,
        row_number() OVER (PARTITION BY c.phone ORDER BY c.opened_at DESC, c.id) AS position
      FROM cases c
      WHERE json_extract(c.review, '$.identity.role') = 'Owner'
        AND trim(json_extract(c.review, '$.identity.name')) <> ''
        AND trim(json_extract(c.review, '$.identity.evidence')) <> ''
    )
    SELECT registered.id AS client_id, confirmed.name, confirmed.phone, confirmed.case_count,
      confirmed.opened_at AS latest_case_at
    FROM confirmed LEFT JOIN contacts registered ON registered.phone = confirmed.phone
    WHERE position = 1;

  CREATE VIEW IF NOT EXISTS leads AS
    SELECT c.id AS case_id, c.phone, c.reference, c.contact_id AS client_id, c.listing_key, c.opened_at,
      json_extract(c.review, '$.identity.name') AS client_name, json_extract(c.review, '$.transaction') AS transaction_type,
      json_extract(c.review, '$.status') AS status, (${matchedRecipientReply}) AS first_reply_at
    FROM cases c JOIN messages o ON o.id = c.opening;

  CREATE VIEW IF NOT EXISTS listing AS
    WITH known AS (
      SELECT c.listing_key, c.url,
        json_extract(c.review, '$.transaction') AS transaction_type,
        json_extract(c.review, '$.property.name') AS property_name,
        json_extract(c.review, '$.property.type') AS property_type,
        json_extract(c.review, '$.property.location') AS area,
        json_extract(c.review, '$.property.priceMyr') AS price,
        count(*) OVER (PARTITION BY c.listing_key) AS lead_count,
        max(c.opened_at) OVER (PARTITION BY c.listing_key) AS latest_lead_at,
        row_number() OVER (PARTITION BY c.listing_key ORDER BY
          coalesce(json_extract(c.review, '$.details.value') = 1 AND
            trim(json_extract(c.review, '$.details.evidence')) <> '', 0) DESC,
          json_extract(c.review, '$.property.name') IS NOT NULL DESC, c.opened_at DESC, c.id) AS position
      FROM cases c WHERE c.listing_key GLOB 'mudah:*'
    )
    SELECT listing_key, url, transaction_type, property_name, property_type, area, price, lead_count, latest_lead_at
    FROM known WHERE position = 1;

  CREATE VIEW IF NOT EXISTS listing_owner AS
    WITH confirmed AS (
      SELECT c.listing_key, c.phone, trim(json_extract(c.review, '$.identity.name')) AS name
      FROM cases c
      WHERE json_extract(c.review, '$.identity.role') = 'Owner'
        AND trim(json_extract(c.review, '$.identity.name')) <> ''
        AND trim(json_extract(c.review, '$.identity.evidence')) <> ''
        AND (json_extract(c.review, '$.identity.evidence') NOT GLOB 'WhatsApp:*' OR EXISTS (
          SELECT 1 FROM messages m
          WHERE m.id = trim(substr(json_extract(c.review, '$.identity.evidence'), 10))
            AND m.case_id = c.id AND m.phone = c.phone AND json_extract(m.data, '$.source') = 'messages'
        ))
    )
    SELECT listing_key, min(name) AS owner_name, min(phone) AS owner_phone FROM confirmed
    GROUP BY listing_key HAVING count(DISTINCT phone) = 1 AND count(DISTINCT lower(name)) = 1;
`;

const pageSize = 20;
const ownerRawLink = `CASE WHEN o.status = 'Registered' THEN (
  SELECT json_extract(a.value, '$.link')
  FROM contacts client JOIN cases c ON c.phone = client.phone
  JOIN prospect_contact_sync saved ON saved.case_id = c.id AND saved.state IN ('created', 'existing')
  JOIN settings a ON a.key = 'owner-drive:' || saved.subject || ':' || c.id
  WHERE client.id = o.client_id AND client.phone = o.phone
    AND json_extract(a.value, '$.link') LIKE 'https://drive.google.com/drive/folders/%'
  ORDER BY saved.checked_at DESC, a.key LIMIT 1
) END`;
const tables = new Map([
  ['owner', {
    title: 'Owner', category: true,
    from: 'owner_listing_activity o JOIN cases c ON c.id = o.case_id' +
      ' LEFT JOIN owner_raw_checks verified ON verified.client_id = o.client_id' +
      ' AND verified.raw_link = (' + ownerRawLink + ')' +
      ' LEFT JOIN settings content ON content.key = ? || o.case_id',
    columns: [
      ['Client ID', 'o.client_id'],
      ['Stage', `CASE WHEN o.client_id IS NULL THEN NULL
        WHEN json_extract(content.value, '$.folder') IS NOT NULL THEN 'Stage 2'
        ELSE 'Stage 1' END`],
      ['Owner name', 'o.name'], ['Phone', 'o.phone', 'chat-link'],
      ['Google Drive', ownerRawLink, 'drive-link'],
      ['Raw Details', 'verified.details', 'verified-file'], ['Raw Photos', 'verified.photos', 'verified-file'],
      ['Listing ID', "CASE WHEN o.listing_key GLOB 'mudah:*' THEN substr(o.listing_key, length('mudah:') + 1) END"],
      ['WTS/WTL', `coalesce(nullif(json_extract(mudah_url_fields(c.url), '$.transaction'), 'ambiguous'),
        CASE WHEN json_extract(c.review, '$.transaction') IN ('WTS', 'WTL') THEN json_extract(c.review, '$.transaction') END)`],
      ['Registered (MYT)', 'o.registered_at', 'time'],
      ['Status', "CASE o.status WHEN 'Awaiting consent' THEN 'Awaiting positive reply' WHEN 'Consent withdrawn' THEN 'Approval withdrawn' ELSE o.status END"],
      ['Category', 'o.category']
    ],
    order: 'coalesce(o.feedback_at, o.registered_at) DESC, o.case_id'
  }],
  ['leads', {
    title: 'Leads', category: true, from: 'leads l',
    columns: [
      ['Case ID', 'l.case_id'], ['Client ID', 'l.client_id'], ['Client name', 'l.client_name'], ['Phone', 'l.phone'],
      ['Reference', 'l.reference'], ['Listing ID', "CASE WHEN l.listing_key GLOB 'mudah:*' THEN substr(l.listing_key, length('mudah:') + 1) END"],
      ['Transaction', 'l.transaction_type'], ['Status', 'l.status'],
      ['Feedback', "CASE WHEN l.first_reply_at IS NULL THEN 'Waiting for reply' ELSE 'Feedback received' END"],
      ['Opened (MYT)', 'l.opened_at', 'time']
    ],
    order: 'l.opened_at DESC, l.case_id'
  }],
  ['listing', {
    title: 'Listing', category: true,
    from: '(SELECT listing.*, mudah_url_fields(url) AS link_fields FROM listing) l LEFT JOIN listing_owner o ON o.listing_key = l.listing_key',
    columns: [
      ['Listing ID', "substr(l.listing_key, length('mudah:') + 1)"],
      ['Property name', "coalesce(nullif(trim(l.property_name), ''), json_extract(l.link_fields, '$.title'))"],
      ['Property type', "coalesce(nullif(trim(l.property_type), ''), json_extract(l.link_fields, '$.propertyType'))"],
      ['Area', "coalesce(nullif(trim(l.area), ''), json_extract(l.link_fields, '$.area'))"],
      ['Transaction', "coalesce(nullif(trim(l.transaction_type), ''), nullif(json_extract(l.link_fields, '$.transaction'), 'ambiguous'))"],
      ['Price (RM)', 'l.price'], ['Leads', 'l.lead_count'], ['Mudah URL', 'l.url', 'listing-link'],
      ['Owner name', 'o.owner_name'], ['Owner phone', 'o.owner_phone']
    ],
    order: 'l.latest_lead_at DESC, l.listing_key'
  }],
  ['contacts', {
    title: 'Clients',
    from: 'contacts c',
    columns: [
      ['Client ID', 'c.id'], ['Client name', 'c.owner'], ['Phone', 'c.phone'], ['Contact name', 'c.name']
    ],
    order: 'c.id'
  }],
  ['cases', {
    title: 'Property cases',
    from: 'cases c',
    columns: [
      ['Case ID', 'c.id'], ['Opened (MYT)', 'c.opened_at', 'time'], ['Reference', 'c.reference'],
      ['Client ID', 'c.contact_id'], ['Client name', "json_extract(c.review, '$.identity.name')"], ['Phone', 'c.phone'],
      ['Transaction', "json_extract(c.review, '$.transaction')"], ['Property name', "json_extract(c.review, '$.property.name')"],
      ['Property type', "json_extract(c.review, '$.property.type')"], ['Area', "json_extract(c.review, '$.property.location')"],
      ['Price (RM)', "json_extract(c.review, '$.property.priceMyr')"], ['Status', "json_extract(c.review, '$.status')"], ['Mudah URL', 'c.url']
    ],
    order: 'c.opened_at DESC, c.id'
  }],
  ['messages', {
    title: 'WhatsApp messages',
    from: 'messages m',
    columns: [
      ['Message ID', 'm.id'], ['Time (MYT)', 'coalesce(m.at, m.received)', 'time'], ['Phone', 'm.phone'],
      ['Direction', `CASE WHEN json_extract(m.data, '$.source') = 'messages' OR
        (json_extract(m.data, '$.source') = 'whatsapp_web_history' AND json_extract(m.data, '$.direction') = 'in')
        THEN 'Incoming' ELSE 'Outgoing' END`],
      ['Type', "json_extract(m.data, '$.type')"], ['Message', 'whatsapp_message_body(m.data)', 'text'], ['Case ID', 'm.case_id']
    ],
    order: 'coalesce(m.at, m.received) DESC, m.rowid DESC'
  }],
  ['prospect_contact_sync', {
    title: 'Google Contacts auto-save',
    from: 'prospect_contact_sync s JOIN cases c ON c.id = s.case_id',
    columns: [
      ['Case ID', 's.case_id'], ['Client ID', 'c.contact_id'], ['Phone', 'c.phone'], ['State', 's.state'],
      ['Last checked (MYT)', 's.checked_at', 'time']
    ],
    order: 's.checked_at DESC, s.case_id',
    scoped: true
  }]
]);

export function readDataTable(store, params, subject, ownerContentKeyPrefix = null) {
  const id = params.get('table') || 'leads';
  const table = tables.get(id);
  if (!table) return null;
  const q = (params.get('q') ?? '').trim().slice(0, 120);
  const condition = table.scoped ? 's.subject = ? AND ' : '';
  const fields = table.columns.map(([, expression]) => expression);
  const searchable = table.columns.filter(([, , format]) => !['drive-link', 'verified-file'].includes(format))
    .map(([, expression]) => 'coalesce(CAST((' + expression + ") AS TEXT), '')").join(" || ' ' || ");
  const from = ' FROM ' + table.from + ' WHERE ' + condition + 'instr(lower(' + searchable + '), lower(?)) > 0';
  const args = id === 'owner' ? [ownerContentKeyPrefix, q] : table.scoped ? [subject, q] : [q];
  const total = store.get('SELECT count(*) AS total' + from, ...args).total;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const requested = Number(params.get('page'));
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, pages) : 1;
  const requestedSort = Number(params.get('sort'));
  const sort = Number.isInteger(requestedSort) && requestedSort >= 1 && requestedSort <= fields.length ? requestedSort : null;
  const direction = sort === null ? null : params.get('dir') === 'desc' ? 'desc' : 'asc';
  const column = sort === null ? null : 'v' + (sort - 1);
  const order = column ? '(' + column + ' IS NULL), ' + column + ' COLLATE NOCASE ' + direction + ', ' + table.order : table.order;
  const values = fields.map((expression, index) => expression + ' AS v' + index).join(', ');
  const rows = store.all('SELECT ' + values + from + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?',
    ...args, pageSize, (page - 1) * pageSize).map(row => fields.map((_, index) => row['v' + index]));
  return { table: id, q, total, page, pages, rows, sort, direction,
    tables: Array.from(tables, ([id, item]) => ({ id, title: item.title, category: Boolean(item.category) })),
    columns: table.columns.map(([label, , format]) => ({ label, format })) };
}
