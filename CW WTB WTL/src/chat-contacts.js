import { createHash, randomBytes } from 'node:crypto';
import { phoneOf } from './domain.js';
import { boundedBytes } from './media.js';

export const contactsScope = 'https://www.googleapis.com/auth/contacts.readonly';
export const contactsWriteScope = 'https://www.googleapis.com/auth/contacts';
export const calendarScope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
export const driveScope = 'https://www.googleapis.com/auth/drive';
const sharedSetting = 'chat-google-contacts-refresh';
const clientSetting = 'nhc-google-oauth-client';
const connectionUrl = 'https://people.googleapis.com/v1/people/me/connections';
const contactFields = 'names,phoneNumbers,emailAddresses,organizations';

const primary = items => items?.find(item => item.metadata?.primary) ?? items?.[0];
const canReadContacts = scopes => scopes?.some(scope => scope === contactsScope || scope === contactsWriteScope) ?? false;

function contactDetails(person) {
  if (!/^people\/[A-Za-z0-9_-]+$/.test(person.resourceName ?? '')) return null;
  return {
    id: person.resourceName.slice(7), name: primary(person.names)?.displayName ?? '',
    email: primary(person.emailAddresses)?.value ?? '', company: primary(person.organizations)?.name ?? ''
  };
}

export async function exchangeGoogleToken(credentials, params, request = fetch) {
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ client_id: credentials.id, client_secret: credentials.secret, ...params }),
    redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    if (data.error === 'invalid_grant') throw Object.assign(Error('Your Google connection expired. Reconnect your account.'), { expired: true });
    throw Error('Google could not verify the account connection.');
  }
  return data;
}

