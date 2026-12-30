const portal = 'http://127.0.0.1:3060';

function listingId(value) {
  const url = URL.parse(value ?? '');
  if (url?.protocol !== 'https:' || !['www.mudah.my', 'mudah.my'].includes(url.hostname) ||
      url.port || url.username || url.password) return null;
  return /(?:-|\/)(\d+)\.htm\/?$/i.exec(url.pathname)?.[1] ?? null;
}

function readListing() {
  const container = document.querySelector('main') ?? document.body;
  const label = [...container.querySelectorAll('p,dt')].find(el =>
    /^(?:Property Type|Jenis Hartanah)$/i.test(el.innerText.trim()));
  return {
    url: location.href,
    title: document.title.slice(0, 250),
    category: [...container.querySelectorAll('h2')].find(el =>
      /\b(?:For Sale|For Rent|Untuk Dijual|Untuk Disewa)$/i.test(el.innerText.trim()))?.innerText.slice(0, 120),
    heading: container.querySelector('h1')?.innerText.slice(0, 120),
    propertyType: label?.nextElementSibling?.innerText.slice(0, 120)
  };
}

async function openListing(value) {
  const id = listingId(value);
  if (!id) return null;
  const url = new URL(value);
  url.search = url.hash = '';
  const { id: tabId } = await chrome.tabs.create({ url: url.href, active: false });
  try {
    const deadline = Date.now() + 16000;
    while (Date.now() < deadline) {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete') {
        if (listingId(tab.url) !== id) return null;
        const [execution] = await chrome.scripting.executeScript({ target: { tabId }, func: readListing });
        if (execution?.result?.category && execution.result.title) return execution.result;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return null;
  } finally {
    await chrome.tabs.remove(tabId).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab ||
      URL.parse(sender.url ?? '')?.origin !== portal || message?.type !== 'nhc-stage1-listing') return false;
  openListing(message.url).then(reply, () => reply(null));
  return true;
});
