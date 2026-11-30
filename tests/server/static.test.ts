/**
 * 靜態檔與 SPA 回退的契約（M6 任務 32）。
 *
 * 正式部署用 `pnpm build && pnpm start`：同一個進程提供 API 與 apps/web/dist。
 * 這裡用暫存目錄造一個最小 dist，驗證首頁、前端路由回退、API 404 不互相污染。
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import { buildServer } from '../../packages/server/src/app.ts';
import { openStore } from '@yanyi/storage';

const INDEX_HTML = '<!doctype html><html><body><div id="app">演義</div></body></html>';

let staticRoot = '';
const store = openStore({ path: ':memory:' });

function serverWith(root: string | null) {
  return buildServer({ store, logger: false, staticRoot: root });
}

before(async () => {
  staticRoot = await mkdtemp(path.join(tmpdir(), 'yanyi-dist-'));
  await writeFile(path.join(staticRoot, 'index.html'), INDEX_HTML, 'utf8');
  await mkdir(path.join(staticRoot, 'assets'), { recursive: true });
  await writeFile(path.join(staticRoot, 'assets', 'app-abc123.js'), 'export const x = 1;\n', 'utf8');
});

after(async () => {
  store.close();
  if (staticRoot !== '') await rm(staticRoot, { recursive: true, force: true });
});

describe('靜態檔與 SPA 回退', () => {
  it('根路徑回 index.html', async () => {
    const app = serverWith(staticRoot);
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 200);
    assert.match(res.body, /id="app"/);
    await app.close();
  });

  it('前端路由（無副檔名）回退到 index.html', async () => {
    const app = serverWith(staticRoot);
    for (const url of ['/ask', '/text/3', '/persons/p-guanyu']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.statusCode, 200, `${url} 應該回 200`);
      assert.match(res.body, /id="app"/, `${url} 應該回 index.html`);
    }
    await app.close();
  });

  it('帶 hash 的建置產物長快取，index.html 每次都回伺服器問', async () => {
    const app = serverWith(staticRoot);
    const asset = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    assert.equal(asset.statusCode, 200);
    assert.match(String(asset.headers['cache-control']), /immutable/);

    const index = await app.inject({ method: 'GET', url: '/' });
    assert.doesNotMatch(String(index.headers['cache-control']), /immutable/);
    // index.html 一定要 no-cache：否則重新建置後舊 bundle 會被瀏覽器沿用一小時
    assert.match(String(index.headers['cache-control']), /no-cache/);
    await app.close();
  });

  it('/api 找不到路徑時仍回 JSON 404，不會被 SPA 回退吃掉', async () => {
    const app = serverWith(staticRoot);
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json<{ error: { code: string } }>().error.code, 'not_found');
    await app.close();
  });

  it('缺檔的靜態資源回 404，不回 index.html', async () => {
    const app = serverWith(staticRoot);
    const res = await app.inject({ method: 'GET', url: '/missing.js' });
    assert.equal(res.statusCode, 404);
    await app.close();
  });

  it('沒給 staticRoot 時根路徑回 JSON 404（純 API 模式）', async () => {
    const app = serverWith(null);
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json<{ error: { code: string } }>().error.code, 'not_found');
    await app.close();
  });

  it('目錄不存在時視為沒有前端產物（不會啟動時就爆）', async () => {
    const app = serverWith(path.join(staticRoot, 'not-built-yet'));
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 404);
    await app.close();
  });
});
