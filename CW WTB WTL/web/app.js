const icons = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inbox: '<path d="M4 4h16l2 10v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4z"/><path d="M2 14h6l2 2h4l2-2h6"/>',
  home: '<path d="m3 10 9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>',
  owner: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  leads: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h4"/>',
  settings: '<path d="M4 7h16M4 12h16M4 17h16"/><path d="M8 5v4m8 1v4m-6 1v4"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  tick: '<path d="m5 12 4 4 10-9"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  refresh: '<path d="M20 8a8 8 0 0 0-14-1L4 9m0-5v5h5m-5 7a8 8 0 0 0 14 1l2-2m0 5v-5h-5"/>',
  search: '<circle cx="10" cy="10" r="5.5"/><path d="m14 14 5 5"/>',
  sidebar: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  edit: '<path d="M4 20h4l11-11-4-4L4 16zm9-13 4 4"/>',
  send: '<path d="m3 4 18 8-18 8 4-8zM7 12h14"/>',
  reply: '<path d="m9 4-6 6 6 6m-6-6h10a6 6 0 0 1 6 6v3"/>'
};
const icon = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = new Intl.DateTimeFormat('en-MY', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' });
const dateFmt = new Intl.DateTimeFormat('en-MY', { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' });
const replyDeadlineFmt = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short',
  hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' });
const time = value => value && Number.isFinite(Date.parse(value)) ? fmt.format(new Date(value)) : '—';
const formText = value => String(value ?? '').trim();
const strip = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const typeName = { text: 'Text', image: 'Photo', unsupported: 'WhatsApp message', video: 'Video', document: 'Document',
  audio: 'Audio', sticker: 'Sticker', reaction: 'Reaction', interactive: 'Interactive reply', button: 'Button reply' };
const statusName = { 'Owner Review': 'Owner review', 'Ready for Stage 3': 'Ready for Stage 3', Active: 'Active', Hold: 'On hold', 'Do Not Contact': 'Do Not Contact' };
const checks = {
  identity: 'Owner or representative identity', availability: 'Property availability', marketing: 'Marketing consent',
  photos: 'Photo consent', publicAdvertising: 'Public advertising consent', details: 'Property details',
  materials: 'Material review', agency: 'Agency terms'
};
const reviewPermissions = { ...checks, ownerConsent: 'Owner approval for Owner Listing and Google Contacts' };
const pageLabels = { ringkasan: 'Dashboard', mesej: 'Conversation', kes: 'Property cases',
  'data-tables': 'Data tables', tetapan: 'Settings' };
const main = document.querySelector('#main');
const sidebar = document.querySelector('.sidebar');
const sidebarToggle = document.querySelector('#sidebar-toggle');
sidebarToggle.innerHTML = icon('sidebar');
sidebarToggle.addEventListener('click', () => {
  sidebar.hidden = !sidebar.hidden;
  const label = sidebar.hidden ? 'Show sidebar' : 'Hide sidebar';
  sidebarToggle.setAttribute('aria-expanded', String(!sidebar.hidden));
  sidebarToggle.setAttribute('aria-label', label);
  sidebarToggle.title = label;
});
const sidebarLinks = [...sidebar.querySelectorAll('[data-route]')];
for (const marker of sidebar.querySelectorAll('[data-nav-icon]')) {
  marker.innerHTML = icon(marker.dataset.navIcon);
}
const dialog = document.querySelector('#message-dialog');
const notice = document.querySelector('#notice');
let operator = '';
let mode = 'local';
let staffMode = false;
let currentCase;
let currentMessage;
let currentChat;
let mobileChatListOpen = false;
let reopened;
let requestCount = 0;
let messageRequest = 0;
let toastTimer;
const draftsByPhone = new Map();
const isIncoming = message => message.source === 'messages' || message.historyDirection === 'in';
const chatIdentity = peer => peer.startsWith('@') ? peer : '+' + peer;

function toast(message, failed = false) {
  notice.textContent = message;
  notice.classList.toggle('error', failed);
  notice.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { notice.hidden = true; }, 5500);
}
function route() {
  const [candidate, raw = ''] = location.hash.slice(1).split('?');
  return { name: Object.hasOwn(pageLabels, candidate) ? candidate : 'ringkasan', params: new URLSearchParams(raw) };
}
function href(name, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== ''));
  return '#' + name + (query.size ? '?' + query : '');
}
const caseHref = id => href('kes', { id });
function externalLink(value, hosts) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port && hosts.includes(u.hostname)) return u.href;
  } catch { /* The original is still available as text. */ }
  return null;
}
async function api(path, input) {
  const response = await fetch('/api/' + path, input ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  } : {});
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.error || 'Request failed'), { status: response.status, issues: data.issues });
  return data;
}
const pill = (label, cls = '') => '<span class="pill ' + cls + '">' + esc(label) + '</span>';
function casePill(status) {
  const kind = ['Ready for Stage 3', 'Stage 3 · Approved', 'Stage 4 · Published'].includes(status) ? 'good' :
    status === 'Do Not Contact' ? 'danger' : 'wait';
  return pill(statusName[status] || status, kind);
}
const messagePill = m => m.caseId ? pill('Matched', 'good') : pill('Needs review', 'wait');
const actionLink = (label, url) => '<a class="text-link" href="' + esc(url) + '">' + esc(label) + icon('arrow') + '</a>';
const empty = (message, symbol = 'inbox') => '<div class="empty">' + icon(symbol) + '<p>' + esc(message) + '</p></div>';
function head(kicker, title, subtitle, action = '') {
  return '<div class="page-head"><div><span class="brow">' + esc(kicker) + '</span><h1>' + esc(title) +
    '</h1><p>' + esc(subtitle) + '</p></div>' + action + '</div>';
}
function card(title, contents, action = '') {
  return '<section class="card"><div class="card-head"><h2>' + esc(title) + '</h2>' + action +
    '</div><div class="card-body">' + contents + '</div></section>';
}
function messageTable(messages, emptyText = 'No messages to display.') {
  if (!messages.length) return empty(emptyText);
  const rows = messages.map(m => '<tr><td class="table-main"><button type="button" class="row-link clamp" data-message="' + esc(m.id) + '">' +
    esc(strip(m.body) || typeName[m.type] || m.type) + '</button><span class="subline">' + esc(isIncoming(m) ? 'Incoming' : 'Outgoing') +
    ' · ' + esc(typeName[m.type] || m.type) + '</span></td><td class="nowrap">' + esc(m.phone ? '+' + m.phone : '—') +
    '</td><td class="nowrap muted">' + esc(time(m.time)) + '</td><td>' + messagePill(m) + '</td></tr>');
  return '<div class="table-wrap"><table><thead><tr><th>Message</th><th>Phone</th><th>Time (MYT)</th><th>Match</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';
}
function casesTable(cases) {
  if (!cases.length) return empty('No cases in this view.', 'home');
  return '<div class="table-wrap"><table><thead><tr><th>Property</th><th>Transaction</th><th>Phone</th><th>Status</th><th>Reference</th></tr></thead><tbody>' +
    cases.map(item => '<tr><td class="table-main"><a class="row-link" href="' + esc(caseHref(item.id)) + '">' + esc(item.title) +
      '</a><span class="subline">' + esc(item.location || item.owner || 'Details pending review') + '</span></td><td>' +
      (item.transaction ? pill(item.transaction) : '—') + '</td><td class="nowrap">' + esc('+' + item.phone) +
      '</td><td>' + casePill(item.status) + '</td><td class="nowrap muted">' + esc(item.reference || '—') + '</td></tr>').join('') + '</tbody></table></div>';
}
function overview(data) {
  const labels = [
    ['WhatsApp messages', 'messages', 'inbox', '', href('mesej')],
    ['Needs matching', 'pending', 'clock', 'amber', href('mesej', { scope: 'pending' })],
    ['Property cases', 'cases', 'home', 'blue', href('kes')],
    ['Saved materials', 'images', 'image', '', null]
  ];
  const stats = labels.map(([name, key, sym, color, target]) => {
    const tag = target ? 'a' : 'div';
    return '<' + tag + ' class="stat ' + color + '"' + (target ? ' href="' + esc(target) + '"' : '') + '><span class="stat-icon">' +
      icon(sym) + '</span><div><span class="stat-value">' + esc(data.stats[key]) + '</span><span class="stat-label">' + esc(name) + '</span></div></' + tag + '>';
  }).join('');
  const latest = data.latestCases.map(item => '<a class="case-tile" href="' + esc(caseHref(item.id)) + '"><div><strong>' +
    esc(item.title) + '</strong><span class="subline">' + esc(item.transaction || 'Transaction pending review') +
    ' · ' + esc(statusName[item.status] || item.status) + '</span></div>' + icon('arrow') + '</a>').join('');
  return head('WhatsApp NHC 5057', pageLabels.ringkasan, 'Manage WhatsApp messages, WTS and WTL leads, and owner reviews.',
    '<a class="button" href="#mesej">' + icon('inbox') + ' Open Conversation</a>') +
    '<div class="stats">' + stats + '</div><div class="columns overview-columns"><section class="card">' +
    '<div class="card-head"><div><h2>WhatsApp activity</h2><p class="section-note">Latest WhatsApp messages for 5057</p></div>' +
    actionLink('All messages', '#mesej') + '</div>' + messageTable(data.recent) + '</section><div class="stack">' +
    card('Recent cases', latest || empty('No cases to review.', 'home')) +
    card('Workflow', '<ul class="process-list"><li>' + icon('inbox') + '<span>Match review</span><span>' + esc(data.stats.pending) +
      ' messages</span></li><li>' + icon('edit') + '<span>Owner review</span><span>WTS / WTL</span></li><li>' +
      icon('check') + '<span>WhatsApp draft</span><span>Manual</span></li></ul>') + '</div></div>';
}

function listPage(name, params, data) {
  const caseList = name === 'kes';
  const choices = caseList ? [['', 'All cases'], ['WTS', 'WTS'], ['WTL', 'WTL']]
    : [['', 'All messages'], ['pending', 'Needs matching'], ['linked', 'Matched']];
  const scope = params.get('scope') || '';
  const q = params.get('q') || '';
  const tabs = choices.map(([id, label]) => '<a class="tab' + (scope === id ? ' selected" aria-current="true' : '') +
    '" href="' + esc(href(name, { scope: id, q, view: caseList ? undefined : 'senarai' })) + '">' + esc(label) + '</a>').join('');
  const pagingLink = (page, label) => '<a class="button secondary" href="' + esc(href(name, { scope, q, page,
    view: caseList ? undefined : 'senarai' })) + '">' + label + '</a>';
  return head(caseList ? 'Portfolio' : 'WhatsApp NHC 5057', caseList ? 'Property cases' : 'Conversation',
    caseList ? 'Open a case to review evidence, materials, and WTS or WTL status.' : 'Open a message to view details and confirm the property match.',
    caseList ? '' : '<a class="button secondary" href="#mesej">Back to chat</a>') +
    '<section class="card"><div class="toolbar"><div class="tabs" aria-label="Filters">' + tabs + '</div>' +
    '<form class="search" data-form="search" role="search"><input aria-label="Search" name="q" maxlength="120" value="' + esc(q) +
    '" placeholder="' + (caseList ? 'Search by case or phone number' : 'Search by message or phone number') +
    '"><button type="submit" class="button secondary icon" aria-label="Search">' + icon('search') + '</button></form></div>' +
    (caseList ? casesTable(data.rows) : messageTable(data.rows, 'No messages match these filters.')) +
    '<div class="pagination"><span class="muted small">' + esc(data.total) + ' records · page ' + esc(data.page) + ' / ' + esc(data.pages) +
    '</span><div class="actions">' + (data.page > 1 ? pagingLink(data.page - 1, 'Previous') : '') +
    (data.page < data.pages ? pagingLink(data.page + 1, 'Next') : '') + '</div></div></section>';
}

function dataTablesPage(data) {
  const tab = table =>
    '<a class="tab' + (data.table === table.id ? ' selected" aria-current="page' : '') + '" href="' +
    esc(href('data-tables', { table: table.id })) + '">' + esc(table.title) + '</a>';
  const categories = data.tables.filter(table => table.category);
  const sourceTables = data.tables.filter(table => !table.category);
  const sourcesOpen = sourceTables.some(table => table.id === data.table) ? ' open' : '';
  const order = data.sort ? { sort: data.sort, dir: data.direction } : {};
  const pageLink = (page, label) => '<a class="button secondary" href="' +
    esc(href('data-tables', { table: data.table, q: data.q, page, ...order })) + '">' + label + '</a>';
  const rows = data.rows.map(values => '<tr>' + values.map((value, index) => {
    const format = data.columns[index].format;
    const listingUrl = format === 'listing-link' ? externalLink(value, ['www.mudah.my', 'mudah.my']) : null;
    const driveUrl = format === 'drive-link' && /^https:\/\/drive\.google\.com\/drive\/folders\/[a-zA-Z0-9_-]+\/?$/.test(value ?? '') ?
      value : null;
    const chatUrl = format === 'chat-link' && /^[1-9]\d{7,14}$/.test(value ?? '') ? href('mesej', { phone: value }) : null;
    const display = format === 'time' ? time(value) : value === '' || value == null ? '—' : value;
    return '<td' + (format === 'text' ? ' class="data-message"' : ' class="nowrap"') + '>' +
      (listingUrl ? '<a class="text-link" href="' + esc(listingUrl) + '" target="_blank" rel="noopener noreferrer">Open Mudah listing</a>' :
        format === 'drive-link' ? (driveUrl ? '<a class="text-link" href="' + esc(driveUrl) +
          '" target="_blank" rel="noopener noreferrer">Open raw folder</a>' : '—') :
        format === 'verified-file' ? (value === 1 ? '<span class="file-verified" role="img" aria-label="Verified in Google Drive">✓</span>' :
          '<span role="img" aria-label="' + (value === 0 ? 'File missing in Google Drive' : 'Not verified') + '">—</span>') :
        chatUrl ? '<a class="text-link" href="' + esc(chatUrl) + '">' + esc('+' + value) + '</a>' : esc(display)) + '</td>';
  }).join('') + '</tr>').join('');
  const table = '<div class="table-wrap" tabindex="0" role="region" aria-label="' +
    esc(data.tables.find(item => item.id === data.table).title) + ' rows"><table class="data-table"><thead><tr>' +
    data.columns.map((column, index) => {
      const sort = index + 1;
      const active = data.sort === sort;
      const ascending = active && data.direction === 'asc';
      const next = ascending ? 'desc' : 'asc';
      const url = href('data-tables', { table: data.table, q: data.q, sort, dir: next });
      return '<th scope="col"' + (active ? ' aria-sort="' + (ascending ? 'ascending' : 'descending') + '"' : '') +
        '><a class="table-sort" href="' + esc(url) + '" aria-label="' +
        esc('Sort ' + column.label + (next === 'asc' ? ' ascending' : ' descending')) + '">' + esc(column.label) +
        icon('chevronDown') + '</a></th>';
    }).join('') +
    '</tr></thead><tbody>' + (rows || '<tr><td colspan="' + data.columns.length + '">' +
      empty(data.q ? 'No records match your search.' : 'This table has no records yet.') + '</td></tr>') + '</tbody></table></div>';
  return head('SQLite', 'Data tables', data.table === 'listing' ?
    'Listing fields use case records and details available in the URL. Owner contacts come from verified cases.' :
    'Browse records from the 5057 database in read-only mode.',
    data.table === 'listing' ? actionLink('Manage property cases', '#kes') : '') +
    '<section class="card"><div class="toolbar"><nav class="tabs" aria-label="Data categories">' + categories.map(tab).join('') + '</nav>' +
    '<form class="search" data-form="data-table-search" role="search"><input name="q" aria-label="Search this table" maxlength="120" value="' +
    esc(data.q) + '" placeholder="Search this table"><button type="submit" class="button secondary icon" aria-label="Search">' +
    icon('search') + '</button></form></div><details class="data-source-tables"' + sourcesOpen +
    '><summary>Source tables</summary><nav class="tabs" aria-label="Source tables">' + sourceTables.map(tab).join('') +
    '</nav></details>' + table +
    '<div class="pagination"><span class="muted small">' + esc(data.total) + ' records · page ' + esc(data.page) + ' / ' + esc(data.pages) +
    '</span><div class="actions">' + (data.page > 1 ? pageLink(data.page - 1, 'Previous') : '') +
    (data.page < data.pages ? pageLink(data.page + 1, 'Next') : '') + '</div></div></section>';
}

