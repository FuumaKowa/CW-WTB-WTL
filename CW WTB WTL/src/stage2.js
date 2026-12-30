import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openStage2Archive, readDrivePhoto, verifyOwnerRawFiles } from './google.js';
import { stage2ExpressJob, stage2PhotoInputs } from './stage2-express.js';
import { stage2ImageFormat } from './stage2-image-formats.js';
import { categoryFromPhotoLabel, classifyStage2Photo, orderStage2Photos, photoSceneLabels, propertyPhotoOrder } from './stage2-photo-order.js';

const run = promisify(execFile);
const editor = fileURLToPath(new URL('./stage2-photo.cs', import.meta.url));
const recipe = process.platform === 'win32' ? 'natural-photo-v1' : 'natural-photo-imagemagick-v1';
export const ownerStage2Key = (subject, id = '') => 'owner-stage2:' + subject + ':' + id;
export const ownerStage2PhotoPreviewKey = (subject, id) => ownerStage2Key(subject, id) + ':photo-preview';
const sha = text => createHash('sha256').update(text).digest('hex');
const md5 = bytes => createHash('md5').update(bytes).digest('hex');
const photoBatch = 5;

export function ownerStage2Status(store, subject, caseId) {
  const value = store.get('SELECT value FROM settings WHERE key = ?', ownerStage2Key(subject, caseId))?.value;
  return value ? JSON.parse(value) : null;
}

export async function editStage2Photo(bytes, mimeType) {
  const format = stage2ImageFormat(mimeType);
  if (!format) throw Error('Unsupported raster image format.');
  if (bytes.length > 32 * 1024 * 1024) throw Error('The source photo exceeds the Stage 2 file size limit.');
  const directory = await mkdtemp(join(tmpdir(), 'nhc-stage2-'));
  const source = join(directory, 'original.' + format.toLowerCase());
  const output = join(directory, 'edited.jpg');
  try {
    await writeFile(source, bytes);
    if (process.platform !== 'win32' || !['JPEG', 'PNG'].includes(format)) {
      const image = format + ':' + source + '[0]';
      const limits = ['-limit', 'memory', '128MiB', '-limit', 'map', '256MiB', '-limit', 'disk', '256MiB', '-limit', 'thread', '2'];
      const options = { timeout: 45000, env: { ...process.env, MAGICK_TEMPORARY_PATH: directory } };
      const configured = process.env.NHC_STAGE2_IMAGEMAGICK_DIR;
      let command = configured ? resolve(configured, process.platform === 'win32' ? 'magick.exe' : 'magick') : 'magick';
      const dimensions = async input => (await run(command, [...limits, input, '-auto-orient',
        '-format', '%w %h', 'info:'], options)).stdout.trim();
      let size;
      try {
        size = await dimensions(image);
      } catch (error) {
        if (error.code !== 'ENOENT' || configured || process.platform === 'win32') throw error;
        command = 'convert';
        try { size = await dimensions(image); }
        catch (fallback) {
          if (fallback.code !== 'ENOENT') throw fallback;
          throw Error('Install ImageMagick on the Stage 2 worker.');
        }
      }
      const [width, height] = size.split(' ').map(Number);
      if (!/^\d+ \d+$/.test(size) || width * height > 24000000) throw Error('Unsupported photo dimensions.');
      await run(command, [...limits, image, '-auto-orient', '-background', 'white', '-alpha', 'remove', '-colorspace', 'sRGB',
        '-brightness-contrast', '2x3', '-unsharp', '0x0.65+0.25+0.04', '-strip', '-quality', '93', 'jpeg:' + output], options);
      if (await dimensions('jpeg:' + output) !== size) throw Error('Photo dimensions changed.');
      return await readFile(output);
    }
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -ReferencedAssemblies System.Drawing -Path $env:NHC_STAGE2_EDITOR_SOURCE',
      '$expected = [ListingPhotoCorrection]::Edit($env:NHC_STAGE2_INPUT, $env:NHC_STAGE2_OUTPUT)',
      '$image = [System.Drawing.Image]::FromFile($env:NHC_STAGE2_OUTPUT)',
      "try { if (('{0}x{1}' -f $image.Width, $image.Height) -ne $expected) { throw 'Photo dimensions changed.' } } finally { $image.Dispose() }"
    ].join('; ')], { windowsHide: true, timeout: 45000,
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: tmpdir(), TMP: tmpdir(),
        NHC_STAGE2_EDITOR_SOURCE: editor, NHC_STAGE2_INPUT: source, NHC_STAGE2_OUTPUT: output } });
    return await readFile(output);
  } finally {
    for (const path of [source, output]) await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(directory);
  }
}

