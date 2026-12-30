const portal = 'http://127.0.0.1:3060';
const chatgpt = 'https://chatgpt.com';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const origin = URL.parse(sender.url ?? '')?.origin;
  if (!sender.tab || sender.frameId !== 0) return false;
  if (message.type === 'open' && origin === portal) {
    const { token, prompt, count } = message.draft ?? {};
    if (!/^[\da-f-]{36}$/.test(token) || typeof prompt !== 'string' || prompt.length > 6000 ||
        !Number.isInteger(count) || count < 2 || count > 10) return false;
    void (async () => {
      const key = 'draft:' + token;
      const expires = Date.now() + 10 * 60_000;
      const jobs = await chrome.storage.session.get(null);
      await chrome.storage.session.remove(Object.keys(jobs).filter(id => jobs[id].expires <= Date.now()));
      await chrome.storage.session.set({ [key]: { prompt, count, from: sender.tab.id, expires } });
      const tab = await chrome.tabs.create({ url: chatgpt + '/#nhc-stage2=' + token });
      await chrome.storage.session.set({ [key]: { prompt, count, from: sender.tab.id, expires, to: tab.id } });
      reply({ opened: true });
    })().catch(() => reply({ error: 'The extension could not open ChatGPT.' }));
    return true;
  }
  if (origin !== chatgpt || !/^[\da-f-]{36}$/.test(message.token) ||
      !['draft', 'file', 'done'].includes(message.type)) return false;
  void (async () => {
    const key = 'draft:' + message.token;
    const job = (await chrome.storage.session.get(key))[key];
    if (!job || job.expires <= Date.now() || job.to !== sender.tab.id) return reply({ waiting: true });
    if (message.type === 'draft') return reply({ prompt: job.prompt, count: job.count });
    if (message.type === 'done') {
      await chrome.storage.session.remove(key);
      return reply({ ok: true });
    }
    if (!Number.isInteger(message.index) || message.index < 0 || message.index >= job.count) return reply({ error: 'Invalid attachment.' });
    reply(await chrome.tabs.sendMessage(job.from, { type: 'file', token: message.token, index: message.index }));
  })().catch(() => reply({ error: 'Keep the NHC portal tab open while attachments are prepared.' }));
  return true;
});
