import { closeSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.js';
import { googleClient, syncContact, syncDrive } from './google.js';
import { metaMedia, recordFallback, saveWhatsApp } from './media.js';
import { applySheets, inspectHeaders, planSheets } from './sheets.js';
import { Store } from './store.js';

const options = config();
const store = new Store(options.directory, options.mode);
const [action, id, path, suppliedOperator] = process.argv.slice(2);
const operator = suppliedOperator ?? process.env.NHC_OPERATOR;
const env = process.env;
const load = file => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const show = output => console.log(JSON.stringify(output, null, 2));
const external = () => googleClient(options, env);

async function withGoogleWrite(work) {
  if (options.mode !== 'sandbox') throw Error('Tulis ke Google disediakan untuk salinan sandbox sahaja');
  if (env.NHC_GOOGLE_WRITE_COPY !== 'YES') throw Error('Tetapkan NHC_GOOGLE_WRITE_COPY=YES hanya untuk salinan ujian');
  const lock = join(store.directory, 'google-write.lock');
  const fd = openSync(lock, 'wx');
  try { return await work(); }
  finally { closeSync(fd); unlinkSync(lock); }
}

async function main() {
  switch (action) {
    case 'list': return show(store.snapshot());
    case 'case': return show(store.view(id));
    case 'review': store.review(id, load(path), operator); break;
    case 'register': store.register(id, operator, path === '-' ? {} : load(path)); break;
    case 'link': {
      const input = load(path);
      store.link(input.messageId, id, operator, input.evidence, input.replaceStored);
      break;
    }
    case 'media': return show(await saveWhatsApp(store, id, metaMedia(options, env), path ?? operator));
    case 'mudah': return show(recordFallback(store, id, load(path), operator));
    case 'stage3': store.creative(id, load(path), operator); break;
    case 'stage4': store.publication(id, load(path), operator); break;
    case 'google-headers': return show(await inspectHeaders(external(), env));
    case 'google-sheets-plan': {
      const plan = await planSheets(external(), env, store.snapshot(), load(id));
      return show(plan.summary);
    }
    case 'google-sheets-apply': return show(await withGoogleWrite(async () => {
      const get = external();
      const plan = await planSheets(get, env, store.snapshot(), load(id));
      const result = await applySheets(get, plan);
      return { summary: plan.summary, totalUpdatedCells: result.totalUpdatedCells };
    }));
    case 'google-contact':
      return show(await withGoogleWrite(() => syncContact(store, id, path ?? operator, external(), env)));
    case 'google-drive':
      return show(await withGoogleWrite(() => syncDrive(store, id, path ?? operator, external(), env)));
    default: throw Error(
      'Arahan: list | case ID | review/register/link/mudah/stage3/stage4 ID FAIL OPERATOR | ' +
      'media ID_MESEJ OPERATOR | google-headers | google-sheets-plan/apply FAIL_PETA | google-contact/drive ID OPERATOR'
    );
  }
  show(store.view(id));
}

try { await main(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally { store.close(); }
