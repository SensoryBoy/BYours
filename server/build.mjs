import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = new URL('../', import.meta.url);
const frontendFiles = [
  ['/atlas.js', 'text/javascript; charset=utf-8'],
  ['/album.js', 'text/javascript; charset=utf-8'],
  ['/timepages.js', 'text/javascript; charset=utf-8'],
  ['/travel.js', 'text/javascript; charset=utf-8'],
  ['/promises.js', 'text/javascript; charset=utf-8'],
  ['/letters.js', 'text/javascript; charset=utf-8'],
  ['/voice.js', 'text/javascript; charset=utf-8'],
  ['/conversation.js', 'text/javascript; charset=utf-8'],
  ['/album.css', 'text/css; charset=utf-8'],
  ['/timepages.css', 'text/css; charset=utf-8'],
  ['/travel.css', 'text/css; charset=utf-8'],
  ['/promises.css', 'text/css; charset=utf-8'],
  ['/letters.css', 'text/css; charset=utf-8'],

  ['/index.html', 'text/html; charset=utf-8'],
  ['/styles.css', 'text/css; charset=utf-8'],
  ['/script.js', 'text/javascript; charset=utf-8'],
  ['/vault.js', 'text/javascript; charset=utf-8'],
  ['/export.js', 'text/javascript; charset=utf-8'],
  ['/sample-photos.png', 'image/png'],
  ['/diary.webmanifest', 'application/manifest+json'],
  ['/diary.svg', 'image/svg+xml'],
];

export function readFrontend() {
  const assets = Object.create(null);
  for (const [pathname, contentType] of frontendFiles) {
    const file = new URL('frontend' + pathname, project);
    if (pathname === '/sample-photos.png' && !existsSync(file)) continue;
    const binary = pathname.endsWith('.png');
    assets[pathname] = { contentType, binary, body: readFileSync(file, binary ? 'base64' : 'utf8') };
  }
  return assets;
}

export function serveFrontend(assets, request) {
  const pathname = new URL(request.url).pathname;
  const key = pathname === '/' ? '/index.html' : pathname;
  if (!Object.hasOwn(assets, key)) return new Response('Not found', { status: 404 });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  const asset = assets[key];
  const body = request.method === 'HEAD' ? null
    : asset.binary ? Uint8Array.from(atob(asset.body), character => character.charCodeAt(0))
    : asset.body;
  return new Response(body, {
    headers: {
      'Cache-Control': 'no-cache',
      'Content-Type': asset.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'",
    },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = readFileSync(new URL('app.mjs', import.meta.url), 'utf8');
  const assets = JSON.stringify(readFrontend());
  const worker = `${source}

const diaryFrontendAssets = ${assets};
${serveFrontend.toString()}
export default {
  fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/')) {
      const allowSetup = env.ALLOW_SETUP === '1' && request.headers.has('oai-authenticated-user-id');
      return handleApi(request, { DB: env.DB, ALLOW_SETUP: allowSetup ? '1' : '0' });
    }
    return serveFrontend(diaryFrontendAssets, request);
  },
};
`;
  const destination = new URL('dist/server/', project);
  mkdirSync(destination, { recursive: true });
  writeFileSync(new URL('index.js', destination), worker);
  console.log('Built dist/server/index.js');
}
