import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDemo } from '../demo/server.js';

test('Original demo runs through Stage 4 behind the Codespaces port', async (t) => {
  const old = process.env.CODESPACE_NAME;
  process.env.CODESPACE_NAME = 'demo-test';
  t.after(() => {
    if (old === undefined) delete process.env.CODESPACE_NAME;
    else process.env.CODESPACE_NAME = old;
  });
  const app = await startDemo(0);
  t.after(() => app.close());
  const port = app.address().port;
  const url = 'http://127.0.0.1:' + port;
  const origin =
    'https://demo-test-' + port + '.' + (process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev');
  const get = async (path) => (await fetch(url + path)).json();
  const post = async (path, body, step, from = origin) =>
    fetch(url + path, {
      method: 'POST',
      headers: { origin: from, 'Content-Type': 'application/json', 'X-Step': String(step) },
      body: JSON.stringify(body),
    });
  assert.match(await (await fetch(url + '/')).text(), /Property cases/);
  const { id, step } = await get('/guide');
  assert.equal(step, 1);
  assert.equal((await post('/guide', {}, 1, 'https://other.invalid')).status, 403);
  assert.equal((await post('/guide', {}, 2)).status, 409);
  for (const n of [1, 2]) {
    const result = await post('/guide', {}, n);
    assert.equal(result.status, 200, await result.text());
    assert.equal((await get('/guide')).step, n + 1);
  }
  const view = () => get('/api/case?id=' + id);
  const save = async (action, fields) => {
    const response = await post('/api/actions/' + action, {
      caseId: id,
      version: (await view()).workflowVersion,
      ...fields,
    });
    assert.equal(response.status, 200, await response.text());
  };
  await save('stage3', {
    approval: 'Approved',
    adDraft: (await get('/guide')).copy,
    photoReview: 'Demo',
    posterReview: 'Demo',
  });
  assert.equal((await get('/guide')).step, 4);
  await save('stage4', {
    platform: 'Demo',
    status: 'Published',
    url: 'https://example.invalid/test',
    evidence: 'Demo only',
  });
  assert.equal((await get('/guide')).step, 5);
  assert.equal((await view()).status, 'Stage 4 · Published');
});