export function chatContacts(store, env, request = fetch, staff = null) {
  const setting = staff ? 'staff-google:' + staff.subject : sharedSetting;
  const get = key => store.get('SELECT value FROM settings WHERE key = ?', key)?.value;
  const client = () => {
    if (staff) return staff.credentials;
    const local = get(clientSetting);
    if (local) return JSON.parse(local);
    const id = (env.GOOGLE_CLIENT_ID || env.GOOGLE_CONTACTS_CLIENT_ID)?.trim();
    const secret = (env.GOOGLE_CLIENT_SECRET || env.GOOGLE_CONTACTS_CLIENT_SECRET)?.trim();
    return id && secret ? { id, secret } : null;
  };
  const grant = () => {
    const raw = get(setting);
    if (!raw || !client()) return null;
    if (!raw.startsWith('{')) return { refresh: raw, scopes: [contactsScope], email: '' };
    const saved = JSON.parse(raw);
    return saved.clientId === client().id ? saved : null;
  };
  let pending;
  let access;
  let cached;
  let generation = 0;
  let pendingWrite = Promise.resolve();

  const token = (credentials, params) => exchangeGoogleToken(credentials, params, request);

  async function accessToken() {
    if (access?.expires > Date.now()) return access.value;
    const current = grant();
    const credentials = client();
    if (!credentials || !current) throw Error('Connect your Google account first');
    const previous = get(setting);
    let result;
    try { result = await token(credentials, { grant_type: 'refresh_token', refresh_token: current.refresh }); }
    catch (error) {
      if (error.expired) store.run('DELETE FROM settings WHERE key = ? AND value = ?', setting, previous);
      throw error;
    }
    if (get(setting) !== previous) throw Error('The Google connection changed. Refresh the application.');
    access = { value: result.access_token, expires: Date.now() + (Number(result.expires_in) || 300) * 1000 - 30000 };
    return access.value;
  }

  function clearConnection() {
    generation++;
    pending = access = cached = undefined;
    store.run('DELETE FROM settings WHERE key = ?', setting);
  }

  async function accountEmail(bearer) {
    try {
      const response = await request('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: 'Bearer ' + bearer }, redirect: 'error', signal: AbortSignal.timeout(6000)
      });
      if (!response.ok) return '';
      const result = await response.json();
      return result.email_verified === true && typeof result.email === 'string' ? result.email : '';
    } catch { return ''; }
  }

  async function contactIndex() {
    const bearer = await accessToken();
    const byPhone = new Map();
    const seen = new Set();
    const params = new URLSearchParams({
      personFields: contactFields, sources: 'READ_SOURCE_TYPE_CONTACT', pageSize: '1000'
    });
    do {
      const response = await request(connectionUrl + '?' + params, {
        headers: { Authorization: 'Bearer ' + bearer }, redirect: 'error', signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) {
        if (response.status === 401) access = undefined;
        throw Error('Unable to read Google Contacts (HTTP ' + response.status + ').');
      }
      const page = await response.json();
      for (const person of page.connections ?? []) {
        const contact = contactDetails(person);
        if (!contact) continue;
        const phones = new Set(person.phoneNumbers?.map(number => phoneOf(number.canonicalForm) ?? phoneOf(number.value)) ?? []);
        for (const phone of phones) {
          if (!phone) continue;
          if (!byPhone.has(phone)) byPhone.set(phone, new Map());
          byPhone.get(phone).set(contact.id, contact);
        }
      }
      if (!page.nextPageToken) return byPhone;
      if (seen.has(page.nextPageToken)) throw Error('Google returned the same contacts page again.');
      seen.add(page.nextPageToken);
      params.set('pageToken', page.nextPageToken);
    } while (true);
  }

  const canWrite = () => staff && grant()?.scopes.includes(contactsWriteScope);

  function queueContactWrite(write) {
    const version = generation;
    const result = pendingWrite.then(() => write(version));
    pendingWrite = result.catch(() => {});
    return result;
  }

  async function createContact(phone, name, version, stillAllowed) {
    if (version !== generation || !canWrite()) throw Error('Authorize saving to Google Contacts first.');
    const matches = [...((await contactIndex()).get(phone)?.values() ?? [])];
    if (version !== generation || !canWrite()) throw Error('The Google connection changed. Reopen the profile.');
    if (matches.length) return { state: 'existing', matches };

    const bearer = await accessToken();
    if (version !== generation || !canWrite()) throw Error('The Google connection changed. Reopen the profile.');
    if (!stillAllowed()) throw Error('Owner consent or contact details changed before the save.');
    const key = setting + ':contact-create:' + phone;
    const now = Date.now();
    const attempt = String(now + 10 * 60 * 1000);
    const previous = store.run(`INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE CAST(settings.value AS INTEGER) <= ?`, key, attempt, now);
    const uncertain = () => Object.assign(Error('Google has not confirmed the save. Check the number in Google Contacts before trying again.'),
      { contactSaveUncertain: true });
    if (!previous.changes) throw uncertain();

    let response;
    try {
      response = await request('https://people.googleapis.com/v1/people:createContact?' + new URLSearchParams({ personFields: contactFields }), {
        method: 'POST', headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: [{ givenName: name }], phoneNumbers: [{ value: '+' + phone, type: 'mobile' }] }),
        redirect: 'error', signal: AbortSignal.timeout(15000)
      });
    } catch { throw uncertain(); }
    if (!response.ok) {
      if (response.status >= 500 || response.status === 408) throw uncertain();
      store.run('DELETE FROM settings WHERE key = ? AND value = ?', key, attempt);
      if (response.status === 401) access = undefined;
      throw Error('Google Contacts rejected the save (HTTP ' + response.status + ').');
    }
    const saved = await response.json().then(contactDetails).catch(() => null);
    if (!saved) throw uncertain();
    cached = undefined;
    return { state: 'created', matches: [{ ...saved, name: saved.name || name }] };
  }

  async function renameContact(phone, id, previousName, name, version) {
    if (version !== generation || !canWrite()) throw Error('Authorize saving to Google Contacts first.');
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw Error('Select a valid Google contact.');
    const bearer = await accessToken();
    const headers = { Authorization: 'Bearer ' + bearer };
    const resourceName = 'people/' + id;
    const url = 'https://people.googleapis.com/v1/' + resourceName;
    const current = await request(url + '?' + new URLSearchParams({
      personFields: contactFields + ',metadata', sources: 'READ_SOURCE_TYPE_CONTACT'
    }), { headers, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!current.ok) throw Error('Unable to read the selected Google contact (HTTP ' + current.status + ').');
    const person = await current.json();
    const source = person.metadata?.sources?.find(item => item.type === 'CONTACT' && item.etag);
    if (person.resourceName !== resourceName || !source || !person.phoneNumbers?.some(number =>
      (phoneOf(number.canonicalForm) ?? phoneOf(number.value)) === phone))
      throw Error('The selected Google contact no longer matches this WhatsApp number. Reopen the buyer profile.');
    const currentName = contactDetails(person).name;
    if (currentName === name) {
      cached = undefined;
      return;
    }
    if (currentName !== previousName) throw Error('The contact name changed in Google Contacts. Reopen the buyer profile.');
    if (version !== generation || !canWrite()) throw Error('The Google connection changed. Reopen the profile.');
    try {
      const response = await request(url + ':updateContact?' + new URLSearchParams({
        updatePersonFields: 'names', personFields: contactFields
      }), { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, redirect: 'error',
        signal: AbortSignal.timeout(10000), body: JSON.stringify({ resourceName, metadata: { sources: [source] },
          names: [{ givenName: name }] }) });
      if (!response.ok) throw Error('Google Contacts rejected the edit (HTTP ' + response.status + '). Reopen the buyer profile before retrying.');
    } finally { cached = undefined; }
  }

  return {
    state: () => !client() ? 'unconfigured' : canReadContacts(grant()?.scopes) ? 'connected' : 'disconnected',
    status() {
      const saved = grant();
      return { configured: Boolean(client()), email: saved?.email ?? '',
        contacts: canReadContacts(saved?.scopes), calendar: saved?.scopes.includes(calendarScope) ?? false,
        ...(staff ? { contactsWrite: saved?.scopes.includes(contactsWriteScope) ?? false,
          drive: saved?.scopes.includes(driveScope) ?? false } : {}) };
    },
    saveStaffGrant(data, email) {
      if (!staff) throw Error('Staff connections require a verified account');
      const authorized = data.scope?.split(' ').filter(scope =>
        [contactsScope, contactsWriteScope, calendarScope, driveScope].includes(scope)) ?? [];
      const previous = grant();
      const refresh = data.refresh_token || (authorized.every(scope => previous?.scopes.includes(scope)) && previous?.refresh);
      if (!authorized.length || !refresh) return;
      const scopes = data.refresh_token ? authorized : previous.scopes;
      generation++;
      store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', setting,
        JSON.stringify({ refresh, clientId: client().id, scopes, email }));
      access = scopes.every(scope => authorized.includes(scope)) ?
        { value: data.access_token, expires: Date.now() + (Number(data.expires_in) || 300) * 1000 - 30000 } : undefined;
      cached = undefined;
    },
    configure(id, secret) {
      if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id) || !secret || /\s/.test(secret))
        throw Error('Enter the Client ID and Client Secret for a Google OAuth Web application client.');
      const old = client();
      if (old?.id === id && old.secret === secret) return;
      store.transaction(() => {
        store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', clientSetting, JSON.stringify({ id, secret }));
        clearConnection();
      });
    },
    start(phone, redirectUri) {
      const credentials = client();
      if (!credentials) throw Error('Google OAuth is not configured');
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      pending = { state, verifier, phone, redirectUri, credentials, expires: Date.now() + 600000 };
      const scope = phone ? contactsScope : ['openid', 'email', contactsScope, calendarScope].join(' ');
      const params = new URLSearchParams({ client_id: credentials.id, redirect_uri: redirectUri, response_type: 'code',
        scope, state, access_type: 'offline', prompt: 'consent select_account', code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url') });
      return 'https://accounts.google.com/o/oauth2/v2/auth?' + params;
    },
    async finish(params) {
      const flow = pending;
      if (!flow || flow.state !== params.get('state') || flow.expires < Date.now()) throw Error('The Google Contacts request expired or is invalid');
      pending = undefined;
      if (params.has('error') || !params.get('code')) return { phone: flow.phone, result: 'cancelled' };
      const version = ++generation;
      try {
        const data = await token(flow.credentials, { grant_type: 'authorization_code', code: params.get('code'), redirect_uri: flow.redirectUri, code_verifier: flow.verifier });
        const scopes = data.scope?.split(' ').filter(scope => [contactsScope, calendarScope].includes(scope)) ?? [];
        if (!data.refresh_token || !scopes.length || (flow.phone && !scopes.includes(contactsScope))) throw Error('Google access was not authorized');
        const email = flow.phone ? '' : await accountEmail(data.access_token);
        if (version !== generation) throw Error('The Google connection changed');
        store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', setting,
          JSON.stringify({ refresh: data.refresh_token, clientId: flow.credentials.id, scopes, email }));
        access = { value: data.access_token, expires: Date.now() + (Number(data.expires_in) || 300) * 1000 - 30000 };
        cached = undefined;
        return { phone: flow.phone, result: 'connected' };
      } catch { return { phone: flow.phone, result: 'failed' }; }
    },
    disconnect: clearConnection,
    create(phone, name, stillAllowed = () => true) {
      return queueContactWrite(version => createContact(phone, name, version, stillAllowed));
    },
    rename(phone, id, previousName, name) {
      return queueContactWrite(version => renameContact(phone, id, previousName, name, version));
    },
    async match(phone) {
      if (!canReadContacts(grant()?.scopes)) return [];
      const version = generation;
      if (!cached || cached.until <= Date.now()) {
        const refresh = contactIndex();
        const entry = { refresh, until: Date.now() + 60000 };
        cached = entry;
        refresh.catch(() => { if (cached === entry) cached = undefined; });
      }
      const index = await cached.refresh;
      if (version !== generation) throw Error('The Google connection changed. Reopen the profile.');
      return [...(index.get(phone)?.values() ?? [])];
    },
    async driveRequest(url, { method = 'GET', data, body, type = 'application/json', binary = false } = {}) {
      const endpoint = URL.parse(url);
      if (!staff || endpoint?.origin !== 'https://www.googleapis.com' ||
          !/^\/(?:upload\/)?drive\/v3\/files(?:\/|$)/.test(endpoint.pathname) ||
          !grant()?.scopes.includes(driveScope)) throw Error('Authorize Google Drive archiving in Settings.');
      const version = generation;
      const bearer = await accessToken();
      if (version !== generation) throw Error('The Google connection changed.');
      const response = await request(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': type },
        body: data === undefined ? body : JSON.stringify(data)
      });
      if (!response.ok) {
        if (response.status === 401) access = undefined;
        throw Object.assign(Error('Google Drive returned HTTP ' + response.status + '.'), { status: response.status });
      }
      return binary ? boundedBytes(response, 20 * 1024 * 1024) : response.json();
    },
    async agenda(now = new Date()) {
      if (!grant()?.scopes.includes(calendarScope)) throw Error('Authorize access to Google Calendar first');
      const version = generation;
      const bearer = await accessToken();
      const query = new URLSearchParams({ timeMin: now.toISOString(), timeMax: new Date(now.getTime() + 7 * 86400000).toISOString(),
        singleEvents: 'true', orderBy: 'startTime', maxResults: '12', timeZone: 'Asia/Kuala_Lumpur',
        fields: 'items(summary,start,htmlLink),nextPageToken' });
      const response = await request('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + query, {
        headers: { Authorization: 'Bearer ' + bearer }, redirect: 'error', signal: AbortSignal.timeout(15000)
      });
      if (version !== generation) throw Error('The Google connection changed. Refresh Settings.');
      if (!response.ok) {
        if (response.status === 401) access = undefined;
        throw Error('Unable to read Google Calendar (HTTP ' + response.status + ').');
      }
      const page = await response.json();
      return { events: (page.items ?? []).map(event => ({ title: event.summary, start: event.start?.dateTime ?? event.start?.date,
        allDay: Boolean(event.start?.date), link: event.htmlLink })), more: Boolean(page.nextPageToken) };
    }
  };
}