function field(label, name, value = '', options = {}) {
  const { type = 'text', required = false, full = false, readonly = false, placeholder = '', list, suggestions, formId, labelIcon,
    min = '0.01', step = '0.01',
    maxLength = name === 'operator' ? 100 : 3000 } = options;
  const attr = ' name="' + esc(name) + '"' + (formId ? ' form="' + esc(formId) + '"' : '') +
    (labelIcon ? ' aria-label="' + esc(label) + '"' : '') +
    (required ? ' required' : '') + (readonly ? ' readonly' : '');
  let control;
  if (list) control = '<select' + attr + '>' + list.map(([id, caption]) => '<option value="' + esc(id) + '"' +
    (String(value) === String(id) ? ' selected' : '') + '>' + esc(caption) + '</option>').join('') + '</select>';
  else if (type === 'textarea') control = '<textarea' + attr + ' maxlength="' + maxLength + '" placeholder="' + esc(placeholder) + '">' + esc(value) + '</textarea>';
  else control = '<input' + attr + ' type="' + type + '" value="' + esc(value) + '" placeholder="' + esc(placeholder) + '"' +
    (type === 'number' ? ' min="' + esc(min) + '" step="' + esc(step) + '"' : ' maxlength="' + maxLength + '"') +
    (suggestions ? ' list="' + esc(suggestions.id) + '"' : '') +
    (type === 'password' ? ' autocomplete="new-password"' : '') + '>';
  if (suggestions) control += '<datalist id="' + esc(suggestions.id) + '">' + suggestions.values.map(option =>
    '<option value="' + esc(option) + '"></option>').join('') + '</datalist>';
  const caption = labelIcon ? '<span class="field-icon" title="' + esc(label) + '">' + icon(labelIcon) + '</span>' :
    '<span>' + esc(label) + '</span>';
  return '<label class="field' + (full ? ' full' : '') + '">' + caption + control + '</label>';
}
const operatorField = () => field('Operator', 'operator', operator, { required: true, placeholder: 'Reviewing staff member' });
const saveButton = label => '<button class="button" type="submit">' + esc(label) + '</button><p class="error small" data-error hidden></p>';
const details = (name, id, content) => '<details class="card" data-section="' + id + '"' + (reopened === id ? ' open' : '') +
  '><summary>' + esc(name) + '</summary><div class="card-body">' + content + '</div></details>';
const form = (name, inner, button) => '<form class="form" data-form="' + name + '">' + inner + saveButton(button) + '</form>';
const fields = (...rows) => '<div class="fields">' + rows.join('') + '</div>';
const evidencedValue = record => record?.value === true ? 'yes' : record?.value === false ? 'no' : '';
function draftFor(phone) {
  if (!draftsByPhone.has(phone)) draftsByPhone.set(phone, { text: '', replyTo: '', caseId: '', requestId: '', photos: [], sending: false });
  return draftsByPhone.get(phone);
}

function chatLink(params, extra) {
  return href('mesej', { q: params.get('q') || '', chatPage: params.get('chatPage') || '',
    feedback: params.get('feedback') || '', ...extra });
}

function conversationList(list, chat, params) {
  const feedback = params.get('feedback') === 'received';
  const filterLinks = [['', 'All chats'], ['received', 'Feedback received']].map(([value, label]) =>
    '<a class="tab' + (feedback === Boolean(value) ? ' selected" aria-current="true' : '') +
    '" href="' + esc(chatLink(params, { feedback: value, chatPage: '' })) + '">' + label + '</a>').join('');
  const rows = list.rows.map(row => '<a href="' + esc(chatLink(params, { phone: row.phone })) +
    '" class="conversation-link"' + (chat?.phone === row.phone ? ' aria-current="true"' : '') +
    '><span class="chat-avatar" aria-hidden="true">' + esc(row.owner?.trim().slice(0, 1).toUpperCase() || row.phone.slice(-2)) +
    '</span><span class="chat-list-copy"><strong class="clamp">' + esc(row.savedContactLabel || row.owner || chatIdentity(row.phone)) +
    '</strong><span class="clamp muted small">' + esc((isIncoming(row) ? '' : 'NHC: ') + (strip(row.body) || typeName[row.type] || row.type)) +
    '</span></span></a>').join('');
  return '<aside class="card conversation-list" id="conversation-list"><div class="card-head"><h2>Conversations</h2></div>' +
    '<div class="tabs" aria-label="Filter conversations">' + filterLinks + '</div>' +
    '<form class="chat-search search" data-form="chat-search" role="search"><input name="q" maxlength="120" aria-label="Search conversations" value="' +
    esc(params.get('q') || '') + '" placeholder="Search by name or number"><button type="submit" class="button secondary icon" aria-label="Search">' +
    icon('search') + '</button></form><div class="conversation-links">' + (rows || empty('No conversations found.')) + '</div>' +
    (list.pages > 1 ? '<div class="chat-list-pages">' + (list.page > 1 ? actionLink('Previous', chatLink(params, { chatPage: list.page - 1, phone: chat?.phone })) : '') +
      (list.page < list.pages ? actionLink('Next', chatLink(params, { chatPage: list.page + 1, phone: chat?.phone })) : '') + '</div>' : '') + '</aside>';
}

function photoTile(message, label = 'Enlarge WhatsApp photo') {
  return '<button type="button" class="chat-media" data-chat-image data-message="' + esc(message.id) +
    '" aria-label="' + esc(label) + '"></button>';
}

function photoExport(message) {
  return staffMode && mode === 'production' && !message.phone.startsWith('@') ?
    '<button type="button" class="bubble-button photo-export" data-export-stage2-photo="' + esc(message.id) +
    '">Export to Stage 2</button>' : '';
}

function photoDownload(phone, ids) {
  const params = new URLSearchParams({ phone });
  for (const id of ids) params.append('id', id);
  return '<a class="bubble-button photo-download" download href="/api/chat-photos.zip?' + esc(params.toString()) + '">' +
    'Download all (' + ids.length + ')</a>';
}

function timelineMessages(chat, map) {
  const groups = [];
  for (const message of chat.rows) {
    const group = groups.at(-1);
    const first = group?.[0];
    if (message.hasImage && !message.replyTo && first?.hasImage && !first.replyTo && first.source === message.source &&
        isIncoming(first) === isIncoming(message) &&
        first.caseId === message.caseId && Date.parse(message.time) - Date.parse(first.time) <= 120000) {
      group.push(message);
    } else {
      groups.push([message]);
    }
  }
  return groups.map(group => group.length > 1 ? photoCollage(group, chat.phone) : bubble(group[0], map)).join('');
}

function photoCollage(group, phone) {
  const incoming = isIncoming(group[0]);
  const figures = group.map((message, index) => '<figure>' + photoTile(message, 'Enlarge photo ' + (index + 1) + ' of ' + group.length) +
    (message.body ? '<figcaption>' + esc(message.body) + '</figcaption>' : '') + photoExport(message) + '</figure>').join('');
  return '<article class="chat-bubble chat-album ' + (incoming ? 'inbound' : 'outbound') + '" aria-label="' +
    (incoming ? 'Incoming photos' : 'Outgoing photos') + '"><div class="photo-grid">' + figures + '</div><footer><span>' +
    esc(time(group.at(-1).time)) + (group[0].historyDirection ? ' · Restored history' : '') + '</span>' +
    photoDownload(phone, group.map(message => message.id)) + '</footer></article>';
}

const photoCountLimit = 10;
const photoSizeLimit = 5 * 1024 * 1024;

function attachments(draft, disabled) {
  return draft.photos.length ? '<div class="reply-attachments" aria-label="Attached photos">' + draft.photos.map((photo, index) =>
    '<div class="reply-attachment"><img alt="" src="' + esc(photo.url) + '"><span title="' + esc(photo.file.name) + '">' +
    esc(photo.file.name) + '</span><button type="button" class="button secondary icon" data-remove-photo="' + index +
    '" aria-label="Remove ' + esc(photo.file.name) + '"' + disabled + '>' + icon('close') + '</button></div>').join('') + '</div>' : '';
}

function bubble(message, map) {
  const incoming = isIncoming(message);
  const quoted = map.get(message.replyTo);
  const copy = message.body || (message.hasImage ? '' : typeName[message.type] || message.type);
  const state = message.state === 'rejected' ? 'Rejected by Meta' : message.state === 'unknown' ? 'Unconfirmed' :
    message.state === 'sending' ? 'Sending' : message.historyDirection ? 'Restored history' :
    message.source === 'nhc_manual_reply' ? 'Accepted by Meta' : incoming ? '' : 'WhatsApp Business';
  const hasMetaRecord = !message.state && !message.historyDirection;
  return '<article class="chat-bubble ' + (incoming ? 'inbound' : 'outbound') + (message.state === 'rejected' || message.state === 'unknown' ? ' chat-attention' : '') +
    '" aria-label="' + (incoming ? 'Incoming message' : 'Outgoing message') + '">' +
    (message.replyTo ? '<blockquote>' + esc(strip(quoted?.body) || 'Reply to a WhatsApp message') + '</blockquote>' : '') +
    (message.hasImage ? photoTile(message) : '') +
    (message.attachmentName ? '<p><a class="text-link" download href="/api/history-attachment?' +
      esc(new URLSearchParams({ id: message.id })) + '">' + esc(message.attachmentName) + '</a></p>' : '') +
    (copy ? '<p>' + esc(copy) + '</p>' : '') + (message.error ? '<p class="small error">' + esc(message.error) + '</p>' : '') +
    '<footer><span>' + esc(time(message.time)) + (state ? ' · ' + esc(state) : '') + '</span><div class="actions">' +
    (message.hasImage ? photoExport(message) : '') +
    (incoming && hasMetaRecord ? '<button type="button" class="bubble-button" data-quote="' + esc(message.id) + '">Reply</button>' : '') +
    (hasMetaRecord && !message.hasImage ? '<button type="button" class="bubble-button" data-message="' + esc(message.id) + '">Details</button>' : '') +
    '</div></footer></article>';
}

function showChatImages(previousImages) {
  for (const button of main.querySelectorAll('[data-chat-image]')) {
    const id = button.dataset.message;
    const previous = previousImages.get(id);
    if (previous?.firstChild) {
      button.append(...previous.childNodes);
      continue;
    }
    const status = document.createElement('span');
    status.textContent = 'Loading photo…';
    const image = document.createElement('img');
    image.alt = 'WhatsApp photo attachment';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('load', () => { image.classList.add('loaded'); status.remove(); }, { once: true });
    image.addEventListener('error', () => {
      image.remove();
      status.textContent = 'Photo unavailable · Click to retry';
    }, { once: true });
    button.append(status, image);
    image.src = '/api/message-image?' + new URLSearchParams({ id });
  }
}

function chatProcessLabel(chat, caseId) {
  const selected = caseId || (chat.cases.length === 1 ? chat.cases[0].id : '');
  const status = chat.processStatuses?.[selected];
  const stage = status?.stage ?? (chat.cases.length ? '—' : 1);
  const description = status ? '<span>Last completed: ' + esc(status.last) + '</span>' +
    (status.pending.length ? '<span>Pending: ' + esc(status.pending.join(' · ')) + '</span>' : '') :
    '<span>' + (chat.cases.length ? 'Select a listing to see its status.' :
      chat.phone.startsWith('@') ? 'Pending: verified phone number' : 'Pending: owner registration') + '</span>';
  return '<span class="pill thread-stage" tabindex="0" aria-describedby="thread-process-description">Stage ' + esc(stage) +
    '</span><div class="thread-process-tooltip" id="thread-process-description" role="tooltip">' + description + '</div>';
}

