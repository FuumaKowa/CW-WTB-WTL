import { isAbsolute, resolve } from 'node:path';

export const localMeta = Object.freeze({
  secret: 'fixture-app-secret', verifyToken: 'fixture-verify-token',
  waba: 'fixture-waba', phoneId: 'fixture-phone', phone: '60000005057'
});

export function config(env = process.env) {
  const mode = env.NHC_MODE || 'local';
  if (!['local', 'sandbox', 'production'].includes(mode)) throw Error('NHC_MODE mesti local, sandbox atau production');
  const port = Number(env.NHC_PORT || 3057);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('NHC_PORT tidak sah');
  const meta = mode === 'local' ? localMeta : {
    secret: env.META_APP_SECRET,
    verifyToken: env.META_VERIFY_TOKEN,
    waba: env.META_WABA_ID,
    phoneId: env.META_PHONE_NUMBER_ID,
    phone: env.META_PHONE_NUMBER
  };
  if (mode !== 'local') {
    const required = [
      [meta.secret?.trim() && meta.secret !== localMeta.secret, 'META_APP_SECRET'],
      [meta.verifyToken?.trim() && meta.verifyToken !== localMeta.verifyToken, 'META_VERIFY_TOKEN'],
      [/^\d+$/.test(meta.waba ?? ''), 'META_WABA_ID'],
      [/^\d+$/.test(meta.phoneId ?? ''), 'META_PHONE_NUMBER_ID'],
      [/^\d{8,15}$/.test(meta.phone ?? ''), 'META_PHONE_NUMBER']
    ];
    const missing = required.filter(([valid]) => !valid).map(([, key]) => key);
    if (missing.length) throw Error('Tetapan belum lengkap atau tidak sah: ' + missing.join(', '));
  }
  if (mode === 'sandbox' && meta.phone.endsWith('5057'))
    throw Error('Sandbox mesti menggunakan nombor ujian yang berasingan daripada 5057');
  if (mode === 'production') {
    if (!meta.phone.endsWith('5057') || meta.phone === localMeta.phone)
      throw Error('Produksi memerlukan nombor antarabangsa NHC sebenar yang berakhir 5057');
    if (!env.NHC_DATA_DIR || !isAbsolute(env.NHC_DATA_DIR))
      throw Error('NHC_DATA_DIR produksi mesti laluan mutlak ke stor yang dilindungi');
  }
  return { mode, meta, port, directory: resolve(env.NHC_DATA_DIR || 'var/' + mode) };
}
