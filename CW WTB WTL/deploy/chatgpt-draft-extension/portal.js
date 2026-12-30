(() => {
  const origin = 'http://127.0.0.1:3060';
  if (location.origin !== origin) return;

  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== origin) return;
    const { type, requestId, draft } = event.data ?? {};
    if (type !== 'nhc-stage2-extension') return;
    const result = draft ? await chrome.runtime.sendMessage({ type: 'open', draft }).catch(() => ({
      error: 'The NHC extension could not open ChatGPT. Reload the portal and try again.'
    })) : { ready: true };
    window.postMessage({ type: 'nhc-stage2-extension-result', requestId, ...result }, origin);
  });

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.type !== 'file' ||
      !/^[\da-f-]{36}$/.test(message.token) || !Number.isInteger(message.index)) return false;
    const query = new URLSearchParams({ token: message.token, index: message.index });
    fetch('/api/stage2-chatgpt-file?' + query, { credentials: 'same-origin', signal: AbortSignal.timeout(60000) })
      .then(async response => {
        if (!response.ok) throw Error('The portal could not load a raw attachment.');
        const blob = await response.blob();
        const filename = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
        const data = new Uint8Array(await blob.arrayBuffer()).toBase64();
        reply({ filename, mime: blob.type, data });
      }).catch(error => reply({ error: error.message }));
    return true;
  });
})();
