/// <reference types="vite/client" />
/**
 * HTML pages must reach the browser through the Worker, which adds a per-request
 * script nonce and an enforced CSP without 'unsafe-inline'.
 */
import { describe, it, expect } from 'vitest';
import worker from '../src/index';
import wranglerToml from '../wrangler.toml?raw';

const pages = import.meta.glob('../public/*.html', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const scripts = import.meta.glob(['../public/js/**/*.js', '!../public/js/**/*.min.js'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const PAGE_HTML = `<!DOCTYPE html><html><head>
<script src="/js/a.js"></script>
<script>window.inline = 1</script>
<style>p { color: red }</style>
</head><body><p>x</p></body></html>`;

function mockEnv(assetRequests: Request[]) {
  return {
    WORKER_URL: 'https://example.com',
    ENVIRONMENT: 'test',
    ASSETS: {
      fetch: async (req: Request) => {
        assetRequests.push(req);
        return new Response(PAGE_HTML, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'ETag': '"asset-etag"',
            // what public/_headers would add to a static asset response
            'Content-Security-Policy': "script-src 'self' 'unsafe-inline'",
          },
        });
      },
    },
  } as any;
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as any;

async function getPage(headers: Record<string, string> = {}) {
  const assetRequests: Request[] = [];
  const res = await worker.fetch(
    new Request('https://example.com/user-portal', { headers: { Accept: 'text/html', ...headers } }),
    mockEnv(assetRequests),
    ctx,
  );
  return { res, assetRequests, body: await res.text() };
}

describe('HTML pages served by the Worker', () => {
  it('keeps text/html and enforces a nonce CSP without unsafe-inline', async () => {
    const { res, body } = await getPage();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');

    const csp = res.headers.get('Content-Security-Policy') ?? '';
    const scriptSrc = csp.split(';').find(d => d.trim().startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    const nonce = /'nonce-([^']+)'/.exec(scriptSrc)?.[1];
    expect(nonce).toBeTruthy();

    const styleSrc = csp.split(';').find(d => d.trim().startsWith('style-src')) ?? '';
    expect(styleSrc).not.toContain('unsafe-inline');
    expect(styleSrc).toContain(`'nonce-${nonce}'`);

    // every <script> and <style> carries the header's nonce
    const tags = body.match(/<(script|style)[^>]*>/g) ?? [];
    expect(tags).toHaveLength(3);
    for (const tag of tags) expect(tag).toContain(`nonce="${nonce}"`);
  });

  it('uses a fresh nonce per request', async () => {
    const a = (await getPage()).res.headers.get('Content-Security-Policy');
    const b = (await getPage()).res.headers.get('Content-Security-Policy');
    expect(a).not.toBe(b);
  });

  it('never answers a page load with 304 or a reusable validator', async () => {
    const { res, assetRequests } = await getPage({ 'If-None-Match': '"asset-etag"', 'If-Modified-Since': 'Sat, 01 Jan 2000 00:00:00 GMT' });
    expect(assetRequests[0].headers.get('If-None-Match')).toBeNull();
    expect(assetRequests[0].headers.get('If-Modified-Since')).toBeNull();
    expect(res.headers.get('ETag')).toBeNull();
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
  });
});

describe('wrangler.toml routes every HTML page through the Worker', () => {
  const block = /run_worker_first\s*=\s*\[([\s\S]*?)\]/.exec(wranglerToml)?.[1] ?? '';
  const routes = [...block.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const names = Object.keys(pages).map(p => p.split('/').pop()!.replace(/\.html$/, ''));

  it('finds the pages', () => {
    expect(names.length).toBeGreaterThanOrEqual(5);
  });

  it.each(names)('%s', (name) => {
    if (name === 'index') {
      expect(routes).toContain('/');
      expect(routes).toContain('/index.html');
    } else {
      expect(routes).toContain(`/${name}`);
      expect(routes).toContain(`/${name}.html`);
    }
  });

  it.each(Object.entries(pages))('%s has no inline event handlers or style attributes', (_path, html) => {
    expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<[^>]+\sstyle\s*=/i);
  });
});

describe('frontend scripts build no markup the CSP would block', () => {
  it('finds the scripts', () => {
    expect(Object.keys(scripts).length).toBeGreaterThan(10);
  });

  it.each(Object.entries(scripts))('%s', (_path, js) => {
    // style="…" / onclick="…" inside HTML strings handed to innerHTML and friends
    expect(js).not.toMatch(/<[a-z][^<>]*\sstyle\s*=\s*\\?["']/i);
    expect(js).not.toMatch(/<[a-z][^<>]*\son[a-z]+\s*=\s*\\?["']/i);
  });
});
