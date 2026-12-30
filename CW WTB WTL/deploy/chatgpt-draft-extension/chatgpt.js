(() => {
  const token = /^#nhc-stage2=([\da-f-]{36})$/.exec(location.hash)?.[1];
  if (!token) return;
  const pause = () => new Promise(resolve => setTimeout(resolve, 300));
  const send = async (type, index) => chrome.runtime.sendMessage({ type, token, index });

  function notify(text) {
    let status = document.getElementById('nhc-draft-status');
    if (!status) {
      status = document.createElement('p');
      status.id = 'nhc-draft-status';
      status.setAttribute('role', 'status');
      status.style.cssText = 'position:fixed;right:16px;top:58px;z-index:9999;max-width:360px;padding:10px 15px;background:#e6f4ef;color:#13263b;border-radius:9px;font:14px system-ui;';
      document.body.appendChild(status);
    }
    status.textContent = text;
  }

  async function prepare() {
    if (!document.body) await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    notify('Preparing the NHC marketing draft…');
    let draft;
    let composer;
    let input;
    for (let attempt = 0; attempt < 100; attempt++) {
      draft = draft?.prompt ? draft : await send('draft');
      composer = document.querySelector('#prompt-textarea[contenteditable="true"], #mobile-composer-prompt, main .ProseMirror[role="textbox"][contenteditable="true"], form .ProseMirror[role="textbox"][contenteditable="true"]');
      input = composer?.closest('form')?.querySelector('input[type="file"][multiple]:not([accept]):not([webkitdirectory])') ??
        document.querySelector('form input[type="file"][multiple]:not([accept]):not([webkitdirectory])');
      if (draft?.prompt && composer && input) break;
      await pause();
    }
    if (!draft?.prompt || !composer || !input) throw Error('Sign in to ChatGPT, then open a new draft from the NHC portal.');
    if ((composer.value ?? composer.textContent).trim() ||
        composer.closest('form')?.querySelector('button[aria-label^="Remove "][aria-label*="attachment"]')) {
      const url = new URL(location.href);
      if (url.searchParams.get('temporary-chat') === 'true')
        throw Error('ChatGPT already has a draft in this tab. Open a new draft from NHC.');
      url.searchParams.set('temporary-chat', 'true');
      url.hash = 'nhc-stage2=' + token;
      location.replace(url);
      return;
    }
    const attachments = new DataTransfer();
    for (let index = 0; index < draft.count; index++) {
      const file = await send('file', index);
      if (!file?.data || !file.filename) throw Error(file?.error || 'A raw attachment could not be loaded.');
      attachments.items.add(new File([Uint8Array.fromBase64(file.data)], file.filename, { type: file.mime }));
    }
    if ((composer.value ?? composer.textContent).trim()) throw Error('ChatGPT already has a draft. Open a new draft from NHC.');
    composer.focus();
    if (!document.execCommand('insertText', false, draft.prompt))
      throw Error('ChatGPT’s editor could not be filled. Open the draft again from NHC.');
    input.files = attachments.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    history.replaceState(history.state, '', location.pathname + location.search);
    await send('done');
    notify('NHC draft prepared. Check the prompt and all ' + draft.count + ' attachments before sending.');
  }

  void prepare().catch(error => notify(error.message));
})();
