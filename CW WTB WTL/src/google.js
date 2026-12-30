import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { localRaw, phoneOf, present } from './domain.js';
import { mudahGalleryImageKey } from './mudah-url.js';
import { stage2ImageFormat } from './stage2-image-formats.js';

const drive = 'https://www.googleapis.com/drive/v3';
const people = 'https://people.googleapis.com/v1';
const folderType = 'application/vnd.google-apps.folder';
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]+$/.test(value);
const hex = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const fileFields = 'id,name,parents,mimeType,webViewLink,md5Checksum,appProperties,trashed,size';

export function googleClient(options, env, fetcher = fetch) {
  const production = options.mode === 'production';
  const token = production ? env.GOOGLE_READ_ACCESS_TOKEN : env.GOOGLE_ACCESS_TOKEN;
  if (production && !token) throw Error('Tetapkan GOOGLE_READ_ACCESS_TOKEN untuk semakan Sheet produksi');
  if (!production && (options.mode !== 'sandbox' || !token)) throw Error('Google memerlukan mod sandbox dan token ujian');
  return async (url, { method = 'GET', data, body, type = 'application/json' } = {}) => {
    if (production && (method !== 'GET' || URL.parse(url)?.origin !== 'https://sheets.googleapis.com'))
      throw Error('Akses Google produksi buat masa ini hanya untuk membaca Google Sheets');
    const response = await fetcher(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': type },
      body: data === undefined ? body : JSON.stringify(data)
    });
    if (!response.ok) {
      const error = Error('Google API menjawab HTTP ' + response.status);
      error.status = response.status;
      throw error;
    }
    return response.json();
  };
}

async function pages(get, url, field, query) {
  const result = [];
  const seen = new Set();
  let token;
  do {
    const params = new URLSearchParams(query);
    if (token) params.set('pageToken', token);
    const page = await get(url + '?' + params);
    result.push(...(page[field] ?? []));
    token = page.nextPageToken;
    if (token && seen.has(token)) throw Error('Google API mengulang token halaman');
    seen.add(token);
  } while (token);
  return result;
}

const saveSetting = (store, key, value) => store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, value);
const readSetting = (store, key) => store.get('SELECT value FROM settings WHERE key = ?', key)?.value;

export async function syncContact(store, id, operator, get, env) {
  if (store.mode !== 'sandbox') throw Error('Contacts memerlukan stor sandbox');
  const account = await get('https://openidconnect.googleapis.com/v1/userinfo');
  if (!present(env.GOOGLE_TEST_CONTACT_ACCOUNT) || account.email_verified !== true ||
      normalize(account.email) !== normalize(env.GOOGLE_TEST_CONTACT_ACCOUNT))
    throw Error('Token tidak sepadan dengan akaun Contacts ujian');
  const { contact, review } = store.view(id);
  if (!contact || review.status !== 'Active' || !present(operator)) throw Error('Pendaftaran kes aktif diperlukan');
  const all = await pages(get, people + '/people/me/connections', 'connections', {
    personFields: 'names,phoneNumbers', sources: 'READ_SOURCE_TYPE_CONTACT', pageSize: '1000'
  });
  const matches = all.filter(person => person.phoneNumbers?.some(number =>
    phoneOf(number.canonicalForm ?? number.value) === contact.phone));
  if (matches.length > 1) throw Error('Beberapa Google Contacts mempunyai nombor sama');
  let [remote] = matches;
  const key = 'contact-pending:' + contact.id;
  if (remote) {
    const currentName = remote.names?.find(name => name.metadata?.primary)?.displayName ?? remote.names?.[0]?.displayName;
    if ((contact.external_id && contact.external_id !== remote.resourceName) ||
        ![contact.name, contact.owner].some(name => normalize(name) === normalize(currentName)))
      throw Error('Contact sedia ada memerlukan padanan nama atau ID yang disahkan');
    // The shared local contact name is also the folder key. Resolve mismatches through an approved legacy import.
    if (normalize(currentName) !== normalize(contact.name)) throw Error('Import nama Google Contacts sedia ada sebelum meneruskan');
  } else {
    if (contact.external_id || !store.run('INSERT OR IGNORE INTO settings VALUES (?, ?)', key, account.email).changes)
      throw Error('Penciptaan terdahulu belum disahkan. Semak Contacts secara manual sebelum cuba lagi');
    if (store.view(id).review.status !== 'Active') throw Error('Kes tidak lagi aktif');
    remote = await get(people + '/people:createContact?personFields=names,phoneNumbers', {
      method: 'POST', data: {
        names: [{ givenName: contact.name }], phoneNumbers: [{ value: '+' + contact.phone }]
      }
    });
  }
  if (!/^people\/[a-zA-Z0-9_-]+$/.test(remote.resourceName ?? '')) throw Error('Google tidak mengembalikan ID contact');
  store.transaction(() => {
    store.audit(id, operator, 'google-contact', { resourceName: remote.resourceName });
    store.run('UPDATE contacts SET external_id = ? WHERE id = ?', remote.resourceName, contact.id);
    saveSetting(store, 'contact-verified:' + contact.id, remote.resourceName);
    store.run('DELETE FROM settings WHERE key = ?', key);
  });
  return remote.resourceName;
}

