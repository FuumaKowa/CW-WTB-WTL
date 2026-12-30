import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { Store } from '../src/store.js';
import { webApp } from '../src/webapp.js';
import { receiver } from '../src/server.js';
import { localMeta } from '../src/config.js';
import { opening, inbound, image, peer, png, send, sampleReview } from '../fixtures/scenario.js';
import { recordContactSyncStatus } from '../src/contact-auto-save.js';
import { syncOwnerStage2, ownerStage2Status, recordStage2Decision } from '../src/stage2.js';
import { syncStage2Content, stage2ContentStatus } from '../src/stage2-content.js';
import { saveMudahPosting, mudahPostingStatus } from '../src/mudah-posting.js';
import { verifyOwnerRawFiles } from '../src/google.js';
import { syncOwnerRegistrations } from '../src/prospects.js';
process.env.NHC_STAGE2_LOCAL_MODEL = 'NO';

export async function startDemo(port = 3060) {
  mkdirSync('var/demo', { recursive: true });
  const directory = mkdtempSync(resolve('var/demo/run-'));

  const store = new Store(directory);
  const operator = 'Demo';
  const app = webApp(store, { operator, loadMedia: async () => ({ bytes: png }) });
  const hook = receiver(store, localMeta);
  async function start(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  }
  const origin = await start(app),
    webhook = await start(hook);

  try {
    const listing = 'https://www.mudah.my/apartment-for-rent-bandar-rekaan-99000001.htm';
    const reply = inbound('demo-reply', peer, {
      context: { id: 'demo-open' },
      text: {
        body: 'Saya pemilik. Unit masih tersedia. Sewa RM1400 sebulan. Saya setuju iklan dan gambar digunakan.',
      },
    });
    reply.entry[0].changes[0].value.contacts = [{ wa_id: peer, profile: { name: 'Aina Rekaan' } }];
    for (const event of [opening('demo-open', listing), reply, image()]) {
      const response = await send(webhook, event);
      assert.equal(response.ok, true);
      await response.text();
    }
    const [{ id }] = store.snapshot().cases;
    assert.equal(store.snapshot().messages.length, 3);
    const view = async () => (await fetch(origin + '/api/case?id=' + id)).json();
    async function post(action, data, status = 200) {
      const response = await fetch(origin + '/api/actions/' + action, {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId: id, ...data }),
      });
      const result = await response.json();
      assert.equal(response.status, status, JSON.stringify(result));
    }

    let step = 1,
      busy = false,
      initial,
      ready,
      copy;
    async function registerDemo() {
      const { materials, ...fields } = sampleReview('WTL');
      await post('review', { version: (await view()).reviewVersion, fields });
      if (!(await view()).reference) await post('register', {});
      initial = await view();
      assert.ok(initial.reference.startsWith('TEST-WTL-'));

      console.log('Stage 1', initial.reference, initial.contact.id);
      if (!initial.assets.length) await post('media', { messageId: 'demo-image' });
      await post('review', { version: (await view()).reviewVersion, fields: { materials } });
      ready = await view();
      assert.ok(ready.handoff);
    }
    async function prepareDemo() {
      syncOwnerRegistrations(store, peer);
      console.log(
        'registration',
        store.get('SELECT case_id FROM owner_prospect_registrations WHERE case_id=?', id),
      );
      assert.ok(store.get('SELECT case_id FROM owner_prospect_registrations WHERE case_id=?', id));
      recordContactSyncStatus(store, 'aina', id, 'existing');
      const folderType = 'application/vnd.google-apps.folder';
      const myDrive = { id: 'my-drive', name: 'My Drive', mimeType: folderType };
      const files = [{ id: 'automation', name: 'automation', mimeType: folderType, parents: [myDrive.id] }];
      let nextDriveId = files.length;
      const client = {
        status: () => ({ drive: true }),
        async driveRequest(address, init) {
          const endpoint = new URL(address);
          if (init?.binary) return files.find((entry) => endpoint.pathname.endsWith('/' + entry.id)).bytes;
          if (endpoint.pathname.endsWith('/generateIds')) return { ids: ['id-' + nextDriveId++] };
          if (endpoint.pathname.endsWith('/root')) return myDrive;
          if (init?.data && init.method === 'PATCH') {
            const existing = files.find((entry) => endpoint.pathname.endsWith('/' + entry.id));
            Object.assign(existing, init.data);
            if (endpoint.searchParams.has('addParents')) {
              assert.deepEqual(existing.parents, [endpoint.searchParams.get('removeParents')]);
              existing.parents = [endpoint.searchParams.get('addParents')];
            }
            return existing;
          }
          if (init?.data) {
            files.push(init.data);
            return init.data;
          }
          if (init?.body) {
            const boundary = init.type.split('boundary=')[1];
            const data = init.body.toString('latin1');
            const metadata = JSON.parse(data.split('\r\n\r\n')[1].split('\r\n')[0]);
            const content = data.slice(
              data.indexOf('\r\n\r\n', data.indexOf('--' + boundary, 2)) + 4,
              data.lastIndexOf('\r\n--' + boundary),
            );
            const bytes = Buffer.from(content, 'latin1');
            const file = { ...metadata, bytes, md5Checksum: createHash('md5').update(bytes).digest('hex') };
            if (init.method === 'PATCH') {
              const existing = files.find((entry) => endpoint.pathname.endsWith('/' + entry.id));
              Object.assign(existing, file);
              return existing;
            }
            files.push(file);
            return file;
          }
          if (endpoint.pathname.endsWith('/files')) {
            const q = endpoint.searchParams.get('q');
            const [, parent] = q.match(/'([^']+)' in parents/);
            const names = [...q.matchAll(/name = '([^']+)'/g)].map(([, name]) => name);
            return {
              files: files.filter(
                (file) =>
                  !file.trashed && file.parents?.includes(parent) && (!names.length || names.includes(file.name)),
              ),
            };
          }
          return files.find((file) => endpoint.pathname.endsWith('/' + file.id));
        },
      };
      const staff = { autoSaveAccount: () => ({ subject: 'aina', client }) };
      const rawLink = 'https://drive.google.com/drive/folders/raw-demo';
      files.push(
        { id: 'raw-demo', name: 'raw', mimeType: folderType },
        { id: 'wa-demo', name: 'Whatsapp Raw', mimeType: folderType, parents: ['raw-demo'] },
      );
      for (const [name, mimeType, bytes] of [
        ['living-room.png', 'image/png', png],
        [
          'owner-details-99000001-demo.txt',
          'text/plain',
          Buffer.from('Apartmen Rekaan, Bandar Rekaan. Sewa RM1400 sebulan.'),
        ],
      ]) {
        files.push({
          id: 'raw-file-' + files.length,
          parents: ['wa-demo'],
          name,
          mimeType,
          bytes,
          size: bytes.length,
          md5Checksum: createHash('md5').update(bytes).digest('hex'),
        });
      }
      store.run(
        'INSERT OR REPLACE INTO settings VALUES (?,?)',
        'owner-drive:aina:' + id,
        JSON.stringify({ link: rawLink }),
      );
      const flags = await verifyOwnerRawFiles(client.driveRequest, rawLink, false);
      assert.ok(flags.details && flags.photos);
      store.run(
        'INSERT OR REPLACE INTO owner_raw_checks VALUES (?,?,1,1,?)',
        initial.contact.id,
        rawLink,
        Date.now(),
      );
      await syncOwnerStage2(
        store,
        staff,
        'root',
        () => false,
        async () => readFileSync('demo/sample.jpg'),
        id,
      );
      const stage = ownerStage2Status(store, 'aina', id);
      console.log('Stage 2', stage?.state, stage?.reasons, stage?.assets?.length);
      assert.equal(stage.state, 'review');
      recordStage2Decision(store, 'aina', id, stage.version, 'APPROVE', 'Fixture only', operator);
      assert.equal(ownerStage2Status(store, 'aina', id).decision.value, 'APPROVE');
      await syncStage2Content(
        store,
        staff,
        'root',
        () => false,
        id,
        {
          NHC_STAGE2_POSTER_TEMPLATE: 'deploy/stage2-poster-template.svg',
          NHC_STAGE2_CONTENT_CONFIG: 'deploy/stage2-wtl-channels.json',
        },
        {
          listingSnapshot: async () => ({
            details: { 'Asking price': 'RM1,400 per month', Area: 'Bandar Rekaan', 'Property type': 'Apartment' },
          }),
          posterRenderer: async () => png,
          videoRenderer: async () => ({
            bytes: Buffer.from('demo placeholder'),
            duration: 45,
            format: 'MP4',
            qa: 'Mock only',
          }),
        },
      );
      const content = stage2ContentStatus(store, 'aina', id);
      console.log(
        'Content',
        content.status,
        content.blockers,
        content.copyReport?.counts,
        content.caveats?.length,
      );
      assert.ok(content.final && content.report && content.copy);
      const draft = files.find((f) => f.name.startsWith('CW10 - ')).bytes.toString();
      copy = draft.split('DRAFT — MARKETING HOLD')[1].split('RUJUKAN DALAMAN')[0].trim();
      copy = copy.split('Hubungi kami')[0].trim();
      const [title, ...description] = copy.split('\n');
      saveMudahPosting(
        store,
        store.view(id),
        {
          version: mudahPostingStatus(store, id).version,
          reviewVersion: ready.reviewVersion,
          title,
          description: description.join('\n'),
          transaction: 'WTL',
          price: '1400',
          category: 'Apartment / Condominium',
          type: 'Apartment',
        },
        stage.assets,
        operator,
      );
      assert.equal(mudahPostingStatus(store, id).draft.title, title);
    }
    // The app and simulated webhook remain on loopback. Only the demo port is forwarded.
    hook.close();
    const [handle] = app.listeners('request');
    const { createServer } = await import('node:http');
    const demo = createServer(async (req, res) => {
      const address = '127.0.0.1:' + demo.address().port;
      const name = process.env.CODESPACE_NAME;
      const domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
      const remote = name && name + '-' + demo.address().port + '.' + domain;
      const localHosts = [address, 'localhost:' + demo.address().port];
      const allowedHosts = [...localHosts, ...(remote ? [remote] : [])];
      const allowedOrigins = localHosts.map((host) => 'http://' + host);
      if (remote) allowedOrigins.push('https://' + remote);
      const fail = (status, error) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }));
      if (!allowedHosts.includes(req.headers.host)) return fail(403, 'Unknown demo host');
      if (req.method !== 'GET' && !allowedOrigins.includes(req.headers.origin))
        return fail(403, 'Cross-site request blocked');
      if (req.url === '/app.js' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
        return res.end(readFileSync('web/app.js', 'utf8') + '\n' + readFileSync('demo/guide.js', 'utf8'));
      }
      if (req.url === '/guide') {
        if (req.method === 'POST') {
          if (busy || req.headers['x-step'] !== String(step) || step > 2)
            return fail(409, 'Refresh the demo and try again.');
          busy = true;
          try {
            await (step === 1 ? registerDemo() : prepareDemo());
            step++;
          } catch (e) {
            console.error(e);
            return fail(500, 'Demo preparation failed. Check the demo log.');
          } finally {
            busy = false;
          }
        }
        const item = store.view(id);
        const current =
          step < 3
            ? step
            : item.stage4?.current && item.status.endsWith('Published')
              ? 5
              : item.stage3?.current && item.stage3.approval === 'Approved'
                ? 4
                : 3;
        return res
          .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify({ step: current, id, copy, status: item.status, reference: item.reference }));
      }
      // Use the original request handler after validating the forwarded host and browser origin.
      req.headers.host = new URL(origin).host;
      if (req.method === 'POST') req.headers.origin = origin;
      return handle(req, res);
    });
    demo.listen(port, '127.0.0.1');
    await once(demo, 'listening');
    demo.once('close', () => {
      app.close();
      store.close();
    });
    console.log('NHC demo http://127.0.0.1:' + demo.address().port);
    return demo;
  } catch (error) {
    app.close();
    hook.close();
    store.close();
    throw error;
  }
}
if (import.meta.main) await startDemo();
