import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { config } from '../src/config.js';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const readEnv = file => parseEnv(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const production = readEnv('.env.production.local');
const staff = { ...production, ...readEnv('.env.staff.local'), ...process.env };
const receiverEnv = { ...production, ...process.env };
const receiverConfig = config(receiverEnv);
const staffConfig = config(staff);
const portalPort = Number(staff.NHC_APP_PORT || 3058);
if (receiverConfig.mode !== 'production' || staffConfig.mode !== 'production' ||
    staffConfig.directory !== receiverConfig.directory || staffConfig.port !== receiverConfig.port ||
    staff.NHC_APP_MULTI_USER !== 'YES' || !Number.isInteger(portalPort) ||
    portalPort < 1 || portalPort > 65535 || portalPort === receiverConfig.port)
  throw Error('Invalid production configuration for the staff portal and WhatsApp receiver.');

let tunnelEnv;
try {
  tunnelEnv = { ...readEnv('.env.ngrok.local'), ...process.env, NHC_PORT: String(receiverConfig.port) };
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const domain = tunnelEnv?.NGROK_DOMAIN?.trim();
const hasTunnel = Boolean(tunnelEnv?.NGROK_AUTHTOKEN?.trim() && domain &&
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(domain));

const receiver = { name: 'WhatsApp receiver', args: ['src/server.js', '--production'], env: receiverEnv,
  url: 'http://127.0.0.1:' + receiverConfig.port + '/health', accepts: text => text.trim() === 'ok' };
const portal = { name: 'Staff portal', args: ['src/webapp.js', '--production', '--staff'], env: staff,
  url: 'http://127.0.0.1:' + portalPort + '/', accepts: text => text.includes('NHC · Property Operations') };
const tunnel = { name: 'WhatsApp webhook tunnel', args: ['deploy/ngrok-https.js'], env: tunnelEnv,
  url: 'https://' + domain + '/health', accepts: receiver.accepts };
const children = [receiver, portal, tunnel];
const stopping = new AbortController();
let lock;

function start(service) {
  if (service.child || Date.now() < (service.retryAfter ?? 0) || stopping.signal.aborted) return;
  console.log('Starting ' + service.name + '.');
  const child = spawn(process.execPath, service.args, { cwd: workspace, env: service.env,
    stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  service.child = child;
  service.failures = 0;
  service.retryAfter = Date.now() + 15000;
  child.once('error', error => console.error(service.name + ' could not start (' + (error.code || error.name) + ').'));
  child.once('close', () => {
    service.child = undefined;
    if (!stopping.signal.aborted) service.nextCheck = 0;
  });
}

async function check(service) {
  let healthy = false;
  try {
    const response = await fetch(service.url, { redirect: 'error', signal: AbortSignal.timeout(3500) });
    healthy = response.ok && service.accepts(await response.text());
  } catch { /* The next check will retry. */ }
  if (healthy !== service.healthy) console.log(service.name + (healthy ? ' is online.' : ' is offline.'));
  service.healthy = healthy;
  if (healthy) service.failures = 0;
  else if (!service.child) start(service);
  else if (++service.failures === 3) service.child.kill();
  return healthy;
}

try {
  if (process.platform === 'win32') {
    const name = createHash('sha256').update(workspace.toLowerCase()).digest('hex').slice(0, 16);
    lock = createServer(socket => socket.end());
    await new Promise((resolve, reject) => {
      lock.once('error', reject);
      lock.listen('\\\\.\\pipe\\nhc-staff-' + name, resolve);
    });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stopping.abort());
  if (!hasTunnel) console.warn('Configure NGROK_AUTHTOKEN and the existing NGROK_DOMAIN in .env.ngrok.local to enable the WhatsApp tunnel.');
  console.log('NHC Staff Portal: ' + portal.url);
  while (!stopping.signal.aborted) {
    const [receiverOnline] = await Promise.all([check(receiver), check(portal)]);
    if (!receiverOnline) tunnel.nextCheck = 0;
    if (hasTunnel && receiverOnline && Date.now() >= (tunnel.nextCheck ?? 0)) {
      const publicOnline = await check(tunnel);
      // Keep routine probes low so they do not consume the tunnel's request allowance.
      tunnel.nextCheck = Date.now() + (publicOnline ? 10 * 60 * 1000 : 12000);
    }
    await delay(4000, undefined, { signal: stopping.signal });
  }
} catch (error) {
  if (error.code === 'EADDRINUSE') console.error('The NHC staff portal supervisor is already running for this workspace.');
  else if (error.name !== 'AbortError') throw error;
} finally {
  for (const service of children) service.child?.kill();
  lock?.close();
}
