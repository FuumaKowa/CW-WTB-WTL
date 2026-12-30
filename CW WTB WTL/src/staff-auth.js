import { createHash, randomBytes } from 'node:crypto';
import { calendarScope, chatContacts, contactsScope, contactsWriteScope, driveScope, exchangeGoogleToken } from './chat-contacts.js';

const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const validCookie = value => /^[a-zA-Z0-9_-]{43}$/.test(value ?? '');
const loginPath = '/api/staff/google/callback';
const sessionSeconds = 12 * 3600;

function cookieValue(header, name) {
  for (const entry of (header ?? '').split(';')) {
    const [key, value] = entry.trim().split('=');
    if (key === name && validCookie(value)) return value;
  }
  return '';
}

function googleIdentity(token, clientId, nonce) {
  // This token comes directly from Google's HTTPS token endpoint, authenticated with the OAuth client secret.
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3 || !parts.every(part => /^[\w-]+$/.test(part))) throw Error('Invalid Google identity');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss) || claims.aud !== clientId ||
      (claims.azp && claims.azp !== clientId) || claims.nonce !== nonce || !Number.isInteger(claims.exp) || claims.exp <= now ||
      !Number.isInteger(claims.iat) || claims.iat > now + 60 || typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(claims.sub) ||
      claims.email_verified !== true || !email || (!/@gmail\.com$|@googlemail\.com$/i.test(email) && !claims.hd))
    throw Error('Google identity could not be verified');
  return { subject: claims.sub, email };
}

export function staffAuth(store, env, port, request = fetch) {
  if (env.NHC_APP_MULTI_USER !== 'YES') return null;
  const configuredUrl = env.NHC_APP_PUBLIC_ORIGIN || 'http://127.0.0.1:' + port;
  const url = URL.parse(configuredUrl);
  if (!url || url.origin !== configuredUrl ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')))
    throw Error('NHC_APP_PUBLIC_ORIGIN must be an HTTPS origin or an HTTP 127.0.0.1 origin for testing');
  const credentials = { id: env.GOOGLE_CLIENT_ID?.trim(), secret: env.GOOGLE_CLIENT_SECRET?.trim() };
  const allow = new Set((env.NHC_STAFF_EMAILS ?? '').split(/[,\s]+/).map(email => email.trim().toLowerCase()).filter(Boolean));
  const autoSaveEmail = env.NHC_AUTO_CONTACT_EMAIL?.trim().toLowerCase() || '';
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(credentials.id ?? '') || !credentials.secret || !allow.size ||
      [...allow].some(email => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)))
    throw Error('Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and NHC_STAFF_EMAILS for staff mode');
  if (autoSaveEmail && !allow.has(autoSaveEmail))
    throw Error('NHC_AUTO_CONTACT_EMAIL must be an approved staff email');

  const redirectUri = url.origin + loginPath;
  const tls = url.protocol === 'https:';
  const prefix = tls ? '__Host-' : '';
  const sessionName = prefix + 'nhc_staff';
  const flowName = prefix + 'nhc_google_flow';
  const cookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${tls ? '; Secure' : ''}`;
  const pending = new Map();
  const clients = new Map();

  function session(header) {
    const raw = cookieValue(header, sessionName);
    if (!raw) return null;
    const key = digest(raw);
    const row = store.get('SELECT subject, email FROM staff_sessions WHERE id_hash = ? AND expires > ?', key, Date.now());
    return row && allow.has(row.email) ? { ...row, key } : null;
  }

  function contacts(account) {
    if (!clients.has(account.subject)) clients.set(account.subject, chatContacts(store, env, request, { subject: account.subject, credentials }));
    return clients.get(account.subject);
  }

  return {
    origin: url.origin, host: url.host, redirectUri, loginPath,
    session, contacts, autoSaveEmail,
    autoSaveAccount() {
      if (!autoSaveEmail) return null;
      const accounts = store.all(`SELECT substr(key, length('staff-google:') + 1) AS subject FROM settings
        WHERE key GLOB 'staff-google:*' AND
        CASE WHEN json_valid(value) THEN json_extract(value, '$.email') = ?
          AND json_extract(value, '$.clientId') = ? ELSE 0 END`, autoSaveEmail, credentials.id);
      if (accounts.length !== 1) return null;
      const { subject } = accounts[0];
      const client = contacts({ subject });
      return client.status().contactsWrite ? { subject, client } : null;
    },
    begin(account, previousCookie, writeContacts = false, writeDrive = false) {
      const now = Date.now();
      pending.delete(cookieValue(previousCookie, flowName));
      for (const [key, flow] of pending) if (flow.expires <= now) pending.delete(key);
      if (pending.size >= 128) throw Error('Too many sign-ins are pending. Try again shortly.');
      const key = random();
      const flow = { state: random(), verifier: random(), nonce: random(), sessionKey: account?.key, writeContacts, writeDrive,
        expires: now + 600000 };
      pending.set(key, flow);
      const scopes = ['openid', 'email', writeContacts ? contactsWriteScope : contactsScope, calendarScope];
      if (writeDrive) scopes.push(driveScope);
      const query = new URLSearchParams({ client_id: credentials.id, redirect_uri: redirectUri, response_type: 'code',
        scope: scopes.join(' '),
        access_type: 'offline', include_granted_scopes: 'true',
        prompt: account ? 'consent select_account' : 'select_account',
        code_challenge: digest(flow.verifier), code_challenge_method: 'S256', state: flow.state, nonce: flow.nonce });
      return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + query, cookie: cookie(flowName, key, 600) };
    },
    async finish(params, header, account) {
      const key = cookieValue(header, flowName);
      const flow = pending.get(key);
      const clearFlow = cookie(flowName, '', 0);
      if (!flow || flow.expires <= Date.now() || flow.sessionKey !== account?.key || params.get('state') !== flow.state)
        return { result: 'expired', cookies: [clearFlow] };
      pending.delete(key);
      if (params.has('error') || !params.get('code')) return { result: 'cancelled', cookies: [clearFlow] };
      try {
        const data = await exchangeGoogleToken(credentials, { grant_type: 'authorization_code', code: params.get('code'),
          redirect_uri: redirectUri, code_verifier: flow.verifier }, request);
        const person = googleIdentity(data.id_token, credentials.id, flow.nonce);
        if (!allow.has(person.email)) return { result: 'denied', cookies: [clearFlow] };
        if (account && (account.subject !== person.subject || session(header)?.key !== account.key))
          return { result: 'different', cookies: [clearFlow] };
        const raw = random();
        store.transaction(() => {
          store.run('DELETE FROM staff_sessions WHERE expires <= ? OR id_hash = ?', Date.now(), account?.key ?? '');
          store.run('INSERT INTO staff_sessions VALUES (?, ?, ?, ?)', digest(raw), person.subject, person.email, Date.now() + sessionSeconds * 1000);
          contacts(person).saveStaffGrant(data, person.email);
        });
        const status = contacts(person).status();
        const result = flow.writeDrive && !status.drive ? 'drive-write-denied' :
          flow.writeContacts && !status.contactsWrite ? 'contacts-write-denied' : 'connected';
        return { result, cookies: [clearFlow, cookie(sessionName, raw, sessionSeconds)] };
      } catch { return { result: 'failed', cookies: [clearFlow] }; }
    },
    logout(account, header) {
      if (account) store.run('DELETE FROM staff_sessions WHERE id_hash = ?', account.key);
      pending.delete(cookieValue(header, flowName));
      return [cookie(sessionName, '', 0), cookie(flowName, '', 0)];
    }
  };
}