function intakeReasons(item, candidate) {
  return [
    ...(!item.reference ? ['WTS/WTL registration reference is missing.'] : []),
    ...(item.review.materials?.value === false ? ['The original photo set was rejected.'] : []),
    ...(candidate.caseCount > 1 ? ['Several cases share this raw folder. Confirm which images belong to this property.'] : [])
  ];
}

function intakeText(candidate, item, stage) {
  const property = item.review.property ?? {};
  return Buffer.from([
    'STAGE 2 — MARKETING PREPARATION', 'EXPRESS MODE V1.0 | MASTER SOP WTS/WTL V3.5', '',
    'Client ID: ' + candidate.clientId, 'Case: ' + candidate.caseId,
    'Registration reference: ' + (item.reference || 'PENDING'),
    'Transaction: ' + (item.review.transaction || 'PENDING'),
    'Recorded property: ' + ([property.name, property.location].filter(Boolean).join(' — ') || 'PENDING'),
    'Recorded price / rental: ' + (property.priceMyr ? 'RM ' + property.priceMyr : 'PENDING'),
    ...Object.entries(item.review.stage2Specifications ?? {}).map(([label, value]) =>
      'Staff-recorded ' + label + ': ' + value),
    'Original listing: ' + (item.listing || 'WhatsApp case without a listing link'),
    'Verified raw folder: ' + candidate.rawLink,
    'Raw Details: VERIFIED', 'Raw Photos: VERIFIED',
    'State: ' + ({ hold: 'ON HOLD', processing: 'EDITING', review: 'PHOTO FILES READY' }[stage.state] ?? stage.state.toUpperCase()),
    ...(stage.reasons ?? []), '',
    'Property details are checked automatically against scoped Raw Details and the original Mudah link.',
    'Internal preparation runs without owner consent, photo-use or editing permission, or staff and platform approval. Publishing and messaging remain disabled.',
    'Current edited photo register:',
    ...(stage.photoFolder ? ['Photo folder: ' + stage.photoFolder] : []),
    ...(stage.landPhotosExcluded ? ['Land image screening: ' + stage.landPhotosExcluded + ' candidate(s) excluded or unverified.'] : []),
    ...(stage.assets ?? []).map(asset => asset.name + ' | original: ' + asset.originalName + ' | ' + asset.link), '',
    ...(stage.decision ? ['V' + stage.version + ' visual QA decision: ' + stage.decision.value,
      'Reviewer: ' + stage.decision.operator, ...(stage.decision.notes ? [stage.decision.notes] : []), ''] : []),
    'Express Mode continues automatically from verified photo files to poster, video, research, copywriting and final report. Use the configured master poster, documented property facts and official channel mapping. Record pending facts and technical checks.',
    'SOP HOLD: ACTIVE', 'MARKETING HOLD: ACTIVE', 'AUTO PUBLISHING: DISABLED', 'AUTO MESSAGING: DISABLED', '',
    'Nilai Harta Consultant Sdn Bhd', 'VE(1) 0134', ''
  ].join('\n'));
}