function chatPage(list, chat, params) {
  const title = head('WhatsApp NHC 5057', 'Conversation', 'Read 5057 conversations and reply to customers here.',
    '<div class="actions">' + (chat ? '<button type="button" class="button secondary chat-list-toggle" data-chat-list-toggle' +
      ' aria-controls="conversation-list" aria-expanded="' + mobileChatListOpen + '">' +
      (mobileChatListOpen ? 'Back to chat' : 'Chats') + '</button>' : '') +
    '<a class="button secondary" href="#mesej?view=senarai">List view</a></div>');
  const sidebar = conversationList(list, chat, params);
  if (!chat) return title + '<div class="chat-layout">' + sidebar +
    '<section class="card chat-empty">' + empty('Select a conversation to read its messages.', 'inbox') + '</section></div>';
  const username = chat.phone.startsWith('@');
  const name = chat.savedContactName || chat.displayName || list.rows.find(row => row.phone === chat.phone)?.owner ||
    chat.cases.find(item => item.owner)?.owner || chatIdentity(chat.phone);
  const map = new Map(chat.rows.map(message => [message.id, message]));
  const draft = draftFor(chat.phone);
  const quotation = map.get(draft.replyTo);
  const active = chat.cases.filter(item => item.status === 'Active');
  const specificCase = draft.caseId || quotation?.caseId || (chat.cases.length === 1 ? active[0]?.id : '') || '';
  const restored = chat.restoredListings ?? [];
  const listingField = active.length ? field('Listing', 'caseId', specificCase,
    { formId: 'chat-reply-form', labelIcon: 'home', required: !chat.reason,
      list: [['', 'Select an active case'], ...active.map(c => [c.id, c.propertyLabel])] }) :
    restored.length ? field('Listing', 'restoredListing', draft.restoredListing || restored[0].id,
      { labelIcon: 'home', list: restored.map(item => [item.id, item.name]) }) : '';
  const relatedCases = listingField ? '<div class="thread-case">' + listingField + '</div>' : '';
  const older = chat.older ? actionLink('Older messages', chatLink(params, { phone: chat.phone, ...chat.older })) : '';
  const latest = params.get('before') ? actionLink('Back to latest messages', chatLink(params, { phone: chat.phone })) : '';
  const disabled = chat.reason || draft.sending ? ' disabled' : '';
  return title + '<div class="chat-layout' + (mobileChatListOpen ? ' chat-list-open' : '') + '">' + sidebar + '<section class="card chat-thread">' +
    '<div class="card-head thread-head"><div class="thread-identity"><h2>' + esc(name) + '</h2><p class="section-note">' + esc(chatIdentity(chat.phone)) +
    '</p>' + relatedCases + '</div><div class="thread-controls">' +
    '<button type="button" class="button secondary icon" data-buyer-profile aria-label="Profile" title="Profile">' + icon('owner') + '</button>' +
    (chat.expiresAt && !chat.reason ? pill('Reply until ' + replyDeadlineFmt.format(new Date(chat.expiresAt)), 'good') : '') +
    '<div class="thread-process" data-chat-process aria-label="Process status" aria-live="polite">' +
    chatProcessLabel(chat, specificCase) + '</div>' +
    latest + '</div></div>' +
    '<div class="chat-timeline" tabindex="0" aria-label="Conversation messages">' + (older ? '<div class="chat-older">' + older + '</div>' : '') +
    (chat.rows.length ? timelineMessages(chat, map) : empty('No messages to display.')) + '</div>' +
    (username ? '<div class="composer"><p class="notice">' + esc(chat.reason) + '</p></div>' : '<form class="composer" id="chat-reply-form" data-form="reply">' +
    (draft.replyTo ? '<div class="quote-preview"><div><strong>Replying to a customer message</strong><span class="clamp">' +
      esc(strip(quotation?.body) || 'WhatsApp message') + '</span></div><button type="button" class="button secondary icon" data-clear-quote aria-label="Remove quote">' + icon('close') + '</button></div>' : '') +
    (chat.reason ? '<p class="notice">' + esc(chat.reason) + '</p>' : '') +
    attachments(draft, disabled) +
    (draft.photos[0]?.attempt ? '<p class="notice">The first photo is unconfirmed. Select Send to check the same attempt, or remove the photo.</p>' : '') +
    '<div class="composer-entry"><label class="field"><span>' + (draft.photos.length ? 'First photo caption (optional)' : 'WhatsApp reply') +
    '</span><textarea name="reply" aria-label="WhatsApp reply" placeholder="Write a message to the customer…" maxlength="' +
    (draft.photos.length ? '1024"' : '4096" required') + disabled + (draft.photos[0]?.attempt ? ' readonly' : '') + '>' + esc(draft.text) +
    '</textarea></label><div class="composer-actions"><input type="file" id="reply-photos" accept="image/jpeg,image/png" multiple hidden data-reply-photos' + disabled + '>' +
    '<button type="button" class="button secondary" data-attach' + disabled + '>Attach photos</button>' +
    '<button type="submit" class="button"' + disabled + '>' + icon('send') +
    (draft.sending ? ' Sending…' : draft.photos.length ? ' Send ' + draft.photos.length + ' photos' : ' Send to WhatsApp') + '</button></div></div>' +
    (!operator && !chat.reason ? operatorField() : '') +
    '<p class="error small" data-error hidden></p></form>') + '</section></div>';
}

function permissionRows(review) {
  return Object.entries(reviewPermissions).filter(([key]) => key !== 'identity').map(([key, label]) => {
    const item = review[key];
    return '<div class="review-item"><strong>' + esc(label) + '</strong>' + fields(
      field('Decision', key + '_result', evidencedValue(item), { list: [['', 'Pending review'], ['yes', 'Verified'], ['no', 'Rejected']] }),
      field('Evidence or reference', key + '_evidence', item?.evidence, { placeholder: 'WhatsApp:message ID or another reference' }),
      key === 'agency' ? field('Terms details', 'agency_terms', item?.terms, { full: true, type: 'textarea' }) : ''
    ) + '</div>';
  }).join('');
}
function creativePanel(item) {
  const handoff = item.handoff;
  const current = item.stage3?.current ? item.stage3 : null;
  const previous = item.stage3 && !current ? '<p class="notice">The previous creative is out of date. Review the latest materials before approving.</p>' : '';
  if (!handoff) return card('Stage 3 · Creative review', previous +
    '<p class="section-note">Complete case registration and all checks on an active listing first.' +
    (mode === 'production' ? ' Confirm the contact, export the reviewed photos and rerun Stage 2 after any changes.' : '') + '</p>');
  const links = [['Photos', handoff.photos], ['Poster', handoff.poster], ['Channel drafts', handoff.copyFolder],
    ['Report', handoff.report]].map(([label, value]) => {
    const url = externalLink(value, ['drive.google.com', 'docs.google.com']);
    return url ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + label + ' ↗</a>' : '';
  }).join(' ');
  const options = ['Draft', 'Changes Requested', 'Approved'].map(value => [value, value]);
  return details('Stage 3 · Creative review', 'stage3', previous + (links.trim() ? '<div class="actions">' + links + '</div>' : '') +
    (handoff.caveats?.length ? '<p class="notice">' + esc(handoff.caveats.join(' ')) + '</p>' : '') +
    (item.stage4?.current ? '<p class="notice">Changing the approved creative will make existing publication records outdated.</p>' : '') +
    form('stage3', fields(
      field('Marketing copy', 'adDraft', current?.adDraft ?? handoff.adDraft, { type: 'textarea', full: true, required: true, maxLength: 12000 }),
      field('Photo review', 'photoReview', current?.photoReview, { type: 'textarea', required: true }),
      field('Poster review', 'posterReview', current?.posterReview, { type: 'textarea', required: true }),
      field('Creative decision', 'approval', current?.approval || 'Draft', { list: options, required: true }),
      staffMode ? '' : operatorField()), 'Save creative review'));
}

function publicationPanel(item) {
  const entries = item.stage4?.entries || [];
  const history = entries.map((entry, index) => {
    const url = URL.parse(entry.url || '');
    const link = url?.protocol === 'https:' && !url.username && !url.password ?
      '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(url.href) + '">View listing ↗</a>' : '';
    return '<div class="review-item"><div class="actions"><strong>' + esc(entry.platform) + '</strong>' +
      pill(entry.status, entry.status === 'Published' ? 'good' : 'wait') + link +
      (item.stage4.current ? '<button type="button" class="button secondary" data-edit-publication="' + index +
        '">Update ' + esc(entry.platform) + '</button>' : '') + '</div><p class="small">' + esc(entry.evidence) + '</p></div>';
  }).join('');
  const records = (entries.length && !item.stage4.current ? '<p class="notice">Previous revision · records are outdated.</p>' : '') + history;
  if (!item.stage3?.current || item.stage3.approval !== 'Approved')
    return card('Stage 4 · Publication', records + '<p class="section-note">Approve the current creative to record a publication.</p>');
  return details('Stage 4 · Publication', 'stage4', records +
    '<p class="section-note">Record a manual publication here. Saving does not post an advertisement. Use one record per platform.</p>' +
    form('stage4', fields(
      field('Platform', 'platform', '', { required: true, placeholder: 'Mudah.my', maxLength: 100 }),
      field('Publication status', 'status', 'Pending', { list: ['Pending','Approved','Published'].map(v => [v,v]) }),
      field('Listing URL', 'url', '', { type: 'url', full: true, placeholder: 'https://…' }),
      field('Publication evidence', 'evidence', '', { type: 'textarea', full: true }),
      staffMode ? '' : operatorField()) +
      '<p class="section-note">Published listings require an HTTPS link and evidence.</p>', 'Save publication record'));
}

function invalidListingUrl(value) {
  return value && URL.parse(value)?.protocol !== 'https:';
}

function clearListingUrlError(form) {
  const error = form.querySelector('[data-error]');
  if (error.dataset.field === 'url' && !invalidListingUrl(form.elements.url.value)) {
    error.hidden = true;
    error.textContent = '';
    delete error.dataset.field;
  }
}

function publicationRequirements(form) {
  const published = form.elements.status.value === 'Published';
  form.elements.url.required = published;
  form.elements.evidence.required = published;
}

function casePage(item) {
  const r = item.review;
  const owner = r.identity || {};
  const property = r.property || {};
  const selected = r.status || 'Active';
  const ad = externalLink(item.listing, ['www.mudah.my', 'mudah.my']);
  const drive = externalLink(item.raw, ['drive.google.com']);
  const listingLink = ad ? '<a class="button secondary" href="' + esc(ad) + '" target="_blank" rel="noopener noreferrer">Open Mudah listing</a>' : '';
  const evidenceInfo = '<p class="section-note">Use <code>WhatsApp:message ID</code> to reference a matched customer message.</p>';
  const identity = form('identity', fields(
    field('Owner or representative name', 'owner', owner.name, { required: true }),
    field('Customer phone', 'phone', item.phone, { readonly: true, required: true }),
    field('Role', 'role', owner.role || '', { required: true, list: [['', 'Select a role'], ['Owner', 'Owner'], ['Representative', 'Representative']] }),
    field('Proof of authority', 'authority', owner.authorityEvidence),
    field('Proof of identity', 'evidence', owner.evidence, { required: true, full: true }),
    operatorField()) + evidenceInfo, 'Save identity');
  const propertyForm = form('property', fields(
    field('Transaction', 'transaction', r.transaction || '', { required: true, list: [['', 'Select a transaction'], ['WTS', 'WTS · For sale'], ['WTL', 'WTL · For rent']] }),
    field('Property name', 'name', property.name, { required: true }),
    field('Property type', 'type', property.type, { required: true }),
    field('Location', 'location', property.location, { required: true }),
    field('Sale price or monthly rent (RM)', 'price', property.priceMyr, { type: 'number', required: true }),
    operatorField(),
    field('Property features, one per line', 'features', property.features?.join('\n'), { full: true, type: 'textarea' })
  ), 'Save details');
  const reconfirm = r.materials?.value && !item.checks.materials && item.assets.length ?
    '<label><input type="checkbox" name="recheckMaterials"> I reviewed the updated set of saved materials.</label>' : '';
  const permissionForm = form('permissions', evidenceInfo + permissionRows(r) + reconfirm + operatorField(), 'Save review');
  const statusForm = selected === 'Do Not Contact' ? '<p class="notice">This number is marked Do Not Contact. Ask a supervisor to review its status.</p>' :
    form('status', fields(
      field('Status', 'status', selected, { list: [['Active', 'Active'], ['Hold', 'On hold'], ['Do Not Contact', 'Do Not Contact']] }),
      field('Reason for change', 'evidence', r.statusEvidence, { required: true }), operatorField()
    ), 'Save status');
  const existing = '<dl class="metadata"><div><dt>Client ID</dt><dd>' + esc(item.contact?.id || '—') + '</dd></div><div><dt>Property reference</dt><dd>' +
    esc(item.reference || '—') + '</dd></div></dl>' + (drive ? '<p class="small"><a href="' + esc(drive) +
      '" target="_blank" rel="noopener noreferrer">Open raw materials folder in Drive</a></p>' : '');
  const register = item.contact ? existing : form('register', '<p class="section-note">' + (mode === 'local' ?
    'The local store can generate a Client ID and reference for test cases.' :
    'Enter the Client ID and WTS or WTL reference from the verified register.') + '</p>' + fields(
    field('Client ID', 'clientId', item.assignedClientId || '', { required: mode !== 'local' }),
    field('WTS or WTL reference', 'reference', item.reference, { required: mode !== 'local' }),
    field('Owner Seeding reference', 'os'), field('Register match evidence', 'evidence', '', { required: mode !== 'local' }),
    field('Existing Google Contact ID', 'contactId'), field('Existing Google Contact name', 'contactName'),
    field('Existing raw materials folder in Google Drive', 'raw', '', { type: 'url', full: true }), operatorField()
  ), 'Register case');
  const gallery = item.assets.length ? '<div class="asset-grid">' + item.assets.map(a => {
    const url = '/api/image?' + new URLSearchParams({ id: a.id });
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="' + esc(url) +
      '" alt="' + esc(a.caption || 'Property photo') + '"><span class="subline">' + esc(a.caption || a.source) + '</span></a>';
  }).join('') + '</div>' : empty('No photos have been saved for this case.', 'image');
  const draft = item.draft ? '<div id="draft-text" class="copy-box">' + esc(item.draft) + '</div><button type="button" class="button secondary" data-copy>' +
    icon('copy') + ' Copy draft</button>' : '<p class="section-note">No follow-up draft is available for the current status.</p>';
  const checklist = '<ul class="checks">' + Object.entries(checks).map(([k, text]) => '<li><span>' + esc(text) + '</span>' +
    (item.checks[k] ? pill('Complete', 'good') : pill('Incomplete', 'wait')) + '</li>').join('') + '</ul>' +
    (mode === 'production' && !item.contactVerified ? '<p class="notice">Verify the Google Contact and Drive folder before handing off a production case.</p>' : '') +
    (item.handoff?.adDraft ? '<h3>Listing draft</h3><div class="copy-box">' + esc(item.handoff.adDraft) + '</div>' : '') +
    (item.stage3?.current ? '<p class="small">Stage 3 · ' + esc(item.stage3.approval) + '</p>' : '') +
    (item.stage4?.current ? '<p class="small">Stage 4 · ' + esc(item.stage4.entries.map(entry => entry.platform + ' ' + entry.status).join(', ')) + '</p>' : '');
  return head('Property cases', property.name || 'Mudah lead', '+' + item.phone + (r.transaction ? ' · ' + r.transaction : ''), listingLink) +
    '<div class="actions case-meta"><a class="text-link" href="#kes">‹ All cases</a>' + casePill(item.status) +
    (item.reference ? pill(item.reference) : '') + '</div><div class="columns"><div class="stack">' +
    '<section class="card"><div class="card-head"><h2>Case messages</h2><span class="small muted">Latest 25 messages</span></div>' + messageTable(item.messages) + '</section>' +
    details('Owner or representative identity', 'identity', identity) + details('WTS / WTL details', 'property', propertyForm) +
    details('Consent and review evidence', 'permissions', permissionForm) + details('Contact status', 'status', statusForm) +
    details('Case registration', 'register', register) + creativePanel(item) + publicationPanel(item) + '</div><div class="stack">' +
    card('WhatsApp draft', draft) + card('Case progress', checklist) + card('Raw materials', gallery) + '</div></div>';
}

