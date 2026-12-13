const scope = 'https://www.googleapis.com/auth/drive.file';
const filesUrl = 'https://www.googleapis.com/drive/v3/files/';
const callbackPath = '/api/drive/callback';
const text = new TextEncoder();
let cachedAccess;

function configured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.DRIVE_KEY?.length >= 32);
}

async function encryptionKey(env) {
  const digest = await crypto.subtle.digest('SHA-256', text.encode(env.DRIVE_KEY));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(env, purpose, record) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: text.encode(purpose) },
    await encryptionKey(env), text.encode(JSON.stringify(record))
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
}

async function unseal(env, purpose, encoded) {
  const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: text.encode(purpose) },
    await encryptionKey(env), bytes.subarray(12)
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

function getStored(env) {
  return env.DB.prepare('SELECT refresh_token FROM drive_auth WHERE id = 1').first('refresh_token');
}

export async function driveConnected(env) {
  return configured(env) && Boolean(await getStored(env));
}

async function exchange(env, params) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      ...params,
    }),
  });
  if (!response.ok) throw new Error('Google Drive 授权失败，请重新连接。');
  const result = await response.json();
  if (!result.access_token) throw new Error('Google Drive 授权不完整。');
  return result;
}

async function authorization(env) {
  const saved = await getStored(env);
  if (!saved || !configured(env)) throw new Error('请先连接 Google Drive。');
  if (cachedAccess?.saved === saved && cachedAccess.expires > Date.now()) return cachedAccess.header;
  const account = await unseal(env, 'drive', saved);
  const token = await exchange(env, { grant_type: 'refresh_token', refresh_token: account.refresh });
  cachedAccess = {
    saved,
    header: 'Bearer ' + token.access_token,
    expires: Date.now() + (token.expires_in - 60) * 1000,
  };
  return cachedAccess.header;
}

export async function driveHealth(env) {
  if (!await driveConnected(env)) return { status: 'disconnected' };
  try {
    const headers = { Authorization: await authorization(env) };
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=kind', { headers });
    await response.body?.cancel();
    if (!response.ok) return { status: 'offline' };
    return {
      status: 'ok',
      async check(id) {
        const file = await fetch(filesUrl + encodeURIComponent(id) + '?fields=trashed', { headers });
        if (!file.ok) {
          await file.body?.cancel();
          return 'unavailable';
        }
        return (await file.json()).trashed ? 'missing' : 'ok';
      }
    };
  } catch {
    return { status: 'offline' };
  }
}

async function finishConnection(request, env, url) {
  const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)diary_drive_state=([^;]+)/)?.[1];
  const code = url.searchParams.get('code');
  if (!cookie || !code) return false;
  const state = await unseal(env, 'oauth', cookie);
  if (state.expires <= Date.now() || state.nonce !== url.searchParams.get('state')) return false;
  const active = await env.DB.prepare(`SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.owner = 1`)
    .bind(state.sessionHash, Math.floor(Date.now() / 1000)).first();
  if (!active) return false;
  const token = await exchange(env, {
    grant_type: 'authorization_code', code, redirect_uri: url.origin + callbackPath,
  });
  if (!token.refresh_token || !token.scope?.split(' ').includes(scope)) return false;
  const about = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', {
    headers: { Authorization: 'Bearer ' + token.access_token },
  });
  if (!about.ok) return false;
  const accountId = (await about.json()).user?.permissionId;
  if (!accountId) return false;
  const saved = await getStored(env);
  if (saved && (await unseal(env, 'drive', saved)).accountId !== accountId) return false;
  const ciphertext = await seal(env, 'drive', { accountId, refresh: token.refresh_token });
  const result = await env.DB.prepare(`INSERT INTO drive_auth (id, refresh_token) VALUES (1, ?)
    ON CONFLICT (id) DO UPDATE SET refresh_token = excluded.refresh_token WHERE refresh_token = ?`)
    .bind(ciphertext, saved ?? null).run();
  return result.meta.changes === 1;
}

export async function handleDrive(request, env, user) {
  const url = new URL(request.url);
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const cookieFlags = '; Path=' + callbackPath + '; HttpOnly; SameSite=Lax' +
    (url.protocol === 'https:' ? '; Secure' : '');
  if (request.method === 'GET' && url.pathname === callbackPath) {
    let success = false;
    try {
      success = configured(env) && await finishConnection(request, env, url);
    } catch {
      // Keep the authorization code and upstream error details out of redirects and logs.
    }
    headers.set('Set-Cookie', 'diary_drive_state=; Max-Age=0' + cookieFlags);
    headers.set('Location', '/?drive=' + (success ? 'connected' : 'error'));
    return new Response(null, { status: 303, headers });
  }
  if (request.method !== 'POST' || url.pathname !== '/api/drive/connect') {
    return Response.json({ error: '找不到该操作。' }, { status: 404, headers });
  }
  const session = request.headers.get('Cookie')?.match(/(?:^|;\s*)story_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!user?.owner || !session || request.headers.get('Origin') !== url.origin) {
    return Response.json({ error: '请由手册创建者连接 Google Drive。' }, { status: 403, headers });
  }
  if (!configured(env)) {
    return Response.json({ error: '请先配置 Google 授权和加密密钥。' }, { status: 503, headers });
  }
  const hash = await crypto.subtle.digest('SHA-256', text.encode(session));
  const state = {
    nonce: crypto.randomUUID(),
    sessionHash: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''),
    expires: Date.now() + 600_000,
  };
  const value = await seal(env, 'oauth', state);
  headers.set('Set-Cookie', 'diary_drive_state=' + value + '; Max-Age=600' + cookieFlags);
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + callbackPath,
    response_type: 'code', scope, access_type: 'offline', prompt: 'consent', state: state.nonce,
  });
  return Response.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params }, { headers });
}

export async function uploadDrive(env, file, name) {
  const start = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: {
      Authorization: await authorization(env),
      'Content-Type': 'application/json',
      'X-Upload-Content-Type': file.type,
      'X-Upload-Content-Length': String(file.size),
    },
    body: JSON.stringify({ name }),
  });
  const location = start.headers.get('Location');
  if (!start.ok || !location) throw new Error('无法创建 Google Drive 文件。');
  const result = await fetch(location, {
    method: 'PUT', headers: { 'Content-Type': file.type }, body: file,
  });
  if (!result.ok) throw new Error('Google Drive 上传失败。');
  const { id } = await result.json();
  if (!id) throw new Error('Google Drive 上传未完成。');
  return id;
}

export async function readDrive(env, id, range) {
  const headers = new Headers({ Authorization: await authorization(env) });
  if (range) headers.set('Range', range);
  const response = await fetch(filesUrl + encodeURIComponent(id) + '?alt=media', { headers });
  const output = new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  for (const name of ['Content-Range', 'Accept-Ranges', 'Content-Type', 'Content-Length']) {
    if (response.headers.has(name)) output.set(name, response.headers.get(name));
  }
  if (!response.ok) {
    output.delete('Content-Length');
    return new Response(null, { status: response.status, headers: output });
  }
  return new Response(response.body, { status: response.status, headers: output });
}

export async function deleteDrive(env, id) {
  const response = await fetch(filesUrl + encodeURIComponent(id), {
    method: 'DELETE', headers: { Authorization: await authorization(env) },
  });
  if (!response.ok && response.status !== 404) throw new Error('Google Drive 文件删除失败。');
}