export async function syncOwnerStage2(store, staff, rootId, shouldStop = () => false, editPhoto = editStage2Photo, caseId = null) {
  const account = staff.autoSaveAccount();
  if (!rootId || !account?.client.status().drive) return;
  const { subject, client } = account;
  const candidates = store.all(`SELECT t.id AS clientId, t.name, c.id AS caseId, checked.raw_link AS rawLink, checked.checked_at AS rawCheckedAt,
      (SELECT count(*) FROM cases other WHERE other.phone = c.phone AND json_extract(other.review, '$.status') = 'Active') AS caseCount,
      json_extract(a.value, '$.mudahDetails') AS mudahDetails
    FROM owner_raw_checks checked
    JOIN contacts t ON t.id = checked.client_id JOIN cases c ON c.phone = t.phone
    JOIN owner_prospect_registrations r ON r.case_id = c.id AND r.withdrawn_at IS NULL
    JOIN prospect_contact_sync s ON s.case_id = c.id AND s.subject = ? AND s.state IN ('created', 'existing')
    JOIN settings a ON a.key = 'owner-drive:' || s.subject || ':' || c.id
    WHERE checked.details = 1 AND checked.photos = 1
    AND json_extract(a.value, '$.link') = checked.raw_link
    AND (? IS NULL OR c.id = ?) ORDER BY t.id, c.id`, subject, caseId, caseId);
  const get = (...args) => {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) throw Error('The Google connection changed.');
    return client.driveRequest(...args);
  };
  for (const candidate of candidates) {
    if (shouldStop() || staff.autoSaveAccount()?.subject !== subject) return;
    let item = store.view(candidate.caseId);
    if (item.review.status !== 'Active') continue;
    if (!item.reference && candidate.caseCount === 1 && ['WTS', 'WTL'].includes(item.review.transaction) &&
        store.ensureOwnerListingReference(candidate.caseId)) {
      item = store.view(candidate.caseId);
    }
    const previous = ownerStage2Status(store, subject, candidate.caseId);
    const save = state => store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)',
      ownerStage2Key(subject, candidate.caseId), JSON.stringify(state));
    const reasons = intakeReasons(item, candidate);
    const intake = sha(JSON.stringify(['consent-free-intake-v1', item.reviewVersion, item.reference, candidate.rawLink, reasons]));
    if (!caseId && previous?.intake === intake && ((previous.state === 'hold' && reasons.length && previous.intakeLayout === 2 &&
        previous.expressJob?.link && previous.expressJob.rawCheckedAt === candidate.rawCheckedAt) ||
        previous.retryAt > Date.now())) continue;
    let stage = { ...previous, intake, reviewVersion: item.reviewVersion, reasons, internalOnly: true,
      decision: previous?.intake === intake ? previous.decision : null,
      state: reasons.length ? 'hold' : 'processing', retryAt: null };
    try {
      const eligible = await verifyOwnerRawFiles(get, candidate.rawLink, Boolean(candidate.mudahDetails));
      if (!eligible.details || !eligible.photos) {
        save({ ...stage, state: 'hold', reasons: ['Verify Raw Details and Raw Photos in Google Drive.'] });
        continue;
      }
      const folder = await openStage2Archive(store, get, rootId, { id: candidate.clientId, name: candidate.name });
      stage.folder = folder.link;
      const groupPhotoVersions = async current => {
        if (current.state !== 'review' || current.photoVersionedBatch === current.batch) return;
        try {
          const output = await folder.groupStage2Media('Photo', item.id, current.assets);
          current.photoFolder = output.folder;
          current.photoVersionedBatch = current.batch;
        } catch (error) {
          console.error('Stage 2 photo folders for Client ID %s will retry: %s', candidate.clientId, error.message);
        }
      };
      const intakeFolder = await folder.stage2Intake(candidate.caseId, previous?.report);
      const writeIntake = async () => {
        const report = await intakeFolder.write(intakeText(candidate, item, stage));
        stage.report = report.webViewLink ?? 'https://drive.google.com/file/d/' + report.id + '/view';
        stage.intakeLayout = 2;
        stage.reportNeedsUpdate = false;
        save(stage);
      };
      if (previous?.intakeLayout !== 2 || previous?.intake !== intake) await writeIntake();
      const inputs = await stage2PhotoInputs(store, get, candidate, item);
      const writeExpress = async () => {
        try {
          const { bytes, ...summary } = await stage2ExpressJob(store, get, candidate, item, stage, subject, inputs);
          const job = await intakeFolder.writeExpressJob(bytes);
          stage.expressJob = { ...summary, rawCheckedAt: candidate.rawCheckedAt,
            link: job.webViewLink ?? 'https://drive.google.com/file/d/' + job.id + '/view' };
        } catch (error) {
          console.error('Stage 2 Express Job for Client ID %s: %s', candidate.clientId, error.message);
          stage.expressJob = { pending: ['The Cloud job inventory could not be verified in Drive. Retry Stage 2.'] };
        }
      };
      await writeExpress();
      if (!reasons.length) {
        const files = inputs.photos;
        if (!files.length) {
          stage.state = 'hold';
          stage.reasons = ['No supported original photos remain in this listing archive after asset checks.'];
          stage.retryAt = Date.now() + 10 * 60_000;
        } else {
          const propertyOrder = propertyPhotoOrder(item.review.property?.type);
          const useModel = process.env.NHC_STAGE2_LOCAL_MODEL === 'YES' && propertyOrder !== 'other';
          const orderKey = sha(JSON.stringify([...(propertyOrder === 'land' ? ['land-screening-v1'] : []), propertyOrder, useModel,
            files.map(file => [file.id, file.name, file.md5Checksum])]));
          const records = new Map(files.map(file => [file.id, file]));
          const newPlan = previous?.photoPlan?.key !== orderKey;
          const plan = newPlan ? { key: orderKey, scenes: {},
            checksums: Object.fromEntries(files.map(file => [file.id, file.md5Checksum])) } : previous.photoPlan;
          stage.photoPlan = plan;
          const sourceBytes = new Map();
          for (const file of files) {
            if (Object.hasOwn(plan.scenes, file.id)) continue;
            if (shouldStop() || store.view(item.id).reviewVersion !== item.reviewVersion) return;
            const label = categoryFromPhotoLabel(file.name, propertyOrder);
            if (useModel && label !== 'excluded') {
              const bytes = await readDrivePhoto(get, file.id);
              if (md5(bytes) !== file.md5Checksum) throw Error('An original photo changed during classification.');
              plan.scenes[file.id] = await classifyStage2Photo(bytes, propertyOrder);
              if (shouldStop() || store.view(item.id).reviewVersion !== item.reviewVersion) return;
              save(stage);
              if (sourceBytes.size < photoBatch) sourceBytes.set(file.id, bytes);
            } else {
              plan.scenes[file.id] = label;
            }
          }
          const ordered = orderStage2Photos(files.map(file => ({ id: file.id, scene: plan.scenes[file.id] })), propertyOrder);
          stage.landPhotosExcluded = propertyOrder === 'land' ? files.length - ordered.length : 0;
          if (propertyOrder === 'land') {
            if (!ordered.length) {
              Object.assign(stage, { state: 'hold', assets: [], decision: null, photoFolder: null,
                reasons: [useModel ? 'No photos of the land itself passed visual verification.' :
                  'Land photos require visual verification before they can be saved in Stage 2.'] });
              stage.retryAt = Date.now() + 10 * 60_000;
              await writeExpress();
              await writeIntake();
              continue;
            }
            if (newPlan) await writeExpress();
          }
          const batch = sha(JSON.stringify([recipe, 'ordered-photo-folder-v1', orderKey, ordered]));
          stage.rawLink = candidate.rawLink;
          if (previous?.batch !== batch) {
            const preview = store.get("SELECT json_extract(value, '$.version') AS version FROM settings WHERE key = ?",
              ownerStage2PhotoPreviewKey(subject, item.id));
            const version = Math.max(previous?.version ?? 0, preview?.version ?? 0) + 1;
            stage = { ...stage, batch, version, assets: [], decision: null };
          }
          // Backfill older batches without re-editing or uploading their photos.
          for (const asset of stage.assets) {
            if (asset.originalHash) continue;
            const original = await readDrivePhoto(get, asset.originalId);
            if (md5(original) !== records.get(asset.originalId)?.md5Checksum)
              throw Error('An original photo changed during verification.');
            asset.originalHash = sha(original);
          }
          if (previous?.state === 'review' && previous.batch === batch && previous.intake === intake &&
              previous.intakeLayout === 2 && !previous.reportNeedsUpdate) {
            await groupPhotoVersions(previous);
            save({ ...previous, rawLink: candidate.rawLink, expressJob: stage.expressJob });
            continue;
          }
          const photoFolder = await folder.subfolder('Photo');
          const edited = await photoFolder.subfolder('V' + stage.version);
          stage.photoFolder = photoFolder.link;
          stage.propertyPhotoOrder = propertyOrder;
          const done = new Set(stage.assets.map(asset => asset.originalId));
          const pending = Array.from(ordered.entries()).filter(([, file]) => !done.has(file.id)).slice(0, photoBatch);
          save(stage);
          for (const [index, orderedPhoto] of pending) {
            if (shouldStop() || store.view(item.id).reviewVersion !== item.reviewVersion) return;
            const file = records.get(orderedPhoto.id);
            const original = sourceBytes.get(file.id) ?? await readDrivePhoto(get, file.id);
            if (md5(original) !== file.md5Checksum) throw Error('An original photo changed during processing.');
            const bytes = await editPhoto(original, file.mimeType);
            if (shouldStop() || store.view(item.id).reviewVersion !== item.reviewVersion) return;
            const scene = orderedPhoto.scene;
            const name = 'Photo ' + String(index + 1).padStart(2, '0') + ' - ' + photoSceneLabels[scene] +
              ' - V' + stage.version + '.jpg';
            const saved = await edited.putVersionedPhoto(name, 'image/jpeg', bytes, { nhcCaseId: item.id });
            if (saved.md5Checksum !== md5(bytes)) throw Error('Drive could not verify the edited photo.');
            stage.assets.push({ originalId: file.id, originalName: file.name, originalHash: sha(original), fileId: saved.id, name, scene,
              md5: saved.md5Checksum, size: bytes.length,
              link: saved.webViewLink ?? 'https://drive.google.com/file/d/' + saved.id + '/view' });
            save(stage);
          }
          stage.state = stage.assets.length === ordered.length ? 'review' : 'processing';
          await groupPhotoVersions(stage);
        }
      }
      await writeIntake();
    } catch (error) {
      if (shouldStop()) return;
      console.error('Stage 2 will retry for Client ID %s: %s', candidate.clientId, error.message);
      save({ ...stage, state: 'error', reasons: ['Photo processing or Drive archiving failed. Retry Stage 2 or check the worker log.'],
        retryAt: Date.now() + 10 * 60_000 });
    }
  }
}