function messageDialog(m) {
  const actions = [];
  if (m.hasImage && isIncoming(m) && currentChat?.phone === m.phone && !currentChat.reason)
    actions.push('<button type="button" class="button secondary" data-quote="' + esc(m.id) + '">Reply to photo</button>');
  if (m.caseId) actions.push('<a class="button secondary" href="' + esc(caseHref(m.caseId)) + '" data-close-link>Open case</a>');
  if (m.hasImage && m.caseId && !m.saved && mode !== 'local') actions.push('<button class="button" data-media type="button">' + icon('image') + ' Save photo</button>');
  const linkForm = m.candidates.length ? form('link', fields(
    field('Matching case', 'target', m.caseId || '', { required: true, list: [['', 'Select a case'], ...m.candidates.map(c =>
      [c.id, c.title + (c.reference ? ' · ' + c.reference : '')])] }),
    operatorField(), field('Match evidence', 'evidence', '', { required: true, full: true })
  ) + (m.saved ? '<label class="check-field"><input type="checkbox" name="replaceStored"> Correct the match for this saved photo</label>' : ''), 'Save match') : '';
  const open = !m.caseId && m.phone ? form('open', fields(
    field('Verified Mudah listing URL', 'listing', '', { required: true, full: true, type: 'url' }),
    field('Match evidence', 'evidence', '', { required: true }), operatorField()
  ), 'Open a case from this message') : '';
  return '<div class="dialog-head"><h2 id="message-heading">Message details</h2><button type="button" class="button secondary icon" data-close aria-label="Close">' +
    icon('close') + '</button></div><div class="dialog-body"><dl class="metadata"><div><dt>Phone</dt><dd>' +
    esc(m.phone ? '+' + m.phone : '—') + '</dd></div><div><dt>Time (MYT)</dt><dd>' + esc(time(m.time)) +
    '</dd></div><div><dt>Type</dt><dd>' + esc((isIncoming(m) ? 'Incoming' : 'Outgoing') + ' · ' +
      (typeName[m.type] || m.type)) + '</dd></div><div><dt>Match status</dt><dd>' + messagePill(m) + '</dd></div></dl>' +
    '<p class="message-text">' + esc(m.body || (m.hasImage ? 'WhatsApp photo with no caption.' : 'This message has no text.')) +
    '</p><p class="subline id-line">Message ID ' + esc(m.id) + '</p>' +
    (m.hasImage ? '<div class="message-image" data-image-preview><p role="status">Loading photo…</p></div>' : '') +
    (m.reason ? '<p class="notice">' + esc(m.reason) + '</p>' : '') +
    (m.mediaError ? '<p class="notice">' + esc(m.mediaError) + '</p>' : '') +
    (m.saved ? '<p class="small">This photo is already saved to the case.</p>' : '') +
    (actions.length ? '<div class="actions message-actions">' + actions.join('') + '</div>' : '') +
    (linkForm ? '<details class="message-actions"><summary>Match to an existing case</summary>' + linkForm + '</details>' : '') +
    (open ? '<details class="message-actions"><summary>Open a case from a Mudah listing</summary>' + open + '</details>' : '') + '</div>';
}
async function openMessage(id) {
  const number = ++messageRequest;
  dialog.innerHTML = '<div class="dialog-head"><h2 id="message-heading">Message details</h2><button class="button secondary" data-close type="button">Close</button></div><div class="dialog-body">Loading…</div>';
  if (!dialog.open) dialog.showModal();
  try {
    const selected = await api('message?' + new URLSearchParams({ id }));
    if (number !== messageRequest || !dialog.open) return;
    currentMessage = selected;
    dialog.innerHTML = messageDialog(selected);
    const preview = dialog.querySelector('[data-image-preview]');
    if (preview) {
      const status = preview.querySelector('[role="status"]');
      const image = document.createElement('img');
      image.alt = 'WhatsApp photo attachment';
      image.addEventListener('load', () => { status.remove(); preview.append(image); }, { once: true });
      image.addEventListener('error', () => {
        status.textContent = 'Photo unavailable. Open the original message in WhatsApp to view it.';
      }, { once: true });
      image.src = '/api/message-image?' + new URLSearchParams({ id });
    }
    dialog.querySelector('[data-close]').focus();
  } catch (e) {
    if (number !== messageRequest || !dialog.open) return;
    dialog.querySelector('.dialog-body').textContent = e.message;
  }
}

function prospectDetails(profile, listingTransaction) {
  if (!profile.prospects.length)
    return '<p class="muted">No owner case was matched to this chat.</p>';
  return profile.prospects.map(prospect => {
    const listing = externalLink(prospect.listing, ['www.mudah.my', 'mudah.my']);
    const archive = prospect.driveArchive;
    const rawFolder = externalLink(archive?.link, ['drive.google.com']);
    const whatsappFolder = externalLink(archive?.whatsappFolder, ['drive.google.com']);
    const mudahPhotos = externalLink(archive?.mudahPhotoFolder, ['drive.google.com']);
    const archiveStatus = archive?.state === 'mudah-permission' ? 'Mudah photo permission required' :
      archive?.state === 'retry' ? archive.error : archive?.state === 'saved' && listing ?
        archive.mudahPhotos + ' Mudah photo(s) archived' : '';
    const label = prospect.title || prospect.reference || 'Mudah prospect';
    const details = '<div class="profile-status-row"><a class="text-link" data-close-link href="' + esc(caseHref(prospect.id)) +
      '">' + esc(label) + '</a><div class="profile-status-badges">' +
      (prospect.feedbackAt ? pill('Feedback received', 'good') : prospect.manual ? '' : pill('Waiting for feedback', 'wait')) +
      (prospect.label && !listingTransaction ? pill(prospect.label) : '') +
      (prospect.ownerRegistered ? pill('Registered in Owner Listing', 'good') : '') +
      (prospect.manual ? pill('Manual registration') :
        prospect.consent === 'granted' ? pill('Owner approval recorded', 'good') : '') + '</div></div>' +
      (prospect.feedbackAt ? '<p class="muted small">First matched reply · ' + esc(time(prospect.feedbackAt)) + '</p>' : '');
    const resources =
      (listing ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(listing) + '">Open Mudah listing</a>' : '') +
      (prospect.ownerTracked && !prospect.ownerRegistered ?
        '<a class="text-link" data-close-link href="' + esc(href('data-tables', { table: 'owner', q: profile.phone })) +
        '">View owner prospect and reply</a>' : '') +
      (rawFolder ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(rawFolder) +
        '">Open raw folder in Google Drive</a>' : '') +
      (mudahPhotos ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(mudahPhotos) +
        '">Open Raw Mudah Photos</a>' : '') +
      (whatsappFolder ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(whatsappFolder) +
        '">Open Whatsapp Raw</a>' : '');
    const archiveDetails = (resources ? '<div class="profile-listing-links">' + resources + '</div>' : '') +
      (rawFolder ? '<p class="small muted">' + esc('WhatsApp archive · ' + archive.photos + ' photo(s) · ' +
        archive.details + ' detail message(s)') + '</p>' : '') +
      (archiveStatus ? '<p class="small muted">' + esc(archiveStatus) + '</p>' : '');
    if (!prospect.contactName) return '<article class="profile-listing">' + details +
      (prospect.missing.length ? '<ul class="profile-listing-issues">' +
        prospect.missing.map(message => '<li>' + esc(message) + '</li>').join('') + '</ul>' : '') + archiveDetails + '</article>';
    const google = profile.google;
    const autoStatus = {
      pending: google.canWrite ? 'Waiting for automatic save' : 'Google Contacts authorization required',
      created: 'Saved to Google Contacts',
      existing: 'Number already in Google Contacts',
      retry: 'Automatic save will retry',
      uncertain: 'Google has not confirmed the save. The portal will check whether the number exists.'
    };
    const canSave = staffMode && google.canWrite && !google.matches.length && !google.error;
    const name = field('Contact name', 'name', prospect.contactName, { readonly: !canSave, required: canSave, full: true, maxLength: 150 }) +
      (prospect.autoSave ? '<p class="small muted" role="status">' + esc(autoStatus[prospect.autoSave]) + '</p>' : '');
    let contact = google.matches.some(person => person.name === prospect.contactName) ? '' : name;
    if (canSave) contact = form('google-contact-create', '<input type="hidden" name="phone" value="' + esc(profile.phone) + '">' +
      '<input type="hidden" name="caseId" value="' + esc(prospect.id) + '">' +
      '<input type="hidden" name="suggestedName" value="' + esc(prospect.contactName) + '">' + name, 'Save to Google Contacts');
    else if (staffMode && !google.matches.length && !google.error && !google.canWrite)
      contact += '<p><button class="button" type="button" data-google-write>Allow saving to Google Contacts</button></p>';
    return '<article class="profile-listing">' + details + archiveDetails + contact + '</article>';
  }).join('');
}

function whatsappOwnerForm(profile, withListing = false) {
  const title = withListing ? 'Register Owner with Mudah Link' : 'Register owner without Mudah link';
  const messages = profile.unassigned ?? [];
  const choices = [['', 'Select a message'], ...messages.map(item =>
    [item.id, time(item.time) + ' · ' + (item.body || (item.hasImage ? 'Photo' : item.type))])];
  const archiveOptions = messages.length ?
    '<details><summary>Link chat messages for archiving (optional)</summary>' +
    '<p class="muted">Select the first and last messages for this property.</p>' +
    fields(field('First owner message', 'first', '', { list: choices }),
      field('Last owner message', 'last', '', { list: choices })) + '</details>' : '';
  return '<details class="profile-register-option"><summary>' + title + '</summary>' +
    form(withListing ? 'register-whatsapp-owner-with-listing' : 'register-whatsapp-owner',
      '<input type="hidden" name="phone" value="' + esc(profile.phone) + '">' +
      fields(withListing ? field('Mudah listing URL', 'listing', '', { type: 'url', required: true, full: true, maxLength: 2000 }) : '',
        field('Owner name', 'owner', profile.client?.owner || profile.whatsappName, { required: true, maxLength: 100 }),
        field('Transaction', 'transaction', '', { required: true, list: [['', 'Select a transaction'], ['WTS', 'Sell'], ['WTL', 'Rent']] }),
        field('Property type', 'type', '', { required: true, maxLength: 60 }),
        field('Area', 'area', '', { required: true, maxLength: 100 }),
        field('Asking Price (RM)', 'priceMyr', '', { type: 'number', placeholder: 'Monthly amount for rental', full: true }),
        field('Property details from chat', 'notes', '', { required: !withListing, type: 'textarea', full: true })) +
      archiveOptions,
    'Register owner') + '</details>';
}

function buyerRegistration(profile) {
  const google = profile.google;
  const summary = externalLink(profile.clientSummary, ['drive.google.com']);
  let contacts = '';
  if (profile.readOnly) {
    contacts = '<p class="muted">A verified phone number is needed to match this profile to Google Contacts.</p>';
  } else if (google.state === 'connected') {
    const contactsList = google.matches.map(person => '<li><strong>' + esc(person.name || 'Unnamed contact') + '</strong>' +
      (person.company ? '<span>' + esc(person.company) + '</span>' : '') +
      (person.email ? '<span>' + esc(person.email) + '</span>' : '') +
      '<a class="text-link" target="_blank" rel="noopener noreferrer" href="https://contacts.google.com/person/' +
      encodeURIComponent(person.id) + '">Open in Google Contacts</a>' + (google.canWrite ?
        '<details><summary>Edit Contact</summary>' + form('google-contact-rename',
          '<input type="hidden" name="phone" value="' + esc(profile.phone) + '">' +
          '<input type="hidden" name="contactId" value="' + esc(person.id) + '">' +
          '<input type="hidden" name="previousName" value="' + esc(person.name) + '">' +
          field('Contact name', 'name', person.name, { required: true, full: true, maxLength: 150 }),
        'Save Changes') + '</details>' : '') + '</li>').join('');
    contacts = (google.error ? '<p class="notice">' + esc(google.error) + '</p>' : contactsList ?
      (google.matches.length > 1 ? '<p class="notice">Several contacts match this number. Check which one is correct.</p>' : '') +
      '<ul class="buyer-google-results">' + contactsList + '</ul>' : '<p class="muted">No Google Contacts match this number.</p>') +
      (staffMode && !google.canWrite && google.matches.length ?
        '<button class="button secondary" type="button" data-google-write>Allow editing Google Contacts</button> ' : '') +
      '<a class="text-link" href="#tetapan" data-close-link>Google settings</a>';
  } else {
    contacts = (google.error ? '<p class="notice">' + esc(google.error) + '</p>' : '') +
      '<a class="button" href="#tetapan" data-close-link>Connect Google Contacts in Settings</a>';
  }
  const restored = profile.restoredListings ?? [];
  const prospectIds = new Set(profile.prospects.map(prospect => prospect.id));
  const otherCases = profile.cases.filter(item => !prospectIds.has(item.id));
  const transactions = new Set(profile.prospects.map(prospect => prospect.label).filter(Boolean));
  const listingTransaction = transactions.size === 1 ? [...transactions][0] : null;
  const listings = (profile.prospects.length ? prospectDetails(profile, listingTransaction) : '') +
    (otherCases.length ? '<ul class="buyer-google-results">' + otherCases.map(item =>
      '<li><div class="profile-status-row"><a class="text-link" data-close-link href="' + esc(caseHref(item.id)) + '">' +
      esc(item.name || item.reference || 'Property case') + '</a><div class="profile-status-badges">' +
      casePill(item.status) + '</div></div></li>').join('') + '</ul>' : '') +
    (restored.length ? '<ul class="buyer-google-results">' + restored.map(item => {
      const url = externalLink(item.url, ['www.mudah.my', 'mudah.my']);
      return '<li>' + (url ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' +
        esc(item.name) + '</a>' : esc(item.name)) + '</li>';
    }).join('') + '</ul>' : '');
  const canRegister = staffMode && mode === 'production' && !profile.readOnly;
  const status = profile.ownerAgentStatus ?
    '<section class="profile-section profile-registration-status"><h3>Registration status</h3><div role="status" data-owner-agent-status>' +
    ownerAgentResults(profile.ownerAgentStatus) + '</div></section>' : '';
  const registration = canRegister && !profile.prospects.some(prospect => prospect.ownerRegistered) ?
    '<section class="profile-section profile-manual-registration"><h3>Manual registration</h3>' +
    whatsappOwnerForm(profile, true) + whatsappOwnerForm(profile) + '</section>' : '';
  const agent = canRegister ?
    '<div class="profile-agent">' + (summary ? '<a class="text-link" target="_blank" rel="noopener noreferrer" href="' +
      esc(summary) + '">Open Client Summary</a>' : '') +
    form('run-owner-agent', '<input type="hidden" name="phone" value="' + esc(profile.phone) + '">', 'Run Agent Stage 1') +
    '</div>' : '';
  return '<div class="profile-registration">' + status +
    '<section class="profile-section profile-listings"><div class="profile-listing-heading">' +
    '<h3>Listing</h3>' + (listingTransaction ? pill(listingTransaction) : '') + '</div>' +
    (listings || '<p class="muted">No listing linked to this conversation.</p>') +
    '</section><section class="profile-section"><h3>Google Contacts</h3>' + contacts + '</section>' +
    registration + agent + '</div>';
}