const escapeQuery = input => input.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const folderId = url => URL.parse(url)?.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]+)\/?$/)?.[1];

async function getFile(get, id) {
  return get(drive + '/files/' + id + '?' + new URLSearchParams({ fields: fileFields, supportsAllDrives: 'true' }));
}

async function children(get, parent, query = '') {
  return pages(get, drive + '/files', 'files', {
    q: "trashed = false and '" + parent + "' in parents" + query,
    fields: 'nextPageToken,files(' + fileFields + ')', pageSize: '1000',
    supportsAllDrives: 'true', includeItemsFromAllDrives: 'true'
  });
}

async function writeDriveFile(get, metadata, bytes, fileId) {
  const query = new URLSearchParams({ fields: fileFields, supportsAllDrives: 'true' });
  if (!bytes) return get(drive + '/files?' + query, { method: 'POST', data: metadata });
  const boundary = 'nhc_' + randomUUID();
  const body = Buffer.concat([
    Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) + '\r\n--' + boundary + '\r\nContent-Type: ' + metadata.mimeType + '\r\n\r\n'),
    bytes, Buffer.from('\r\n--' + boundary + '--\r\n')
  ]);
  query.set('uploadType', 'multipart');
  return get('https://www.googleapis.com/upload/drive/v3/files' + (fileId ? '/' + fileId : '') + '?' + query, {
    method: fileId ? 'PATCH' : 'POST', type: 'multipart/related; boundary=' + boundary, body
  });
}

async function createWithId(store, get, key, metadata, bytes) {
  let id = readSetting(store, key);
  if (!id) {
    const { ids } = await get(drive + '/files/generateIds?count=1&space=drive&type=files');
    if (!validId(ids?.[0])) throw Error('Drive tidak mengembalikan ID yang sah');
    store.run('INSERT OR IGNORE INTO settings VALUES (?, ?)', key, ids[0]);
    id = readSetting(store, key);
  }
  try {
    return await writeDriveFile(get, { ...metadata, id }, bytes);
  } catch (error) {
    if (error.status !== 409) throw error;
    const existing = await getFile(get, id);
    if (existing.trashed || !existing.parents?.includes(metadata.parents[0]) ||
        existing.name !== metadata.name || existing.mimeType !== metadata.mimeType ||
        (bytes && existing.md5Checksum !== hex('md5', bytes))) throw Error('Konflik ID Drive');
    return existing;
  }
}

async function chooseFolder(store, get, parent, name, clientId) {
  const match = await children(get, parent, " and mimeType = '" + folderType + "'" +
    (clientId ? '' : " and name = '" + escapeQuery(name) + "'"));
  const candidates = match.filter(file => clientId ? file.name.startsWith(clientId + ' - ') : file.name === name);
  if (candidates.length > 1 || (candidates[0] && candidates[0].name !== name))
    throw Error('Padanan folder Drive lama memerlukan pautan salinan yang disahkan');
  return candidates[0] ?? createWithId(store, get, 'drive-folder:' + parent + ':' + name, {
    name, mimeType: folderType, parents: [parent]
  });
}

