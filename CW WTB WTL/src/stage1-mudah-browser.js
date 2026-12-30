import { randomUUID } from 'node:crypto';
import { mudahBrowserFields } from './mudah-url.js';

export function stage1MudahBrowser(store, directLookup) {
  const jobs = new Map();
  const now = () => Date.now();
  const sameListing = (job, subject, prospect) => job.subject === subject &&
    job.url === prospect.listing && job.revision === store.view(prospect.id).reviewVersion;
  const valid = job => job.expires > now();

  return {
    async lookup(subject, prospect) {
      let job = jobs.get(prospect.id);
      if (job && valid(job) && sameListing(job, subject, prospect)) {
        if (job.advertised) {
          jobs.delete(prospect.id);
          return { advertised: job.advertised };
        }
        throw Object.assign(Error('Chrome listing review is pending.'), { browserPending: true });
      }
      try {
        return await directLookup(prospect.listing);
      } catch (error) {
        if (error.status !== 403) throw error;
        job = { id: randomUUID(), caseId: prospect.id, phone: prospect.phone, url: prospect.listing,
          subject, revision: store.view(prospect.id).reviewVersion, expires: now() + 10 * 60_000 };
        jobs.set(prospect.id, job);
        throw Object.assign(Error('Chrome listing review is pending.'), { browserPending: true });
      }
    },
    claim(subject, session) {
      for (const [caseId, job] of jobs) {
        if (!valid(job)) jobs.delete(caseId);
        else if (job.subject === subject && !job.advertised && !(job.lease > now())) {
          job.claimedBy = session;
          job.lease = now() + 90_000;
          return { id: job.id, url: job.url };
        }
      }
      return null;
    },
    submit(subject, session, id, evidence) {
      const job = [...jobs.values()].find(entry => entry.id === id && entry.subject === subject && entry.claimedBy === session);
      if (!job || !valid(job) || job.lease <= now() || job.advertised) return null;
      const item = store.view(job.caseId);
      const advertised = item.reviewVersion === job.revision && item.listing === job.url ?
        mudahBrowserFields(job.url, evidence) : null;
      if (!advertised) {
        // Leave this result for the regular retry window rather than reopening immediately.
        job.lease = job.expires;
        return null;
      }
      job.advertised = advertised;
      return job.phone;
    }
  };
}