const buyerStages = ['REGISTRATION', 'CONTENT', 'MARKETING', 'RESULT REPORT'];

function stage2PropertyForm(prospect, target) {
  const { property, specifications, version, transaction } = prospect.stage2Property;
  const pick = options => [['', 'Select an option'], ...options.map(value => [value, value])];
  const wholeNumber = { type: 'number', step: '1', min: '0' };
  return '<details class="stage2-details stage2-property"><summary>Property Details</summary>' +
    form('stage2-save-property', target + '<input type="hidden" name="version" value="' + esc(version) + '">' +
      fields(
        field('Property name', 'name', property.name, { full: true, maxLength: 180 }),
        field('Transaction', 'transaction', transaction ?? (prospect.label === 'Sell' ? 'WTS' : prospect.label), {
          list: [['', 'Select a transaction'], ['WTS', 'WTS · For sale'], ['WTL', 'WTL · For rent']]
        }),
        field('Category', 'category', specifications.Category, { list: pick(['Residential', 'Commercial']) }),
        field('Property type', 'type', property.type, { maxLength: 180, suggestions: {
          id: 'stage2-types-' + prospect.id, values: ['Apartment', 'Condominium', 'Flat', 'Terrace house',
            'Semi-detached house', 'Bungalow', 'Shop lot', 'Retail space', 'Office', 'Warehouse', 'Factory',
            'Land', 'Agricultural Land', 'Residential Land', 'Industrial Land']
        } }),
        field('Area', 'location', property.location, { maxLength: 180 }),
        field('Asking price or rent (RM)', 'priceMyr', property.priceMyr, { type: 'number' }),
        field('Tenure', 'tenure', specifications.Tenure, { list: pick(['Freehold', 'Leasehold']) }),
        field('Furnishing', 'furnishing', specifications.Furnishing, {
          list: pick(['Unfurnished', 'Partially furnished', 'Fully furnished'])
        }),
        field('Land area (sqft)', 'land', specifications['Land area (sqft)'], { type: 'number' }),
        field('Built-up area (sqft)', 'builtUp', specifications['Built-up area (sqft)'], { type: 'number' }),
        field('Bedrooms', 'bedrooms', specifications.Bedrooms, wholeNumber),
        field('Bathrooms', 'bathrooms', specifications.Bathrooms, wholeNumber),
        field('Property notes', 'notes', specifications.Notes, { full: true, type: 'textarea' })
      ), 'Save Property Details') + '</details>';
}

function mudahPostingForm(prospect, options, target) {
  const { property, specifications, version, transaction } = prospect.stage2Property;
  const stage = prospect.stage2;
  const photos = stage?.state === 'review' && stage.decision?.value !== 'REJECT' ? stage.assets ?? [] : [];
  const { draft, version: postingVersion } = prospect.mudahPosting;
  const initialCategory = /\bland\b|\btanah\b/i.test(property.type ?? '') ? 'Land' :
    /warehouse|factory|retail|shop|office|commercial/i.test(property.type ?? '') ? 'Commercial Property' :
    /apartment|condominium|flat|residence|condo/i.test(property.type ?? '') ? 'Apartment / Condominium' :
    /house|bungalow|terrace/i.test(property.type ?? '') ? 'House' : '';
  const matchedType = options.types[initialCategory]?.find(value => value.toLowerCase() === property.type?.toLowerCase());
  const guruCategory = initialCategory === 'Land' || initialCategory === 'Commercial Property' ? 'Commercial' :
    initialCategory ? 'Residential' : '';
  const guruType = options.guruTypes[guruCategory]?.find(value => value.toLowerCase() === property.type?.toLowerCase());
  const d = { category: initialCategory, type: matchedType, transaction: transaction ?? (prospect.label === 'Sell' ? 'WTS' : prospect.label),
    tenure: specifications.Tenure, size: initialCategory === 'Land' ? specifications['Land area (sqft)'] : specifications['Built-up area (sqft)'],
    unit: 'sqft', price: property.priceMyr, bedrooms: specifications.Bedrooms, bathrooms: specifications.Bathrooms,
    propertyName: property.name, furnishing: specifications.Furnishing,
    additionalLand: initialCategory !== 'Land' ? specifications['Land area (sqft)'] : '',
    additionalLandUnit: 'sqft', guruCategory, guruType, ...draft };
  const pick = values => [['', 'Select an option'], ...values.map(value => [value, value])];
  const numeric = { type: 'number' };
  const count = { ...numeric, min: '0', step: '1' };
  const group = (label, ...controls) => '<fieldset class="posting-fields"><legend>' + esc(label) + '</legend>' +
    fields(...controls) + '</fieldset>';
  return '<details class="stage2-details stage2-mudah-posting" data-mudah-types="' + esc(JSON.stringify(options.types)) +
    '" data-guru-types="' + esc(JSON.stringify(options.guruTypes)) + '"><summary>Listing Posting · Mudah &amp; PropertyGuru</summary>' +
    form('stage2-save-mudah-posting', target +
    '<input type="hidden" name="version" value="' + esc(postingVersion) + '">' +
    '<input type="hidden" name="reviewVersion" value="' + esc(version) + '">' +
    group('Shared listing details',
      field('Property or project name', 'propertyName', d.propertyName, { maxLength: 180 }),
      field('Transaction', 'transaction', d.transaction, { list: [['', 'Select an option'], ['WTS', 'For Sale'], ['WTL', 'For Rent']] }),
      field('State / Region', 'region', d.region, { list: pick(options.regions) }),
      field('City / Subarea', 'subarea', d.subarea, { maxLength: 150 }),
      field('Township / Taman', 'township', d.township, { maxLength: 120 }),
      field('Postcode', 'postcode', d.postcode, { maxLength: 5 }),
      field('Street address', 'street', d.street, { full: true, maxLength: 180 }),
      field('Tenure', 'tenure', d.tenure, { list: pick(options.tenureTypes) }),
      field('Remaining tenure (years)', 'remainingTenure', d.remainingTenure, count),
      field('Built-up / unit size', 'size', d.size, numeric),
      field('Size unit', 'unit', d.unit, { list: pick(options.sizeUnits) }),
      field('Land area, where applicable', 'additionalLand', d.additionalLand, numeric),
      field('Land area unit', 'additionalLandUnit', d.additionalLandUnit, { list: pick(options.sizeUnits) }),
      field('Bedrooms', 'bedrooms', d.bedrooms, count),
      field('Bathrooms', 'bathrooms', d.bathrooms, count),
      field('Furnishing', 'furnishing', d.furnishing, { list: pick(options.furnishing) }),
      field('Parking spaces', 'parking', d.parking, count),
      field(d.transaction === 'WTL' ? 'Monthly rent (RM)' : 'Asking price (RM)', 'price', d.price, numeric),
      field('Rental deposit (RM)', 'deposit', d.deposit, { ...numeric, min: '0' }),
      field('Features, facilities and amenities', 'features', d.features, { full: true, type: 'textarea', maxLength: 2000 })
    ) +
    group('Mudah',
      field('Mudah category', 'category', d.category, { list: pick(Object.keys(options.types)) }),
      field('Mudah property type', 'type', d.type, { list: pick(options.types[d.category] ?? []) }),
      field('Land title status', 'landTitle', d.landTitle, { list: pick(options.landTitles) }),
      field('Land grant', 'landGrant', d.landGrant, { list: pick(options.landGrants) }),
      field('Agent phone for Mudah', 'agentPhone', d.agentPhone, { type: 'tel', maxLength: 32 })
    ) +
    group('PropertyGuru AgentNet',
      field('AgentNet category', 'guruCategory', d.guruCategory, { list: pick(options.guruCategories) }),
      field('AgentNet property type', 'guruType', d.guruType, { maxLength: 100,
        suggestions: { id: 'guru-types-' + prospect.id, values: options.guruTypes[d.guruCategory] ?? [] } }),
      field('Availability date', 'availabilityDate', d.availabilityDate, { type: 'date' }),
      field('Title type', 'titleType', d.titleType, { list: pick(options.titleTypes) }),
      field('Completion year', 'completionYear', d.completionYear, { ...count, min: '1800' }),
      field('Unit position', 'unitPosition', d.unitPosition, { list: pick(options.unitPositions) }),
      field('Block', 'block', d.block, { maxLength: 40 }),
      field('Floor', 'floor', d.floor, { maxLength: 40 }),
      field('Unit / house number', 'unitNumber', d.unitNumber, { maxLength: 40 }),
      field('Hide unit details', 'hideUnit', d.hideUnit, { list: [['', 'Select an option'], ['yes', 'Yes'], ['no', 'No']] }),
      field('Width (ft)', 'width', d.width, numeric),
      field('Length (ft)', 'length', d.length, numeric),
      field('Condition', 'condition', d.condition, { list: pick(options.condition) }),
      field('Electricity phase', 'electricityPhase', d.electricityPhase, { list: pick(options.electricityPhases) }),
      field('Electricity supply (A)', 'electricitySupply', d.electricitySupply, numeric),
      field('Cargo lifts', 'cargoLifts', d.cargoLifts, count),
      field('Passenger lifts', 'passengerLifts', d.passengerLifts, count),
      field('Maximum lift capacity', 'liftCapacity', d.liftCapacity, numeric),
      field('Price type', 'priceType', d.priceType, { maxLength: 80 }),
      field('Monthly maintenance fee (RM)', 'maintenanceFee', d.maintenanceFee, { ...numeric, min: '0' })
    ) +
    group('Copywriting and media',
      field('Cover photo', 'cover', d.cover, { list: [['', 'Select a Stage 2 photo'],
        ...photos.map(photo => [photo.originalId, photo.name])] }),
      field('Ad title / Headline', 'title', d.title, { full: true, maxLength: 180 }),
      field('Description', 'description', d.description, { full: true, type: 'textarea', maxLength: 8000 }),
      field('Floor plan link', 'floorPlan', d.floorPlan, { type: 'url', maxLength: 2000 }),
      field('Video walkthrough link', 'walkthrough', d.walkthrough, { type: 'url', maxLength: 2000 }),
      field('Virtual tour link', 'virtualTour', d.virtualTour, { type: 'url', maxLength: 2000 })
    ) +
    (prospect.stage2Content?.current ? ['CW10', 'CW07'].map(channel => prospect.stage2Content.copyFiles?.[channel] ?
      '<button type="button" class="button secondary" data-load-posting-copy="' + channel + '">Fill empty fields from ' + channel + '</button>' : '').join('') : '') +
    '<p class="muted small" data-mudah-posting-status aria-live="polite"></p>', 'Save Posting Details') + '</details>';
}

function refreshMudahPosting(formElement) {
  const [category, transaction, type, price] = ['category', 'transaction', 'type', 'price']
    .map(name => formElement.elements.namedItem(name));
  const options = JSON.parse(formElement.closest('[data-mudah-types]').dataset.mudahTypes);
  const types = Object.hasOwn(options, category.value) ? options[category.value] : [];
  if (type.options.length !== types.length + 1 || types.some((value, index) => type.options[index + 1].value !== value)) {
    const previous = type.value;
    type.replaceChildren(new Option('Select an option', ''), ...types.map(value => new Option(value, value)));
    type.value = types.includes(previous) ? previous : '';
  }
  for (const [key, visible] of Object.entries({
    landGrant: category.value === 'Land',
    bedrooms: ['House', 'Apartment / Condominium'].includes(category.value),
    bathrooms: category.value !== 'Land',
    additionalLand: category.value !== 'Land',
    additionalLandUnit: category.value !== 'Land',
    deposit: transaction.value === 'WTL'
  })) {
    const control = formElement.elements.namedItem(key);
    control.closest('label').hidden = !visible;
    control.disabled = !visible;
  }
  const guruCategories = JSON.parse(formElement.closest('[data-guru-types]').dataset.guruTypes);
  const guruCategory = formElement.elements.namedItem('guruCategory').value;
  const guruList = formElement.elements.namedItem('guruType').list;
  const guruTypes = Object.hasOwn(guruCategories, guruCategory) ? guruCategories[guruCategory] : [];
  if (guruList.options.length !== guruTypes.length || guruTypes.some((value, index) => guruList.options[index].value !== value))
    guruList.replaceChildren(...guruTypes.map(value => new Option(value, value)));
  formElement.elements.namedItem('size').closest('label').querySelector('span').textContent =
    category.value === 'Land' ? 'Land size' : 'Built-up / unit size';
  price.closest('label').querySelector('span').textContent = transaction.value === 'WTL' ? 'Monthly rent (RM)' : 'Asking price (RM)';
  const missing = ['transaction', 'region', 'subarea', 'size', 'unit', 'price', 'cover', 'title', 'description',
    'category', 'type', 'agentPhone', 'guruCategory', 'guruType']
    .map(name => formElement.elements.namedItem(name))
    .filter(control => !control.value.trim())
    .map(control => control.closest('label').querySelector('span').textContent);
  formElement.querySelector('[data-mudah-posting-status]').textContent = missing.length ?
    'Still needed for posting preparation: ' + missing.join(', ') + '.' : 'Core posting details filled. Review them against both platform forms.';
}