async function chooseClientArchiveFolder(store, get, parent, { id, name: previousName }) {
  const suffix = ' - ' + id;
  const description = previousName.endsWith(suffix) ? previousName.slice(0, -suffix.length) : previousName;
  const name = id + ' - ' + description;
  const matches = await children(get, parent, " and mimeType = '" + folderType +
    "' and (name = '" + escapeQuery(name) + "' or name = '" + escapeQuery(previousName) + "')");
  if (matches.length > 1) throw Error('Multiple Drive folders match this client.');
  const [current] = matches;
  if (!current) return createWithId(store, get, 'drive-folder:' + parent + ':' + name, {
    name, mimeType: folderType, parents: [parent]
  });
  if (current.name === name) return current;
  const query = new URLSearchParams({ fields: fileFields, supportsAllDrives: 'true' });
  return get(drive + '/files/' + current.id + '?' + query, { method: 'PATCH', data: { name } });
}

async function clientArchiveFolder(store, get, rootId, contact) {
  if (!validId(rootId)) throw Error('Configure the automation folder in Google Drive.');
  const parent = await getFile(get, rootId);
  if (parent.trashed || parent.mimeType !== folderType || (rootId !== 'root' && parent.name !== 'automation'))
    throw Error('The configured Drive folder must be named automation.');
  let root = parent;
  if (rootId === 'root') {
    const rootKey = 'drive-folder:' + parent.id + ':automation';
    const savedId = readSetting(store, rootKey);
    // Keep using the same Drive folder if its owner renames it.
    root = savedId ? await getFile(get, savedId) : await chooseFolder(store, get, parent.id, 'automation');
    if (root.trashed || root.mimeType !== folderType || !root.parents?.includes(parent.id))
      throw Error('The saved automation folder is no longer in My Drive.');
    if (!savedId) store.run('INSERT OR IGNORE INTO settings VALUES (?, ?)', rootKey, root.id);
  }
  return chooseClientArchiveFolder(store, get, root.id, contact);
}

export async function openRawArchive(store, get, rootId, contact) {
  const client = await clientArchiveFolder(store, get, rootId, contact);
  const raw = await chooseFolder(store, get, client.id, 'raw');
  return archiveFolder(store, get, raw);
}

export async function writeClientSummary(store, get, rootId, contact, bytes) {
  const client = await clientArchiveFolder(store, get, rootId, contact);
  const archive = await archiveFolder(store, get, client);
  const file = await archive.writeText('Client Summary.txt', 'client-summary', bytes);
  return file.webViewLink ?? 'https://drive.google.com/file/d/' + file.id + '/view';
}

async function ownerRawFiles(get, rawLink) {
  const url = URL.parse(rawLink);
  const id = url?.origin === 'https://drive.google.com' ? folderId(rawLink) : null;
  if (!id || url.username || url.password) throw Error('Invalid raw folder link.');
  const root = await getFile(get, id);
  if (root.trashed || root.mimeType !== folderType) return { files: [], folders: [] };
  const top = await children(get, root.id);
  const folders = top.filter(item => item.mimeType === folderType &&
    ['Whatsapp Raw', 'Raw Mudah Photos'].includes(item.name));
  const nested = await Promise.all(folders.map(item => children(get, item.id)));
  return { folders, files: [...top, ...nested.flat()].filter(file => !file.trashed && file.size !== '0') };
}

export async function verifyOwnerRawFiles(get, rawLink, hasMudahDetails) {
  const { folders, files } = await ownerRawFiles(get, rawLink);
  return {
    details: files.some(file => {
      if (!['text/plain', 'application/vnd.google-apps.document'].includes(file.mimeType) || file.name === 'Client Summary.txt') return false;
      if (file.name === 'Raw Mudah Details.txt') return hasMudahDetails;
      if (file.name.startsWith('owner-details-')) {
        // Older archives wrote placeholders in raw. Current WhatsApp notes are filed in Whatsapp Raw.
        return folders.some(folder => folder.name === 'Whatsapp Raw' && file.parents?.includes(folder.id));
      }
      return true;
    }),
    photos: files.some(file => file.mimeType?.startsWith('image/'))
  };
}

