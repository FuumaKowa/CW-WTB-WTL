import { contactProspects, pendingContactProspects, syncOwnerRegistrations } from './prospects.js';
import { mudahListingSnapshot } from './mudah-url.js';
import { stage1MudahBrowser } from './stage1-mudah-browser.js';

export const ownerAgentName = 'Agent Stage 1';

const interval = 60_000;
const retryDelay = 10 * interval;
const batchSize = 5;

export function automaticContactStatus(store, subject, caseId) {
  return store.get('SELECT state FROM prospect_contact_sync WHERE subject = ? AND case_id = ?', subject, caseId)?.state;
}

export function recordContactSyncStatus(store, subject, caseId, state) {
  const now = Date.now();
  store.run(`INSERT INTO prospect_contact_sync VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(subject, case_id) DO UPDATE SET state = excluded.state, checked_at = excluded.checked_at, retry_at = excluded.retry_at
    WHERE prospect_contact_sync.state IN ('retry', 'uncertain')
      OR (prospect_contact_sync.state = 'existing' AND excluded.state = 'created')`,
  subject, caseId, state, new Date(now).toISOString(), now + retryDelay);
}

async function fillAdvertisedDetails(store, prospect, lookup, stillActive) {
  const original = store.view(prospect.id);
  const { advertised } = await lookup(prospect.listing);
  if (!stillActive()) return;
  const current = store.view(prospect.id);
  if (current.reviewVersion !== original.reviewVersion || current.listing !== original.listing ||
      !contactProspects(store, prospect.phone).some(item => item.id === prospect.id && item.ownerRegistrationName)) return;

  const { transaction, property = {} } = current.review;
  if (advertised.transactionConflict || (transaction && advertised.transaction && transaction !== advertised.transaction) ||
      (prospect.label && advertised.transaction && prospect.label !== (advertised.transaction === 'WTS' ? 'Sell' : 'WTL'))) return;
  const update = {};
  if (!transaction && advertised.transaction) update.transaction = advertised.transaction;
  const type = property.type?.trim() || advertised.type;
  const location = property.location?.trim() || advertised.area;
  if ((type && !property.type?.trim()) || (location && !property.location?.trim()))
    update.property = { ...property, type, location };
  if (Object.keys(update).length) {
    store.review(prospect.id, { ...update, advertisedDetailsSource: prospect.listing }, ownerAgentName, current.reviewVersion);
  }
}

export async function savePendingContacts(store, staff, shouldStop = () => false, phone = null,
  lookup = mudahListingSnapshot, verifySaved = false) {
  syncOwnerRegistrations(store, phone);
  const account = staff.autoSaveAccount();
  if (!account) return;
  const { subject, client } = account;
  const stillActive = () => !shouldStop() && staff.autoSaveAccount()?.subject === subject;
  const candidates = phone ? contactProspects(store, phone) :
    pendingContactProspects(store, subject, Date.now()).slice(0, batchSize);
  for (const candidate of candidates) {
    if (!stillActive()) return;
    const current = () => contactProspects(store, candidate.phone).find(item => item.id === candidate.id);
    let prospect = current();
    if (!prospect) continue;
    const previous = automaticContactStatus(store, subject, candidate.id);
    if (previous === 'created' || previous === 'existing') continue;
    if (prospect.ownerRegistrationName && prospect.needsListingDetails) {
      try {
        await fillAdvertisedDetails(store, prospect, url => lookup(url, prospect, subject), stillActive);
      } catch (error) {
        if (error.browserPending) {
          recordContactSyncStatus(store, subject, prospect.id, previous === 'uncertain' ? previous : 'retry');
          continue;
        }
      }
      if (!stillActive()) return;
      prospect = current();
      if (prospect?.ownerRegistrationName && !prospect.contactName) {
        recordContactSyncStatus(store, subject, prospect.id, previous === 'uncertain' ? previous : 'retry');
      }
    }
    if (!prospect?.contactName) continue;
    let state = previous === 'uncertain' ? 'uncertain' : 'retry';
    try {
      if (state === 'uncertain') {
        const matches = await client.match(prospect.phone);
        if (matches.length) state = matches.some(match => match.name === prospect.contactName) ? 'created' : 'existing';
      } else {
        const result = await client.create(prospect.phone, prospect.contactName, () => stillActive() &&
          contactProspects(store, prospect.phone).some(item =>
            item.id === prospect.id && item.contactName === prospect.contactName && item.consentMessageId === prospect.consentMessageId));
        state = result.state;
        if (verifySaved && ['created', 'existing'].includes(state)) {
          state = 'uncertain';
          const matches = await client.match(prospect.phone);
          if (result.state === 'created' && matches.some(match => match.name === prospect.contactName)) state = 'created';
          else if (result.state === 'existing' && matches.length) state = 'existing';
        }
      }
    } catch (error) {
      if (error.contactSaveUncertain) state = 'uncertain';
    }
    recordContactSyncStatus(store, subject, prospect.id, state);
  }
}

export function startOwnerAgent(store, staff, archiveOwners = async () => {}) {
  let stopped = false;
  let active;
  const shouldStop = () => stopped;
  const manualRuns = new Map();
  const browser = stage1MudahBrowser(store, mudahListingSnapshot);
  const lookup = (_url, prospect, subject) => browser.lookup(subject, prospect);
  const tick = () => {
    if (stopped || active || manualRuns.size) return;
    active = savePendingContacts(store, staff, shouldStop, null, lookup, true)
      .catch(() => console.error('%s could not check Google Contacts. It will retry.', ownerAgentName))
      .then(() => archiveOwners(shouldStop))
      .catch(() => console.error('%s could not archive to Google Drive. It will retry.', ownerAgentName))
      .finally(() => { active = undefined; });
  };
  const timer = setInterval(tick, interval);
  timer.unref();
  tick();
  return {
    browser,
    async resume(phone) {
      await Promise.allSettled([manualRuns.get(phone)]);
      return this.run(phone);
    },
    run(phone) {
      if (stopped) throw Error('Agent Stage 1 is shutting down.');
      if (manualRuns.has(phone)) return manualRuns.get(phone);
      const waiting = [active, ...manualRuns.values()];
      const run = Promise.allSettled(waiting).then(async () => {
        if (stopped) throw Error('Agent Stage 1 is shutting down.');
        await savePendingContacts(store, staff, shouldStop, phone, lookup, true);
        await archiveOwners(shouldStop, phone);
      }).finally(() => manualRuns.delete(phone));
      manualRuns.set(phone, run);
      return run;
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      await Promise.allSettled([active, ...manualRuns.values()]);
    }
  };
}