function buyerStage2(profile) {
  const canPrepare = staffMode && mode === 'production';
  const records = profile.prospects.filter(prospect => prospect.stage2 || (canPrepare && prospect.ownerRegistered));
  if (!records.length) return '<p class="muted">' + (canPrepare && !profile.readOnly ?
    'Register the owner and listing in Stage 1 to get a Client ID. Stage 2 can start after Raw Details and Raw Photos are verified in Google Drive.' :
    'Stage 2 is available for registered listings in the Staff Portal.') + '</p>';
  const link = (url, label, { className = 'text-link', accessibleName = label, document = false } = {}) => {
    const safe = externalLink(url, document ? ['drive.google.com', 'docs.google.com'] : ['drive.google.com']);
    return safe ? '<a class="' + className + '" target="_blank" rel="noopener noreferrer" href="' + esc(safe) +
      '" aria-label="' + esc(accessibleName) + '">' + esc(label) + '</a>' : '';
  };
  const states = { hold: 'On hold', processing: 'Editing photos', review: 'Photos ready', error: 'Processing will retry' };
  return records.map(prospect => {
    const stage = prospect.stage2;
    const content = prospect.stage2Content;
    const photos = stage?.assets ?? [];
    const target = '<input type="hidden" name="caseId" value="' + esc(prospect.id) + '">' +
      '<input type="hidden" name="phone" value="' + esc(profile.phone) + '">';
    const closed = content?.current && /^(Closed|Completed)/.test(content.status);
    const stageStatus = (stage?.state === 'review' && stage.decision?.value) || states[stage?.state] || 'Waiting for source materials';
    const status = content?.current ? content.status : content ? 'Waiting for the current Stage 2 run' : stageStatus;
    const files = [
      ['research', 'Market Research & Analysis'], ['uspSeo', 'USP & SEO Keyword'],
      ['copyReport', 'Copywriting Report (CW)'], ['poster', 'Poster'], ['video', 'Video'],
      ['report', 'Master Marketing Report']
    ].map(([kind, label]) => {
      if (!content?.current || (['poster', 'video', 'report'].includes(kind) && !content.mediaCurrent)) return '';
      const file = link(content[kind]?.url, label, { document: kind === 'report' });
      const folder = link(content[kind]?.folder, 'Folder', { accessibleName: 'Open ' + label + ' folder' });
      return file || folder ? '<li>' + (file || '<span>' + esc(label) + '</span>') + folder + '</li>' : '';
    }).join('');
    const notes = [...new Set([...(stage?.reasons ?? []), ...(content?.blockers ?? [])])];
    const caveats = content?.caveats ?? [];
    const resources = [
      [stage?.folder, 'Stage 2 folder'], [stage?.report, 'Intake'], [stage?.expressJob?.link, 'Cloud Job']
    ].map(([url, label]) => link(url, label, { className: 'text-link stage2-resource' })).join('');
    const run = canPrepare && prospect.ownerRegistered ? form('run-stage2', target,
      stage?.state === 'error' ? 'Retry Stage 2 Agent' : 'Run Stage 2 Agent') : '';
    const transaction = prospect.label === 'Sell' ? 'WTS' : prospect.label;
    const reference = canPrepare && !profile.readOnly && prospect.ownerRegistered && !prospect.reference &&
      ['WTS', 'WTL'].includes(transaction) ? '<details class="stage2-details"' +
      (stage?.reasons?.some(reason => reason.includes('registration reference')) ? ' open' : '') +
      '><summary>Listing reference</summary><p class="muted">Stage 2 assigns the next reference automatically. Enter a reference here if it was already reserved in the register.</p>' +
      form('stage2-save-reference', target + field('Property reference', 'reference', '', {
        required: true, maxLength: 64, placeholder: transaction + '-YYYYMM-00001'
      }), 'Save reference') + '</details>' : '';
    const propertyDetails = canPrepare && !profile.readOnly && prospect.stage2Property ?
      stage2PropertyForm(prospect, target) : '';
    const mudahPosting = propertyDetails && prospect.mudahPosting && profile.mudahPostingOptions ?
      mudahPostingForm(prospect, profile.mudahPostingOptions, target) : '';
    const gallery = photos.map(photo => {
      const url = externalLink(photo.link, ['drive.google.com']);
      const label = photo.name.replace(/ - V\d+\.jpe?g$/i, '');
      const thumbnail = photo.fileId ? '<span class="stage2-thumbnail"><img loading="lazy" src="/api/stage2-image?' +
        esc(new URLSearchParams({ caseId: prospect.id, version: stage.version, fileId: photo.fileId })) +
        '" alt=""></span>' : '';
      const caption = '<span class="stage2-photo-name">' + esc(label) + '</span>';
      return '<li>' + (url ? '<a class="stage2-photo" target="_blank" rel="noopener noreferrer" href="' + esc(url) +
        '" title="' + esc(photo.name) + '">' + thumbnail + caption + '</a>' :
        '<div class="stage2-photo">' + thumbnail + caption + '</div>') + '</li>';
    }).join('');
    return '<article class="stage2-listing"><header class="stage2-heading"><div><h3>' +
      esc(prospect.title || 'Stage 2 — Marketing preparation') + '</h3><div role="status">' +
      pill(status, closed && !caveats.length ? 'good' : 'wait') + '</div></div>' + run + '</header>' +
      '<div class="stage2-eligibility" data-stage2-eligibility role="alert" hidden></div>' + propertyDetails + mudahPosting + reference +
      (resources ? '<div class="stage2-resources"><div class="actions">' + resources + '</div>' +
        (stage.expressJob?.link ? '<p class="muted">' + esc(stage.expressJob.photoCount) +
          ' original photos · ' + esc(stage.expressJob.detailsCount) + ' detail sources</p>' : '') + '</div>' : '') +
      (notes.length ? '<ul class="stage2-notes">' + notes.map(note => '<li>' + esc(note) + '</li>').join('') + '</ul>' : '') +
      (gallery || stage?.photoFolder ? '<section class="stage2-section"><div class="stage2-section-heading"><h4>Photos' +
        (photos.length && stage.version ? ' <span>V' + esc(stage.version) + '</span>' : '') + '</h4>' +
        link(stage.photoFolder, 'Open Photo folder') + '</div>' +
        (gallery ? '<ul class="stage2-gallery">' + gallery + '</ul>' : '') + '</section>' : '') +
      (files ? '<section class="stage2-section"><div class="stage2-section-heading"><h4>Marketing deliverables</h4></div>' +
        '<ul class="stage2-files">' + files + '</ul></section>' : '') +
      (closed ? '<a class="button secondary" data-close-link href="' + esc(caseHref(prospect.id)) +
        '">Open case for Stage 3 review</a>' : '') +
      (caveats.length ? '<details class="stage2-details"><summary>Verification caveats (' + caveats.length + ')</summary><ul>' +
        caveats.map(caveat => '<li>' + esc(caveat) + '</li>').join('') + '</ul></details>' : '') + '</article>';
  }).join('');
}

function showStage2Issues(container, issues, caseId) {
  const panel = container.querySelector('[data-stage2-eligibility]');
  if (!issues.length) { panel.hidden = true; panel.replaceChildren(); return; }
  const items = issues.map(issue => {
    let action = '';
    if (['registration', 'contacts', 'archive', 'raw-mismatch'].includes(issue.code))
      action = '<button class="button secondary" type="button" data-stage2-stage1>Open Stage 1</button>';
    if (issue.code === 'drive-access')
      action = '<a class="button secondary" href="#tetapan" data-close-link>Open Google settings</a>';
    if (issue.code === 'staff-portal')
      action = '<a class="button secondary" href="/" data-close-link>Open Staff Portal</a>';
    if (issue.code === 'inactive')
      action = '<a class="button secondary" href="' + esc(caseHref(caseId)) + '" data-close-link>Review listing status</a>';
    return '<li><p>' + esc(issue.message) + '</p>' + (action ? '<div class="actions">' + action + '</div>' : '') + '</li>';
  }).join('');
  const raw = externalLink(issues.find(issue => issue.rawLink)?.rawLink, ['drive.google.com']);
  const stage1 = issues.some(issue => ['raw-details', 'raw-photos'].includes(issue.code)) ?
    '<button class="button secondary" type="button" data-stage2-stage1>Open Stage 1</button>' : '';
  panel.hidden = false;
  panel.innerHTML = '<strong>Stage 2 could not be queued</strong><ul>' + items + '</ul>' +
    '<div class="actions">' + stage1 + (raw ? '<a class="button secondary" href="' + esc(raw) +
      '" target="_blank" rel="noopener noreferrer">Open raw folder</a>' : '') +
    '<button class="button secondary" type="button" data-stage2-recheck>Recheck and run</button></div>';
}

function buyerDetails(profile) {
  const identity = chatIdentity(profile.phone);
  const name = profile.client?.owner || profile.whatsappName;
  return '<div class="profile-identity"><span class="profile-avatar">' + icon('owner') + '</span><div>' +
    '<h3>' + esc(name || identity) + '</h3>' + (name ? '<p>' + esc(identity) + '</p>' : '') +
    '</div>' + (profile.client?.id ? pill('Client ID ' + profile.client.id) : '') + '</div>' +
    '<div class="tabs buyer-stage-tabs" role="tablist" aria-label="Profile stages">' +
    buyerStages.map((label, index) => '<button type="button" class="tab' + (index ? '' : ' selected') +
      '" role="tab" id="buyer-stage-' + index + '" aria-controls="buyer-panel-' + index +
      '" aria-selected="' + (index === 0) + '" tabindex="' + (index ? '-1' : '0') +
      '" data-buyer-stage="' + index + '"><span>Stage ' + (index + 1) + '</span>' + label + '</button>').join('') +
    '</div>' + buyerStages.map((label, index) => '<section class="buyer-stage-panel" role="tabpanel" id="buyer-panel-' +
      index + '" aria-labelledby="buyer-stage-' + index + '"' + (index ? ' hidden' : '') + '>' +
      ([buyerRegistration, buyerStage2][index]?.(profile) ?? '<p class="muted">Not started</p>') + '</section>').join('');
}

function activateBuyerStage(tab) {
  const tabs = Array.from(dialog.querySelectorAll('[data-buyer-stage]'));
  for (const button of tabs) {
    const selected = button === tab;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-selected', selected);
    button.tabIndex = selected ? 0 : -1;
    dialog.querySelector('#' + button.getAttribute('aria-controls')).hidden = !selected;
  }
  tab.focus();
}