export async function stage2ChatDraftFiles(get, rawLink, caseKey, allowMudah, galleryKeys = new Set()) {
  const { folders, files } = await ownerRawFiles(get, rawLink);
  const whatsapp = new Set(folders.filter(folder => folder.name === 'Whatsapp Raw').map(folder => folder.id));
  const mudah = new Set(folders.filter(folder => folder.name === 'Raw Mudah Photos').map(folder => folder.id));
  const inFolder = (file, ids) => file.parents?.some(parent => ids.has(parent));
  const listingId = caseKey.startsWith('mudah:') ? caseKey.slice(6) : '';
  const detailKey = listingId || 'whatsapp-' + caseKey;
  const photos = [];
  const unmatchedMudah = [];
  for (const file of files) {
    if (!file.md5Checksum || !stage2ImageFormat(file.mimeType)) continue;
    if (inFolder(file, whatsapp)) photos.push(file);
    else if (allowMudah && listingId && inFolder(file, mudah)) {
      const key = mudahGalleryImageKey(file.name);
      if (file.name.startsWith('mudah-' + listingId + '-') || (key && galleryKeys.has(key))) photos.push(file);
      else if (key) unmatchedMudah.push(key);
    }
  }
  const details = files.filter(file => file.mimeType === 'text/plain' &&
    ((inFolder(file, whatsapp) && file.name.startsWith('owner-details-' + detailKey + '-')) ||
      (listingId && file.name === 'Raw Mudah Details.txt' && file.parents?.includes(folderId(rawLink)))));
  photos.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { details, photos, unmatchedMudah };
}

export async function openStage2Archive(store, get, rootId, contact) {
  const client = await clientArchiveFolder(store, get, rootId, contact);
  return archiveFolder(store, get, await chooseFolder(store, get, client.id, 'Stage 2'));
}

export function readDrivePhoto(get, id) {
  if (!validId(id)) throw Error('Invalid Drive photo ID.');
  return get(drive + '/files/' + id + '?alt=media&supportsAllDrives=true', { binary: true });
}

export async function verifyStage2DriveFile(get, asset, mimeType) {
  if (!asset || !validId(asset.fileId)) throw Error('A required Stage 2 file is missing from the output register.');
  const file = await getFile(get, asset.fileId);
  const size = Number(file?.size ?? asset.size);
  if (!file || file.trashed || file.name !== asset.name || file.mimeType !== mimeType ||
      !/^[a-f\d]{32}$/i.test(file.md5Checksum ?? '') || size === 0 ||
      (asset.md5 && file.md5Checksum !== asset.md5) ||
      (Number.isFinite(size) && Number.isFinite(asset.size) && size !== asset.size)) {
    throw Error('Drive verification failed for ' + asset.name + '.');
  }
  return file;
}

