(() => {
  if (location.origin !== 'http://127.0.0.1:3060') return;

  async function action(name, body) {
    const response = await fetch('/api/actions/stage1-mudah-browser-' + name, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000)
    });
    return response.ok ? response.json() : null;
  }

  async function poll() {
    try {
      const next = await action('next', {});
      if (next?.job) {
        const evidence = await chrome.runtime.sendMessage({ type: 'nhc-stage1-listing', url: next.job.url }).catch(() => null);
        await action('result', { id: next.job.id, evidence });
      }
    } catch {
      // Portal restarts and temporary network failures are retried on the next poll.
    } finally {
      setTimeout(poll, 15000);
    }
  }
  void poll();
})();