dialog.addEventListener('keydown', event => {
  const tab = event.target.closest('[data-buyer-stage]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const index = Number(tab.dataset.buyerStage);
  const last = buyerStages.length - 1;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? last :
    (index + (event.key === 'ArrowRight' ? 1 : last)) % buyerStages.length;
  activateBuyerStage(dialog.querySelector('[data-buyer-stage="' + next + '"]'));
});

function ownerAgentResults(result) {
  const registered = result.registered > 0;
  const remaining = registered ? 'pending' : 'not-yet';
  const steps = [
    [registered ? 'Owner Listing : Successfully Registered' : 'Owner Listing', registered ? 'successful' : remaining],
    ['Google Contacts', registered && result.contactsConfirmed === result.registered ? 'successful' : remaining],
    ['Raw Details', registered && result.rawDetails ? 'successful' : remaining],
    ['Raw Photos', registered && result.rawPhotos ? 'successful' : remaining]
  ];
  const labels = { successful: 'Successful', pending: 'Pending', 'not-yet': 'Not Yet' };
  return '<ul class="profile-agent-results">' + steps.map(([step, state]) =>
    '<li><span class="agent-tick ' + state + '" aria-hidden="true">' + icon('tick') + '</span><span><strong>' +
    esc(step) + '</strong><small>' + labels[state] + '</small></span></li>').join('') + '</ul>';
}

async function openBuyer(phone, confirmedMatches, agentResult) {
  const number = ++messageRequest;
  currentMessage = null;
  dialog.classList.add('profile-dialog');
  dialog.innerHTML = '<div class="dialog-head"><h2 id="message-heading">Profile</h2>' +
    '<button type="button" class="button secondary icon" data-close aria-label="Close">' + icon('close') +
    '</button></div><div class="dialog-body" data-buyer-details>Loading profile…</div>';
  if (!dialog.open) dialog.showModal();
  try {
    const profile = await api('buyer-profile?' + new URLSearchParams({ phone }));
    if (confirmedMatches) {
      profile.google.matches = confirmedMatches;
      profile.google.error = undefined;
    }
    if (number === messageRequest && dialog.open) {
      dialog.querySelector('[data-buyer-details]').innerHTML = buyerDetails(profile);
      for (const formElement of dialog.querySelectorAll('[data-form="stage2-save-mudah-posting"]')) refreshMudahPosting(formElement);
      const status = dialog.querySelector('[data-owner-agent-status]');
      if (agentResult && status) {
        status.innerHTML = ownerAgentResults(agentResult);
        status.hidden = false;
      }
    }
  } catch (error) {
    if (number === messageRequest && dialog.open) dialog.querySelector('[data-buyer-details]').textContent = error.message;
  }
}

function googleSettingsPage(google, agenda) {
  const connected = google.contacts || google.calendar;
  const access = (enabled, name, description) => '<div class="google-service"><div><h3>' + name + '</h3><p>' + description +
    '</p></div>' + pill(enabled ? 'Authorized' : 'Not authorized', enabled ? 'good' : 'wait') + '</div>';
  const clientForm = '<p class="section-note">Enable the People API and Google Calendar API in Google Cloud. Create a <strong>Web application</strong> OAuth client and add this URI under <strong>Authorized redirect URIs</strong>.</p>' +
    '<code class="google-redirect">' + esc(google.redirectUri) + '</code>' +
    form('google-configure', fields(field('Google OAuth Client ID', 'clientId', '', { required: true, full: true }),
      field('Google OAuth Client Secret', 'clientSecret', '', { required: true, type: 'password', full: true })), 'Save OAuth settings');
  const buttons = '<div class="actions"><button type="button" class="button" data-google-connect' +
    (google.configured ? '' : ' disabled aria-describedby="google-sign-in-status"') + '>' +
    (connected ? 'Manage Google permissions' : google.staff ? 'Connect Contacts and Calendar' : 'Sign in with Google') + '</button>' +
    (connected ? '<button type="button" class="button secondary" data-google-disconnect>' +
      (google.staff ? 'Disconnect Google services' : 'Disconnect on this computer') + '</button>' : '') + '</div>';
  const writeAccess = google.staff && !google.contactsWrite ?
    '<button type="button" class="button secondary" data-google-write>Allow saving to Google Contacts</button>' : '';
  const driveAccess = google.driveArchive ? access(google.drive, 'Google Drive archiving',
    'Save owner photos and property details in automation / contact name / raw.') +
    (google.drive ? '' : '<button type="button" class="button secondary" data-google-drive>Authorize Google Drive</button>') : '';
  const list = agenda?.events?.map(event => {
    const url = externalLink(event.link, ['www.google.com', 'calendar.google.com']);
    const title = esc(event.title || 'Untitled event');
    const date = event.allDay ? Date.parse(event.start + 'T00:00:00+08:00') : NaN;
    const start = Number.isFinite(date) ? dateFmt.format(date) + ' · All day' : time(event.start);
    return '<li><span>' + esc(start) + '</span>' + (url ? '<a class="text-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + title + '</a>' :
      '<strong>' + title + '</strong>') + '</li>';
  }).join('');
  return head('Integrations', 'Google settings', 'Use one Google account for Contacts and Calendar.') +
    '<div class="stack google-settings">' +
    card('Google account', (google.email ? '<p class="google-account">' + esc(google.email) + '</p>' : '') + buttons +
      (!google.configured ? '<p id="google-sign-in-status" class="notice google-sign-in-note">An administrator needs to set up Google sign-in first.</p>' : '') +
      (connected ? access(google.contacts, 'Google Contacts', google.contactsWrite ?
        'Find matching contacts and save numbers from the profile.' : 'Find contacts that match chat phone numbers.') +
        (google.ownerAgent ? access(google.contactsWrite, google.ownerAgent,
          'Register eligible owners, save their contacts, and archive photos and details in Google Drive.') : '') +
        access(google.calendar, 'Google Calendar', 'View the next 7 days of events on your primary calendar.') :
        '<p class="section-note google-sign-in-note">Google will ask for read-only access to Contacts and Calendar.</p>') + writeAccess + driveAccess) +
    (google.calendar ? card('Events in the next 7 days', agenda?.error ? '<p class="notice">' + esc(agenda.error) + '</p>' :
      list ? '<ul class="google-agenda">' + list + '</ul>' + (agenda.more ? '<p class="section-note">More events are available in Google Calendar.</p>' : '') :
        '<p class="section-note">No events in this period.</p>') : '') +
    (google.staff ? '' : '<details class="card google-client"><summary>Administrator setup</summary><div class="card-body">' +
    (google.configured ? '<p class="notice">Changing the OAuth client requires new Google authorization.</p>' : '') +
    clientForm + '</div></details>') + '</div>';
}

function paintTop(name, data, table) {
  document.body.classList.remove('staff-signed-out');
  document.querySelector('#staff-logout').hidden = !data.staff;
  sidebar.querySelector('[data-staff-only]').hidden = !data.staff;
  for (const link of sidebarLinks) {
    if (name === link.dataset.route && table === link.dataset.table) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const currentLink = sidebarLinks.find(link => link.getAttribute('aria-current') === 'page');
  document.querySelector('#crumb').textContent = currentLink?.textContent.trim() || pageLabels[name];
  document.querySelector('#operator-name').textContent = data.operator || 'Operator';
  document.querySelector('#initials').textContent = (data.operator || 'Operator').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();
}

const staffLoginMessages = {
  denied: 'NHC has not authorized this Google account.',
  expired: 'The sign-in session expired. Try again.',
  cancelled: 'Google sign-in was cancelled.',
  different: 'Select the Google account associated with this staff session.',
  'contacts-write-denied': 'Permission to save to Google Contacts has not been granted.',
  'drive-write-denied': 'Permission to archive to Google Drive has not been granted.',
  failed: 'Google sign-in failed. Try again.'
};

function staffLogin(result) {
  currentChat = currentCase = currentMessage = null;
  if (dialog.open) dialog.close();
  for (const draft of draftsByPhone.values()) for (const photo of draft.photos) URL.revokeObjectURL(photo.url);
  draftsByPhone.clear();
  document.body.classList.remove('conversation-page');
  document.body.classList.add('staff-signed-out');
  document.querySelector('#staff-logout').hidden = true;
  main.innerHTML = '<section class="card staff-login"><span class="brand-mark" aria-hidden="true">NH</span>' +
    '<h1>NHC staff sign-in</h1><p>Sign in with an authorized Google account to access the NHC workspace.</p>' +
    (staffLoginMessages[result] ? '<p class="notice" role="status">' + esc(staffLoginMessages[result]) + '</p>' : '') +
    '<button type="button" class="button" data-staff-login>Sign in with Google</button></section>';
}

async function redirectToGoogle(action) {
  const { authorizationUrl } = await api(action, {});
  const url = externalLink(authorizationUrl, ['accounts.google.com']);
  if (!url) throw Error('Invalid Google authorization link.');
  location.assign(url);
}

async function render(focus = false) {
  const number = ++requestCount;
  const { name, params } = route();
  try {
    const id = name === 'kes' && params.get('id');
    const chatMode = name === 'mesej' && !params.get('scope') && params.get('view') !== 'senarai';
    const target = name === 'ringkasan' ? null : name === 'tetapan' ? 'google-settings' :
      name === 'data-tables' ? 'data-tables?' + params : id ? 'case?' + new URLSearchParams({ id })
      : (chatMode ? 'chats?' : name === 'mesej' ? 'messages?' : 'cases?') + params;
    const [home, page] = await Promise.all([api('overview'), target ? api(target) : null]);
    const phone = chatMode && (params.get('phone') || page.rows[0]?.phone);
    const chat = phone ? await api('chat?' + new URLSearchParams({ ...Object.fromEntries(params), phone })) : null;
    const agenda = name === 'tetapan' && page.calendar ? await api('google-calendar').catch(error => ({ error: error.message })) : null;
    if (number !== requestCount) return;
    operator = home.operator;
    mode = home.mode;
    staffMode = home.staff;
    currentCase = id ? page : null;
    const lastTimeline = !focus && currentChat?.phone === chat?.phone && main.querySelector('.chat-timeline');
    const timelineScroll = lastTimeline && lastTimeline.scrollHeight - lastTimeline.scrollTop - lastTimeline.clientHeight >= 40
      ? lastTimeline.scrollTop : null;
    const listScroll = chatMode && !focus ? main.querySelector('.conversation-links')?.scrollTop : null;
    currentChat = chat;
    paintTop(name, home, name === 'data-tables' ? page.table : undefined);
    if (!chatMode) mobileChatListOpen = false;
    document.body.classList.toggle('conversation-page', chatMode);
    const previousImages = new Map(Array.from(main.querySelectorAll('[data-chat-image]'), image => [image.dataset.message, image]));
    main.innerHTML = name === 'ringkasan' ? overview(home) : name === 'tetapan' ? googleSettingsPage(page, agenda) :
      name === 'data-tables' ? dataTablesPage(page) : id ? casePage(page) :
      chatMode ? chatPage(page, chat, params) : listPage(name, params, page);
    if (chat) {
      showChatImages(previousImages);
      if (!chat.phone.startsWith('@')) {
        void api('chat-contact-name?' + new URLSearchParams({ phone: chat.phone })).then(({ name }) => {
          if (number === requestCount && name) main.querySelector('.thread-head h2').textContent = name;
        }).catch(() => {});
      }
    }
    const conversationLinks = main.querySelector('.conversation-links');
    if (conversationLinks && listScroll != null) conversationLinks.scrollTop = listScroll;
    const timeline = main.querySelector('.chat-timeline');
    if (timeline && !params.get('before')) timeline.scrollTop = timelineScroll ?? timeline.scrollHeight;
    if (chat && params.has('contacts')) {
      const result = params.get('contacts');
      history.replaceState(null, '', chatLink(params, { phone: chat.phone }));
      toast(result === 'connected' ? 'Google Contacts connected.' : 'The Google Contacts connection could not be confirmed.', result !== 'connected');
      void openBuyer(chat.phone);
    }
    if (name === 'tetapan' && params.has('google')) {
      const result = params.get('google');
      history.replaceState(null, '', '#tetapan');
      toast(result === 'connected' ? 'Google account connected. Check the permissions for each service.' :
        'Google connection could not be confirmed. Try again in Settings.', result !== 'connected');
    }
    if (name === 'tetapan' && params.has('staff')) {
      const result = params.get('staff');
      history.replaceState(null, '', '#tetapan');
      if (staffLoginMessages[result]) toast(staffLoginMessages[result], true);
    }
    if (focus) main.focus();
  } catch (error) {
    if (number !== requestCount) return;
    document.body.classList.remove('conversation-page');
    if (error.status === 401) { staffLogin(params.get('staff')); return; }
    paintTop(name, { operator, staff: staffMode }, name === 'data-tables' ? params.get('table') || 'leads' : undefined);
    main.innerHTML = '<div class="card empty"><h2>Workspace unavailable</h2><p>' + esc(error.message) + '</p></div>';
  }
}

function reviewInput(kind, formData) {
  const t = key => formText(formData.get(key));
  if (kind === 'identity') return { identity: { name: t('owner'), phone: t('phone'), role: t('role'),
    authorityEvidence: t('authority'), evidence: t('evidence') } };
  if (kind === 'property') return { transaction: t('transaction'), property: {
    name: t('name'), type: t('type'), location: t('location'), priceMyr: Number(t('price')),
    features: t('features').split(/\r?\n/).map(formText).filter(Boolean)
  } };
  if (kind === 'status') return { status: t('status'), statusEvidence: t('evidence') };
  const result = {};
  for (const key of Object.keys(reviewPermissions).filter(key => key !== 'identity')) {
    const old = currentCase.review[key];
    const value = t(key + '_result');
    const evidence = t(key + '_evidence');
    const terms = key === 'agency' && value === 'yes' ? t('agency_terms') : '';
    if (value === evidencedValue(old) && evidence === (old?.evidence || '') && terms === (old?.terms || '') &&
        !(key === 'materials' && formData.has('recheckMaterials'))) continue;
    result[key] = value ? { value: value === 'yes', evidence, terms } : null;
  }
  return result;
}

function imageBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('This photo could not be read.'));
    reader.readAsDataURL(file);
  });
}

async function sendPhotos(phone, draft, operatorName, button) {
  let sent = 0;
  let problem;
  draft.sending = true;
  try {
    while (draft.photos.length) {
      const photo = draft.photos[0];
      button.textContent = 'Sending photo ' + (sent + 1) + '…';
      const image = await imageBase64(photo.file);
      photo.attempt ||= {
        requestId: crypto.randomUUID(), phone, body: draft.text, caseId: draft.caseId,
        replyTo: draft.replyTo, operator: operatorName
      };
      const result = await api('actions/reply-image', { ...photo.attempt, image });
      if (result.state !== 'accepted') {
        if (result.state === 'rejected') photo.attempt = null;
        problem = result.error || 'Meta has not confirmed this photo.';
        break;
      }
      URL.revokeObjectURL(photo.url);
      draft.photos.shift();
      draft.text = '';
      draft.replyTo = '';
      sent++;
    }
  } catch (error) {
    if (error.status === 400) draft.photos[0].attempt = null;
    problem = error.message;
  } finally { draft.sending = false; }
  const accepted = sent ? sent + ' photos accepted by Meta.' : '';
  if (problem) toast([accepted, problem].filter(Boolean).join(' '), true);
  else {
    draftsByPhone.delete(phone);
    toast(accepted);
  }
}