async function archiveFolder(store, get, raw, existing) {
  existing ??= await children(get, raw.id);
  return {
    link: raw.webViewLink ?? 'https://drive.google.com/drive/folders/' + raw.id,
    async groupStage2Media(kind, caseId, assets, workFolderLink) {
      const photo = kind === 'Photo';
      if ((!photo && kind !== 'Poster') || !assets.length) throw Error('Expected Stage 2 photos or a final poster.');
      const mimeType = photo ? 'image/jpeg' : 'image/png';
      const pattern = photo ? /^(Photo )\d+ - .+ - (V[1-9]\d*)\.jpg$/ : /^(.+_Poster_)(V[1-9]\d*)\.png$/;
      const current = await Promise.all(assets.map(asset => verifyStage2DriveFile(get, asset, mimeType)));
      const expected = pattern.exec(current[0].name);
      if (!expected || current.some(file => pattern.exec(file.name)?.[1] !== expected[1]))
        throw Error('The current Stage 2 filenames must identify their versions.');
      const parent = await chooseFolder(store, get, raw.id, kind);
      const rootFiles = await children(get, parent.id);
      const versionFolders = new Map(rootFiles.filter(file => file.mimeType === folderType && /^V[1-9]\d*$/.test(file.name))
        .map(file => [file.name, file]));
      const oldFolders = existing.filter(file => file.name === kind + ' Versions' && file.mimeType === folderType);
      if (oldFolders.length > 1) throw Error('Multiple older version folders need to be reviewed.');
      const [old] = oldFolders;
      const oldFiles = old ? await children(get, old.id) : [];
      const allowedParents = new Set([parent.id, old?.id, folderId(workFolderLink), ...Array.from(versionFolders.values(), file => file.id)].filter(Boolean));
      const files = new Map([...rootFiles, ...oldFiles].filter(file => file.mimeType === mimeType &&
        pattern.exec(file.name)?.[1] === expected[1] && file.appProperties?.nhcArchive === 'stage2-photo' &&
        (!file.appProperties.nhcCaseId || file.appProperties.nhcCaseId === caseId)).map(file => [file.id, file]));
      for (const file of current) files.set(file.id, file);
      const destinations = new Map();
      let moved = 0;
      for (const file of files.values()) {
        const [, , version] = pattern.exec(file.name);
        if (!destinations.has(version)) {
          const destination = await chooseFolder(store, get, parent.id, version);
          destinations.set(version, { destination, files: await children(get, destination.id) });
        }
        const { destination, files: placed } = destinations.get(version);
        if (file.parents?.includes(destination.id)) continue;
        const source = file.parents?.find(id => allowedParents.has(id));
        if (!source || placed.some(other => other.id !== file.id && other.name === file.name))
          throw Error('Verify the source folder and filename for ' + file.name + '.');
        const query = new URLSearchParams({ addParents: destination.id, removeParents: source, fields: fileFields, supportsAllDrives: 'true' });
        const result = await get(drive + '/files/' + file.id + '?' + query, { method: 'PATCH', data: {} });
        if (!result.parents?.includes(destination.id) || result.parents.includes(source) || result.md5Checksum !== file.md5Checksum)
          throw Error('Drive could not verify the move for ' + file.name + '.');
        placed.push(result);
        moved++;
      }
      if (old && !(await children(get, old.id)).length) {
        const query = new URLSearchParams({ fields: 'id,trashed', supportsAllDrives: 'true' });
        const archived = await get(drive + '/files/' + old.id + '?' + query, { method: 'PATCH', data: { trashed: true } });
        if (!archived.trashed) throw Error('Drive could not retire the empty version folder.');
      }
      return { folder: parent.webViewLink ?? 'https://drive.google.com/drive/folders/' + parent.id, moved };
    },
    async subfolder(name, moveMatching) {
      const folder = await chooseFolder(store, get, raw.id, name);
      const contents = await children(get, folder.id);
      if (moveMatching) {
        const move = new URLSearchParams({ addParents: folder.id, removeParents: raw.id,
          fields: fileFields, supportsAllDrives: 'true' });
        for (const file of existing.filter(moveMatching)) {
          if (contents.some(other => file.md5Checksum && file.md5Checksum === other.md5Checksum)) continue;
          contents.push(await get(drive + '/files/' + file.id + '?' + move, { method: 'PATCH', data: {} }));
        }
      }
      return archiveFolder(store, get, folder, contents);
    },
    async stage2Intake(caseId, previousLink) {
      const folder = await chooseFolder(store, get, raw.id, 'Stage 2 Intake');
      const contents = await children(get, folder.id);
      const name = 'Stage2 Intake.txt';
      const kind = 'stage2-intake';
      const matches = contents.filter(file => file.name === name);
      if (!matches.length && previousLink) {
        const old = existing.find(file => file.name === 'Stage 2 Intake.txt' &&
          file.appProperties?.nhcArchive === kind &&
          (file.webViewLink ?? 'https://drive.google.com/file/d/' + file.id + '/view') === previousLink);
        if (old) {
          const query = new URLSearchParams({ addParents: folder.id, removeParents: raw.id,
            fields: fileFields, supportsAllDrives: 'true' });
          contents.push(await get(drive + '/files/' + old.id + '?' + query, { method: 'PATCH',
            data: { name, appProperties: { ...old.appProperties, nhcCaseId: caseId } } }));
        }
      }
      const intake = await archiveFolder(store, get, folder, contents);
      return {
        write: bytes => intake.writeText(name, kind, bytes, { nhcCaseId: caseId }),
        writeExpressJob: bytes => intake.writeText('Stage2 Express Job.txt', 'stage2-express-job', bytes, { nhcCaseId: caseId })
      };
    },
    writeText(name, kind, bytes, properties = {}) {
      return this.writeManagedFile(name, kind, 'text/plain', bytes, properties);
    },
    async writeManagedFile(name, kind, mimeType, bytes, properties = {}) {
      const matches = existing.filter(file => file.name === name);
      const [current] = matches;
      if (matches.length > 1 || (current && (current.mimeType !== mimeType || current.appProperties?.nhcArchive !== kind ||
          Object.entries(properties).some(([key, value]) => current.appProperties?.[key] !== value))))
        throw Error('An existing ' + name + ' file needs to be reviewed.');
      if (current?.md5Checksum === hex('md5', bytes)) return current;
      const metadata = { name, mimeType, appProperties: { nhcArchive: kind, ...properties } };
      if (current) {
        const updated = await writeDriveFile(get, metadata, bytes, current.id);
        existing[existing.indexOf(current)] = updated;
        return updated;
      }
      const created = await createWithId(store, get, 'drive-' + kind + ':' + raw.id, { ...metadata, parents: [raw.id] }, bytes);
      existing.push(created);
      return created;
    },
    async put(name, mimeType, bytes, properties = {}) {
      const md5 = hex('md5', bytes);
      if (existing.some(file => file.md5Checksum === md5)) return;
      const sha = hex('sha256', bytes);
      existing.push(await createWithId(store, get, 'drive-file:' + raw.id + ':' + sha, {
        name, mimeType, parents: [raw.id], appProperties: { nhcSha256: sha, ...properties }
      }, bytes));
    },
    async putVersionedPhoto(name, mimeType, bytes, properties = {}) {
      const matches = existing.filter(file => file.name === name);
      if (matches.length === 1 && matches[0].md5Checksum === hex('md5', bytes)) return matches[0];
      if (matches.length) throw Error('The edited photo already exists with a different checksum.');
      const file = await createWithId(store, get, 'drive-stage2-photo:' + raw.id + ':' + name, {
        name, mimeType, parents: [raw.id], appProperties: { nhcArchive: 'stage2-photo', ...properties }
      }, bytes);
      existing.push(file);
      return file;
    }
  };
}