export function recordStage2Decision(store, subject, caseId, version, value, notes, operator) {
  store.transaction(() => {
    const current = ownerStage2Status(store, subject, caseId);
    const decisions = ['APPROVE', 'APPROVE WITH CAVEATS', 'REVISE', 'REJECT'];
    if (!decisions.includes(value) || (value !== 'APPROVE' && !notes))
      throw Error('Choose a valid decision and include notes for caveats, revision or rejection.');
    const item = store.view(caseId);
    const raw = store.get(`SELECT checked.details, checked.photos FROM owner_raw_checks checked
      JOIN contacts t ON t.id = checked.client_id WHERE t.phone = ?`, item.phone);
    if (current?.state !== 'review' || current.version !== version || !current.assets?.length ||
        current.reviewVersion !== item.reviewVersion || item.review.status !== 'Active' || raw?.details !== 1 || raw?.photos !== 1)
      throw Error('Only the current photo batch with verified raw materials can be reviewed.');
    const decision = { value, notes, operator, at: new Date().toISOString() };
    store.audit(caseId, operator, 'stage2-photo-review', { version, ...decision });
    store.run('INSERT OR REPLACE INTO settings VALUES (?, ?)', ownerStage2Key(subject, caseId),
      JSON.stringify({ ...current, decision, reportNeedsUpdate: true }));
  });
}