async function submit(event) {
  const active = event.target;
  const name = active.dataset.form;
  if (!name) return;
  event.preventDefault();
  const data = new FormData(active);
  const d = Object.fromEntries(data);
  if (name === 'data-table-search') {
    const { params } = route();
    location.hash = href('data-tables', { table: params.get('table') || '', q: formText(d.q),
      sort: params.get('sort') ?? undefined, dir: params.get('dir') ?? undefined });
    return;
  }
  if (name === 'search' || name === 'chat-search') {
    const { name: view, params } = route();
    location.hash = href(view, { scope: params.get('scope') || '', view: params.get('view') || '',
      feedback: params.get('feedback') || '', q: formText(d.q) });
    return;
  }
  const button = active.querySelector('button[type=submit]');
  const errorElement = active.querySelector('[data-error]');
  errorElement.hidden = true;
  button.disabled = true;
  try {
    if (name === 'run-owner-agent') {
      const number = messageRequest;
      const status = dialog.querySelector('[data-owner-agent-status]');
      status.textContent = 'Running Agent Stage 1…';
      status.hidden = false;
      try {
        const result = await api('actions/run-owner-agent', d);
        await Promise.all([render(), number === messageRequest && dialog.open ? openBuyer(d.phone, undefined, result) : undefined]);
      } finally { status.hidden = true; }
      return;
    }
    if (name === 'google-configure') {
      await api('actions/google-configure', { clientId: d.clientId, clientSecret: d.clientSecret });
      active.reset();
      toast('OAuth settings saved. Select Sign in with Google.');
      await render();
      return;
    }
    if (name === 'google-contact-create' || name === 'google-contact-rename') {
      const number = messageRequest;
      const result = await api('actions/' + name, d);
      toast(name === 'google-contact-rename' ? 'Contact updated in Google Contacts.' :
        result.state === 'created' ? 'Contact saved to Google Contacts.' : 'This number is already in Google Contacts.');
      await Promise.all([
        render(),
        number === messageRequest && dialog.open ? openBuyer(d.phone, result.matches) : undefined
      ]);
      return;
    }
    if (name === 'register-whatsapp-owner' || name === 'register-whatsapp-owner-with-listing') {
      const result = await api('actions/' + name, { ...d,
        priceMyr: d.priceMyr === '' ? null : Number(d.priceMyr) });
      toast(result.registered ? 'Owner case registered. Google Contacts and Drive will sync automatically.' :
        'Case saved. Owner registration is pending.', !result.registered);
      await Promise.all([render(), openBuyer(d.phone)]);
      return;
    }
    if (name === 'run-stage2') {
      const listing = active.closest('.stage2-listing');
      showStage2Issues(listing, [], d.caseId);
      try {
        await api('actions/run-stage2', d);
        toast('Stage 2 is queued. Refresh the profile to check progress.');
      } catch (error) {
        showStage2Issues(listing, Array.isArray(error.issues) && error.issues.length ? error.issues :
          [{ code: error.status === 401 ? 'staff-portal' : 'retry', message: error.message }], d.caseId);
      }
      return;
    }
    if (name === 'stage2-save-mudah-posting') {
      const result = await api('actions/' + name, d);
      active.elements.namedItem('version').value = result.version;
      toast('Posting details saved.');
      return;
    }
    if (name === 'stage2-save-reference' || name === 'stage2-save-property') {
      await api('actions/' + name, d);
      toast(name === 'stage2-save-property' ? 'Property details saved.' : 'Reference saved. Select Run Stage 2 Agent to recheck the listing.');
      await openBuyer(d.phone);
      const tab = dialog.querySelector('[data-buyer-stage="1"]');
      if (tab) activateBuyerStage(tab);
      return;
    }
    if (name === 'stage2-photo-review') {
      await api('actions/stage2-photo-review', d);
      toast('Photo review saved.');
      await openBuyer(d.phone);
      activateBuyerStage(dialog.querySelector('[data-buyer-stage="1"]'));
      return;
    }
    if (name === 'reply') {
      const chat = currentChat;
      const draft = draftFor(chat.phone);
      if (draft.sending) return;
      draft.text = d.reply;
      draft.caseId = d.caseId || '';
      if (draft.photos.length) {
        if (draft.text.length > 1024) throw Error('Shorten the caption to 1,024 characters or fewer.');
        for (const input of active.querySelectorAll('textarea, input, select, button')) input.disabled = true;
        await sendPhotos(chat.phone, draft, d.operator, button);
        if (currentChat?.phone === chat.phone) {
          const current = route();
          if (current.params.get('before')) location.hash = chatLink(current.params, { phone: chat.phone });
          else await render();
        }
        return;
      }
      draft.requestId ||= crypto.randomUUID();
      const result = await api('actions/reply', {
        requestId: draft.requestId, phone: chat.phone, body: draft.text, caseId: draft.caseId,
        replyTo: draft.replyTo, operator: d.operator
      });
      if (result.state === 'accepted') {
        draftsByPhone.delete(chat.phone);
        toast('Meta accepted the reply.');
      } else {
        if (result.state === 'rejected') draft.requestId = '';
        toast(result.error || 'Check the reply status in the conversation before trying again.', true);
      }
      if (currentChat?.phone === chat.phone) {
        const activeRoute = route();
        if (activeRoute.params.get('before')) location.hash = chatLink(activeRoute.params, { phone: chat.phone });
        else await render();
      }
      return;
    }
    let result;
    if (['identity', 'property', 'permissions', 'status'].includes(name)) {
      result = await api('actions/review', {
        caseId: currentCase.id, version: currentCase.reviewVersion, operator: d.operator, fields: reviewInput(name, data)
      });
    } else if (name === 'stage3' || name === 'stage4') {
      if (name === 'stage4') {
        delete errorElement.dataset.field;
        if (invalidListingUrl(d.url)) {
          errorElement.dataset.field = 'url';
          throw Error('Enter an HTTPS listing link.');
        }
      }
      const id = currentCase.id;
      await api('actions/' + name, { ...d, caseId: id, version: currentCase.workflowVersion });
      if (currentCase?.id !== id) return;
      reopened = name === 'stage3' && d.approval === 'Approved' ? 'stage4' : name;
      await render();
      main.querySelector('details[data-section="' + reopened + '"]')?.scrollIntoView({ block: 'nearest' });
      toast(name === 'stage3' ? 'Creative review saved.' : 'Publication record saved.');
      return;
    } else if (name === 'register') result = await api('actions/register', { ...d, caseId: currentCase.id });
    else {
      result = await api('actions/' + name, {
        ...d, messageId: currentMessage.id, caseId: d.target, replaceStored: data.has('replaceStored')
      });
      dialog.close();
      location.hash = caseHref(result.id);
    }
    reopened = active.closest('details')?.dataset.section;
    toast(name === 'link' ? 'Match saved.' : name === 'open' ? 'New case opened.' : 'Changes saved.');
    if (name !== 'link' && name !== 'open') await render();
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  } finally { button.disabled = false; }
}

document.querySelector('#refresh').innerHTML = icon('refresh') + ' Refresh';
document.querySelector('#refresh').addEventListener('click', () => { void render(); });
document.addEventListener('submit', submit);
main.addEventListener('change', event => {
  if (event.target.matches('[data-form="stage4"] select[name="status"]')) publicationRequirements(event.target.form);
});
main.addEventListener('click', event => {
  const button = event.target.closest('[data-edit-publication]');
  if (!button) return;
  const entry = currentCase.stage4.entries[Number(button.dataset.editPublication)];
  const editor = main.querySelector('[data-form="stage4"]');
  for (const key of ['platform','status','url','evidence']) editor.elements[key].value = entry[key] || '';
  publicationRequirements(editor);
  clearListingUrlError(editor);
  editor.elements.status.focus();
});
document.addEventListener('change', async event => {
  if (!event.target.matches('[data-reply-photos]') || !currentChat) return;
  const draft = draftFor(currentChat.phone);
  if (draft.sending) return;
  let skipped = 0;
  for (const file of event.target.files) {
    if (draft.photos.length >= photoCountLimit || !['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > photoSizeLimit) {
      skipped++;
      continue;
    }
    draft.photos.push({ file, url: URL.createObjectURL(file) });
  }
  event.target.value = '';
  if (skipped) toast('Attach up to 10 JPEG or PNG photos, each up to 5 MB.', true);
  await render();
});
document.addEventListener('input', event => {
  if (event.target.form?.dataset.form === 'stage4' && event.target.name === 'url') {
    clearListingUrlError(event.target.form);
    return;
  }
  if (event.target.form?.dataset.form === 'stage2-save-mudah-posting') {
    refreshMudahPosting(event.target.form);
    return;
  }
  if (currentChat && event.target.matches('.thread-case [name="restoredListing"]')) {
    draftFor(currentChat.phone).restoredListing = event.target.value;
    return;
  }
  if (!currentChat || event.target.form?.dataset.form !== 'reply') return;
  const draft = draftFor(currentChat.phone);
  if (event.target.name === 'reply') draft.text = event.target.value;
  if (event.target.name === 'caseId') {
    draft.caseId = event.target.value;
    main.querySelector('[data-chat-process]').innerHTML = chatProcessLabel(currentChat, draft.caseId);
  }
  draft.requestId = '';
});
document.addEventListener('click', async event => {
  const loadCW10 = event.target.closest('[data-load-posting-copy]');
  if (loadCW10) {
    const posting = loadCW10.form;
    const { phone, caseId } = Object.fromEntries(new FormData(posting));
    loadCW10.disabled = true;
    try {
      const result = await api('actions/stage2-mudah-cw10', { phone, caseId, channel: loadCW10.dataset.loadPostingCopy });
      for (const key of ['title', 'description']) {
        const field = posting.elements.namedItem(key);
        if (!field.value.trim()) field.value = result[key].slice(0, field.maxLength);
      }
      refreshMudahPosting(posting);
    } catch (error) { toast(error.message, true); }
    finally { loadCW10.disabled = false; }
    return;
  }
  const listToggle = event.target.closest('[data-chat-list-toggle]');
  const pickedChat = mobileChatListOpen && event.target.closest('.conversation-link');
  if (listToggle || pickedChat) {
    mobileChatListOpen = Boolean(listToggle && !mobileChatListOpen);
    const button = main.querySelector('[data-chat-list-toggle]');
    main.querySelector('.chat-layout').classList.toggle('chat-list-open', mobileChatListOpen);
    button.setAttribute('aria-expanded', String(mobileChatListOpen));
    button.textContent = mobileChatListOpen ? 'Back to chat' : 'Chats';
    const timeline = main.querySelector('.chat-timeline');
    if (!mobileChatListOpen && !route().params.has('before')) timeline.scrollTop = timeline.scrollHeight;
    if (listToggle) return;
  }
  const stage = event.target.closest('[data-buyer-stage]');
  if (stage) { activateBuyerStage(stage); return; }
  if (event.target.closest('[data-stage2-stage1]')) {
    activateBuyerStage(dialog.querySelector('[data-buyer-stage="0"]'));
    return;
  }
  const recheck = event.target.closest('[data-stage2-recheck]');
  if (recheck) {
    recheck.closest('.stage2-listing').querySelector('[data-form="run-stage2"]')?.requestSubmit();
    return;
  }
  const permission = event.target.closest('[data-google-write], [data-google-drive]');
  if (permission) {
    permission.disabled = true;
    try { await redirectToGoogle(permission.hasAttribute('data-google-drive') ? 'staff/drive-permission' : 'staff/contacts-permission'); }
    catch (error) { toast(error.message, true); }
    finally { permission.disabled = false; }
    return;
  }
  const login = event.target.closest('[data-staff-login]');
  const logout = event.target.closest('#staff-logout');
  if (login || logout) {
    const button = login || logout;
    button.disabled = true;
    try {
      if (login) await redirectToGoogle('staff/login');
      else {
        await api('staff/logout', {});
        history.replaceState(null, '', '/');
        location.reload();
      }
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
    return;
  }
  if (event.target.closest('[data-buyer-profile]') && currentChat) { void openBuyer(currentChat.phone); return; }
  const photoExportButton = event.target.closest('[data-export-stage2-photo]');
  if (photoExportButton && currentChat) {
    const messageId = photoExportButton.dataset.exportStage2Photo;
    const message = currentChat.rows.find(row => row.id === messageId);
    const cases = currentChat.cases.filter(item => item.status === 'Active');
    const selected = main.querySelector('.thread-case select[name="caseId"]')?.value;
    const caseId = message?.caseId || selected || (cases.length === 1 ? cases[0].id : '');
    if (!cases.some(item => item.id === caseId)) {
      toast('Select the active Listing in the conversation header before exporting this photo.', true);
      return;
    }
    photoExportButton.disabled = true;
    try {
      const result = await api('actions/stage2-export-chat-photo', { phone: currentChat.phone, caseId, messageId });
      photoExportButton.textContent = 'Exported to Stage 2';
      toast(result.ready ? 'Photo saved in WhatsApp Raw and queued for Stage 2.' :
        'Photo saved in WhatsApp Raw. Stage 2 will use it when the listing is ready.');
    } catch (error) {
      photoExportButton.disabled = false;
      toast(error.message, true);
    }
    return;
  }
  const connect = event.target.closest('[data-google-connect]');
  const disconnect = event.target.closest('[data-google-disconnect]');
  if ((connect || disconnect) && route().name === 'tetapan') {
    const button = connect || disconnect;
    button.disabled = true;
    try {
      if (connect) {
        await redirectToGoogle(staffMode ? 'staff/login' : 'actions/google-start');
      } else {
        await api('actions/google-contacts-disconnect', {});
        await render();
      }
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
    return;
  }
  if (event.target.closest('[data-attach]')) {
    document.querySelector('[data-reply-photos]')?.click();
    return;
  }
  const removePhoto = event.target.closest('[data-remove-photo]');
  if (removePhoto && currentChat) {
    const draft = draftFor(currentChat.phone);
    if (draft.sending) return;
    const [photo] = draft.photos.splice(Number(removePhoto.dataset.removePhoto), 1);
    if (photo) URL.revokeObjectURL(photo.url);
    await render();
    return;
  }
  const quote = event.target.closest('[data-quote]');
  const clearQuote = event.target.closest('[data-clear-quote]');
  if ((quote || clearQuote) && currentChat) {
    const draft = draftFor(currentChat.phone);
    if (draft.sending || draft.photos[0]?.attempt) return;
    draft.replyTo = quote?.dataset.quote || '';
    const mentioned = currentChat.rows.find(message => message.id === draft.replyTo)?.caseId;
    if (mentioned) draft.caseId = mentioned;
    draft.requestId = '';
    if (quote?.closest('dialog')) dialog.close();
    await render();
    document.querySelector('.composer textarea')?.focus();
    return;
  }
  const message = event.target.closest('[data-message]');
  if (message) { void openMessage(message.dataset.message); return; }
  if (event.target.closest('[data-close],[data-close-link]')) { dialog.close(); return; }
  const media = event.target.closest('[data-media]');
  if (media && currentMessage) {
    media.disabled = true;
    try {
      await api('actions/media', { messageId: currentMessage.id, operator });
      toast('Photo saved.');
      await Promise.all([openMessage(currentMessage.id), render()]);
    } catch (error) { toast(error.message, true); }
    finally { media.disabled = false; }
    return;
  }
  if (event.target.closest('[data-copy]') && currentCase?.draft) {
    try { await navigator.clipboard.writeText(currentCase.draft); toast('Draft copied.'); }
    catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('#draft-text'));
      selection.removeAllRanges();
      selection.addRange(range);
      toast('Draft selected. Press Ctrl+C to copy.');
    }
  }
});
dialog.addEventListener('close', () => { dialog.classList.remove('profile-dialog'); messageRequest++; currentMessage = null; });
window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close();
  reopened = undefined;
  void render(true);
});
setInterval(() => {
  const timeline = main.querySelector('.chat-timeline');
  const composing = document.activeElement?.closest('.composer, .thread-case, .conversation-list');
  const submitting = main.querySelector('.composer button[type=submit]:disabled') && !currentChat?.reason;
  if (currentChat && timeline?.clientHeight && !document.hidden && !dialog.open && !composing && !submitting &&
      !route().params.get('before') && timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 40) void render();
}, 12000);
void render();
