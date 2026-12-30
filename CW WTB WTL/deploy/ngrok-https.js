import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const origin = '127.0.0.1:' + Number(process.env.NHC_PORT || 3057);
const domain = process.env.NGROK_DOMAIN?.trim();
const token = process.env.NGROK_AUTHTOKEN?.trim();
if (!token) {
  console.error('Isi NGROK_AUTHTOKEN dalam .env.ngrok.local');
  process.exit(1);
}

try {
  const health = await fetch('http://' + origin + '/health', {
    redirect: 'error', signal: AbortSignal.timeout(3000)
  });
  if (!health.ok || (await health.text()).trim() !== 'ok') {
    throw Error('Penerima setempat tidak dapat disahkan');
  }
  const require = createRequire(resolve('var/tools/ngrok-sdk/package.json'));
  const ngrok = require('@ngrok/ngrok');
  const listener = await ngrok.forward({ addr: origin, domain, authtoken_from_env: true, schemes: ['HTTPS'] });
  const endpoint = new URL(listener.url());
  if (endpoint.protocol !== 'https:' || (domain && endpoint.hostname !== domain)) {
    await listener.close();
    throw Error('Ejen ngrok tidak memulangkan alamat HTTPS yang dikonfigurasi');
  }
  console.log(JSON.stringify({ callback: new URL('/webhook', endpoint).href }));

  // Keep the process alive even when started in the background without a terminal.
  const keepAlive = setInterval(() => {}, 3600000);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      void listener.close().finally(() => clearInterval(keepAlive));
    });
  }
} catch (error) {
  const code = String(error.message).match(/ERR_NGROK_\d+/)?.[0] ?? error.code ?? error.name;
  console.error('Tunnel ngrok gagal (' + code + ')');
  process.exitCode = 1;
}