export async function syncDrive(store, id, operator, get, env) {
  if (store.mode !== 'sandbox') throw Error('Drive memerlukan stor sandbox');
  const rootId = env.GOOGLE_COPY_AUTOMATION_FOLDER_ID;
  if (!validId(rootId)) throw Error('Nyatakan ID folder automation salinan');
  const item = store.view(id);
  if (!item.contactVerified || item.review.status !== 'Active' || !present(operator))
    throw Error('Sahkan Google Contact bagi kes aktif dahulu');
  const root = await getFile(get, rootId);
  if (root.trashed || root.mimeType !== folderType) throw Error('Folder salinan tidak sah');
  let raw;
  if (item.raw.startsWith('https:')) {
    const suppliedId = folderId(item.raw);
    if (!suppliedId) throw Error('Pautan raw mesti menggunakan format folder Drive');
    raw = await getFile(get, suppliedId);
    const parent = raw.parents?.length === 1 ? await getFile(get, raw.parents[0]) : null;
    if (raw.trashed || raw.mimeType !== folderType || !parent || parent.trashed ||
        !parent.parents?.includes(rootId))
      throw Error('Folder raw lama mesti berada dalam folder automation salinan');
  } else {
    const label = localRaw(item.contact).split('/')[1];
    const client = await chooseFolder(store, get, rootId, label, item.contact.id);
    raw = await chooseFolder(store, get, client.id, 'raw');
  }
  const files = {};
  const existing = await children(get, raw.id);
  for (const asset of item.assets) {
    if (files[asset.hash]) continue;
    if (store.view(id).review.status !== 'Active') throw Error('Kes tidak lagi aktif');
    const bytes = readFileSync(asset.data.path);
    if (hex('sha256', bytes) !== asset.hash) throw Error('Fail setempat berubah selepas direkodkan');
    const md5 = hex('md5', bytes);
    const name = asset.hash + (asset.data.mime === 'image/png' ? '.png' : '.jpg');
    const matches = existing.filter(file => file.md5Checksum === md5);
    if (matches.length > 1 || existing.some(file => file.name === name && file.md5Checksum !== md5))
      throw Error('Konflik bahan sedia ada pada Drive');
    const file = matches[0] ?? await createWithId(store, get, 'drive-file:' + raw.id + ':' + asset.hash, {
      name, mimeType: asset.data.mime, parents: [raw.id], appProperties: { nhcSha256: asset.hash }
    }, bytes);
    files[asset.hash] = file.webViewLink ?? 'https://drive.google.com/file/d/' + file.id + '/view';
  }
  const rawLink = item.raw.startsWith('https:') ? item.raw :
    raw.webViewLink ?? 'https://drive.google.com/drive/folders/' + raw.id;
  store.transaction(() => {
    store.audit(id, operator, 'google-drive', { raw: rawLink, files });
    store.run('UPDATE cases SET raw_ref = ? WHERE id = ?', rawLink, id);
    saveSetting(store, 'drive-case:' + id, JSON.stringify({ raw: rawLink, files }));
  });
  return { raw: rawLink, files };
}
