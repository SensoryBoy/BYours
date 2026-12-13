const SESSION_AGE = 14 * 24 * 60 * 60;
const INVITE_AGE = 24 * 60 * 60;
const IMAGE_LIMIT = 1_450_000;
const COOKIE = 'story_session';
const DEFAULT_APPEARANCE = { background: null, opacity: 24, fit: 'contain' };
const encoder = new TextEncoder();

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, cookie) {
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (cookie) headers['Set-Cookie'] = cookie;
  return Response.json(data, { status, headers });
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(size) {
  return hex(crypto.getRandomValues(new Uint8Array(size)));
}

async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  // 100,000 iterations also fit the Web Crypto limit on deployed Workers.
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100_000 }, key, 256));
}

function equalHash(first, second) {
  let mismatch = first.length ^ second.length;
  for (let i = 0; i < first.length; i++) mismatch |= first.charCodeAt(i) ^ second.charCodeAt(i);
  return mismatch === 0;
}

function sessionCookie(request, token, age) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${secure}`;
}

function sessionToken(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)story_session=([a-f0-9]{64})(?:;|$)/)?.[1];
}

function presentUser(user) {
  return { id: user.id, name: user.name, owner: Boolean(user.owner) };
}

function textField(value, label, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw new ApiError(400, `${label}须填写，最多 ${max} 个字符。`);
  return text;
}

function dateField(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(400, '请选择有效的日期。');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ApiError(400, '请选择有效的日期。');
  }
  return value;
}

function imageField(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > IMAGE_LIMIT ||
      !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new ApiError(400, '请选择较小的 PNG、JPEG、WebP 或 GIF 图片。');
  }
  return value;
}

async function readJson(request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, '请使用 JSON 提交。');
  }
  const length = Number(request.headers.get('Content-Length'));
  if (length > 3_000_000) throw new ApiError(413, '提交的图片太大。');
  let value;
  try { value = await request.json(); }
  catch { throw new ApiError(400, '提交内容格式无效。'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, '提交内容格式无效。');
  }
  return value;
}

async function signIn(request, db, user, now) {
  const token = randomHex(32);
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await digest(token), user.id, now + SESSION_AGE).run();
  return json({ user: presentUser(user) }, 200, sessionCookie(request, token, SESSION_AGE));
}

async function authenticate(request, env, path, now) {
  const { DB: db } = env;
  const input = await readJson(request);
  const name = textField(input.name, '名字', 32);
  const password = input.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new ApiError(400, '密码须为 8 至 128 个字符。');
  }

  if (path === '/api/login') {
    const existing = await db.prepare('SELECT id, name, owner, salt, password_hash FROM users WHERE name = ?')
      .bind(name).first();
    const hash = await passwordHash(password, existing?.salt ?? 'missing-account');
    if (!existing || !equalHash(hash, existing.password_hash)) throw new ApiError(401, '名字或密码不正确。');
    return signIn(request, db, existing, now);
  }

  const user = { id: crypto.randomUUID(), name, owner: path === '/api/setup' };
  if (user.owner && env.ALLOW_SETUP !== '1') throw new ApiError(403, '站点尚未开放初始化。');
  if (user.owner && env.SETUP_CODE && !equalHash(await digest(String(input.setupCode || '')), await digest(env.SETUP_CODE))) {
    throw new ApiError(403, '创建口令不正确。');
  }
  const salt = randomHex(16);
  const hash = await passwordHash(password, salt);

  if (user.owner) {
    const result = await db.prepare(`INSERT OR IGNORE INTO users (id, name, salt, password_hash, owner)
      SELECT ?, ?, ?, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM users)`)
      .bind(user.id, name, salt, hash).run();
    if (!result.meta.changes) throw new ApiError(409, '站点已初始化，请直接登录。');
  } else {
    const code = textField(input.code, '邀请码', 32).toLowerCase();
    const result = await db.prepare(`INSERT OR IGNORE INTO users (id, name, salt, password_hash, owner, invitation)
      SELECT ?, ?, ?, ?, 0, code_hash FROM invites WHERE code_hash = ? AND expires_at > ?`)
      .bind(user.id, name, salt, hash, await digest(code), now).run();
    if (!result.meta.changes) throw new ApiError(409, '邀请码无效、已使用，或该名字已占用。');
  }
  return signIn(request, db, user, now);
}

async function appearance(env, user) {
  const saved = await env.DB.prepare('SELECT background, opacity, fit FROM appearances WHERE user_id = ?')
    .bind(user.id).first();
  return saved ?? { ...DEFAULT_APPEARANCE, background: user.owner ? env.INITIAL_BACKGROUND ?? null : null };
}

async function readerState(env, user) {
  const { DB: db } = env;
  const mediaType = env.media
    ? ", (SELECT mime FROM media WHERE id = substr(entries.photo, 12)) AS photoMime"
    : '';
  const [members, entries, links, stickers, preferences, driveConnected] = await Promise.all([
    db.prepare('SELECT id, name FROM users ORDER BY owner DESC, rowid').all(),
    db.prepare(`SELECT id, author_id AS authorId, date, title, body, mood, scope, photo, sticker ${mediaType},
        CASE WHEN author_id = ? AND scope = 'private' THEN
          (SELECT json_group_array(reader_id) FROM entry_readers WHERE entry_id = entries.id)
        END AS readers
      FROM entries WHERE author_id = ? OR scope = 'shared'
        OR EXISTS (SELECT 1 FROM entry_readers WHERE entry_id = entries.id AND reader_id = ?)
      ORDER BY date, rowid`).bind(user.id, user.id, user.id).all(),
    db.prepare('SELECT id, first_id AS first, second_id AS second FROM links').all(),
    db.prepare('SELECT id, name, url FROM stickers WHERE user_id = ? ORDER BY rowid').bind(user.id).all(),
    appearance(env, user),
    env.drive?.driveConnected(env)
  ]);
  return json({
    user: presentUser(user), members: members.results,
    entries: entries.results.map(({ readers, ...entry }) => {
      if (readers) entry.readerIds = JSON.parse(readers);
      return entry;
    }),
    links: links.results, stickers: stickers.results, appearance: preferences,
    mediaEnabled: Boolean(env.media), r2Enabled: Boolean(env.THUMBNAILS), driveConnected: Boolean(driveConnected)
  });
}

async function mediaField(env, user, value, type, storage) {
  if (!env.media || !value || !String(value).startsWith('/api/media/')) return imageField(value);
  if (!await env.media.validateMedia(env, user, value, type, storage)) {
    throw new ApiError(400, '无法使用这份附件，请重新选择文件。');
  }
  return value;
}

const sealedPrefix = 'BYOURS:1:';

async function sealedPhoto(env, user, input) {
  if (input.body === sealedPrefix + 'drive') {
    if (!await env.media?.validateMedia(env, user, input.photo, 'sealed', 'drive')) {
      throw new ApiError(400, '请选择自己上传的加密文件。');
    }
    return input.photo;
  }
  const data = typeof input.body === 'string' && input.body.startsWith(sealedPrefix)
    ? input.body.slice(sealedPrefix.length) : '';
  if (input.photo != null || data.length < 60 || data.length > IMAGE_LIMIT || data.length % 4 ||
      (data.length === 60 && data.endsWith('==')) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    throw new ApiError(400, '加密内容格式无效或超出容量。');
  }
  return null;
}

async function saveEntry(env, user, input) {
  const db = env.DB;
  const { id, scope, readerIds = [] } = input;
  if (!Array.isArray(readerIds) || readerIds.some(reader => typeof reader !== 'string' || reader === user.id)) {
    throw new ApiError(400, '请选择其他成员作为读者。');
  }
  const sealed = input.sealed === true;
  if (sealed && (scope !== 'private' || readerIds.length || input.sticker != null)) {
    throw new ApiError(400, '加密日记仅本人可见，不能附带未加密的表情。');
  }
  const readers = JSON.stringify(readerIds);
  if (readerIds.length) {
    if (scope !== 'private') throw new ApiError(400, '只有私密日记可以指定读者。');
    const members = await db.prepare('SELECT count(*) AS n FROM users WHERE id IN (SELECT value FROM json_each(?))')
      .bind(readers).first();
    if (members.n !== readerIds.length) throw new ApiError(400, '读者不存在或重复，请重新选择。');
  }
  const date = dateField(input.date);
  const title = sealed ? '加密日记' : textField(input.title, '标题', 120);
  const body = sealed ? input.body : textField(input.body, '正文', 20_000);
  if (!sealed && body.startsWith(sealedPrefix)) throw new ApiError(400, '正文不能以加密标记开头。');
  const mood = sealed ? '已锁定' : textField(input.mood ?? '平静', '心情', 24);
  const photo = sealed ? await sealedPhoto(env, user, input)
    : await mediaField(env, user, input.photo, undefined, scope === 'private' ? 'private' : 'drive');
  const sticker = await mediaField(env, user, input.sticker, 'image');
  if ((photo?.length ?? 0) + (sticker?.length ?? 0) > IMAGE_LIMIT) {
    throw new ApiError(413, '封面与表情包的总大小超出上限。');
  }
  if (scope !== 'private' && scope !== 'shared') throw new ApiError(400, '请选择日记的可见范围。');
  const values = [date, title, body, mood, scope, photo, sticker];
  const updating = id !== undefined && id !== null && id !== '';
  const entryId = updating ? id : crypto.randomUUID();
  const statements = [];
  let previous;
  if (updating) {
    if (typeof id !== 'string') throw new ApiError(400, '日记编号无效。');
    previous = await db.prepare('SELECT photo FROM entries WHERE id = ? AND author_id = ?').bind(id, user.id).first();
    if (!previous) throw new ApiError(404, '找不到可编辑的日记。');
    statements.push(db.prepare(`UPDATE entries SET date = ?, title = ?, body = ?, mood = ?, scope = ?, photo = ?, sticker = ?
      WHERE id = ? AND author_id = ? AND (? OR body NOT GLOB 'BYOURS:1:*')`).bind(...values, id, user.id, Number(sealed)));
    statements.push(db.prepare('DELETE FROM entry_readers WHERE entry_id = ?').bind(id));
  } else {
    statements.push(db.prepare(`INSERT INTO entries (id, author_id, date, title, body, mood, scope, photo, sticker)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(entryId, user.id, ...values));
  }
  if (readerIds.length) {
    statements.push(db.prepare(`INSERT INTO entry_readers (entry_id, reader_id)
      SELECT entries.id, value FROM entries, json_each(?) WHERE entries.id = ? AND author_id = ?
        AND scope = 'private' AND body NOT GLOB 'BYOURS:1:*'`)
      .bind(readers, entryId, user.id));
  }
  const [result] = await db.batch(statements);
  if (!result.meta.changes) throw new ApiError(404, '找不到可编辑的日记。');
  if (previous?.photo !== photo) await releaseMedia(env, user, previous?.photo);
  return json({ id: entryId }, updating ? 200 : 201);
}

async function createLink(db, user, input) {
  const [first, second] = [textField(input.first, '第一篇日记', 64), textField(input.second, '第二篇日记', 64)].sort();
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO links (id, first_id, second_id)
    SELECT ?, a.id, b.id FROM entries a JOIN entries b ON a.date = b.date
    WHERE a.id = ? AND b.id = ? AND a.author_id <> b.author_id
      AND a.scope = 'shared' AND b.scope = 'shared' AND ? IN (a.author_id, b.author_id)
      AND NOT EXISTS (SELECT 1 FROM links WHERE first_id IN (a.id, b.id) OR second_id IN (a.id, b.id))`)
    .bind(id, first, second, user.id).run();
  if (!result.meta.changes) throw new ApiError(409, '请选择两位成员在同一天写的共享日记，每篇只扣一次。');
  return json({ id, first, second }, 201);
}

async function releaseMedia(env, user, url) {
  if (!env.media || !url?.startsWith('/api/media/')) return;
  env.waitUntil(env.media.cleanupMedia(env, user, url));
}

async function handle(request, env) {
  const { DB: db } = env;
  const { pathname: path, origin } = new URL(request.url);
  const { method } = request;
  const now = Math.floor(Date.now() / 1000);
  const from = request.headers.get('Origin');
  if (method !== 'GET' && from && from !== origin) throw new ApiError(403, '请求来源无效。');
  if (env.drive && path === '/api/drive/callback') return env.drive.handleDrive(request, env, null);

  if (method === 'POST' && ['/api/setup', '/api/login', '/api/join'].includes(path)) {
    return authenticate(request, env, path, now);
  }

  const token = sessionToken(request);
  const tokenHash = token ? await digest(token) : null;
  const user = tokenHash ? await db.prepare(`SELECT u.id, u.name, u.owner FROM users u
    JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?`)
    .bind(tokenHash, now).first() : null;

  if (method === 'GET' && path === '/api/state') {
    if (user) return readerState(env, user);
    const owner = await db.prepare('SELECT id FROM users WHERE owner = 1').first();
    return json({ user: null, needsSetup: env.ALLOW_SETUP === '1' && !owner, setupProtected: Boolean(env.SETUP_CODE) });
  }
  if (!user) throw new ApiError(401, '请先登录。');

  if (method === 'GET' && path === '/api/health') {
    const offset = Number(new URL(request.url).searchParams.get('offset'));
    if (!Number.isSafeInteger(offset) || offset < 0) throw new ApiError(400, '分页位置无效。');
    if (!env.media) return json({ drive: 'local', files: [], more: false });
    return json(await env.media.mediaHealth(env, user, offset));
  }
  if (env.drive && path.startsWith('/api/drive/')) return env.drive.handleDrive(request, env, user);
  if (env.media && (path === '/api/media' || path.startsWith('/api/media/'))) {
    if (method !== 'GET' && from !== origin) throw new ApiError(403, '请从日记本上传。');
    return env.media.handleMedia(request, env, user);
  }

  if (method === 'POST' && path === '/api/logout') {
    await readJson(request);
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return json({ ok: true }, 200, sessionCookie(request, '', 0));
  }

  if (method === 'POST' && path === '/api/invites') {
    await readJson(request);
    if (!user.owner) throw new ApiError(403, '只有手册创建者可以邀请成员。');
    const code = randomHex(8);
    await db.prepare('INSERT INTO invites (code_hash, expires_at) VALUES (?, ?)')
      .bind(await digest(code), now + INVITE_AGE).run();
    return json({ code }, 201);
  }

  if (method === 'POST' && path === '/api/entries') return saveEntry(env, user, await readJson(request));
  if (method === 'DELETE' && path.startsWith('/api/entries/')) {
    const result = await db.prepare('DELETE FROM entries WHERE id = ? AND author_id = ? RETURNING photo')
      .bind(path.slice('/api/entries/'.length), user.id).first();
    if (!result) throw new ApiError(404, '找不到可删除的日记。');
    await releaseMedia(env, user, result.photo);
    return json({ ok: true });
  }

  if (method === 'POST' && path === '/api/links') return createLink(db, user, await readJson(request));
  if (method === 'DELETE' && path.startsWith('/api/links/')) {
    const result = await db.prepare(`DELETE FROM links WHERE id = ? AND EXISTS
      (SELECT 1 FROM entries e WHERE e.id IN (links.first_id, links.second_id) AND e.author_id = ?)`)
      .bind(path.slice('/api/links/'.length), user.id).run();
    if (!result.meta.changes) throw new ApiError(404, '找不到可解开的纽扣。');
    return json({ ok: true });
  }

  if (method === 'GET' && path === '/api/appearance') return json(await appearance(env, user));
  if (method === 'POST' && path === '/api/appearance') {
    const input = await readJson(request);
    const background = await mediaField(env, user, input.background, 'image', 'private');
    const previous = await appearance(env, user);
    const { opacity, fit } = input;
    if (!Number.isInteger(opacity) || opacity < 0 || opacity > 100 || (fit !== 'contain' && fit !== 'cover')) {
      throw new ApiError(400, '请选择有效的图片适配方式和不透明度。');
    }
    await db.prepare(`INSERT INTO appearances (user_id, background, opacity, fit) VALUES (?, ?, ?, ?)
      ON CONFLICT (user_id) DO UPDATE SET background = excluded.background, opacity = excluded.opacity, fit = excluded.fit`)
      .bind(user.id, background, opacity, fit).run();
    if (previous.background !== background) await releaseMedia(env, user, previous.background);
    return json({ background, opacity, fit });
  }

  if (method === 'POST' && path === '/api/stickers') {
    const input = await readJson(request);
    const id = crypto.randomUUID();
    const name = textField(input.name, '表情包名称', 24);
    const url = await mediaField(env, user, input.url, 'image', 'private');
    if (!url) throw new ApiError(400, '请选择表情包图片。');
    await db.prepare('INSERT INTO stickers (id, user_id, name, url) VALUES (?, ?, ?, ?)')
      .bind(id, user.id, name, url).run();
    return json({ id, name, url }, 201);
  }

  throw new ApiError(404, '找不到这个页面。');
}

export async function handleApi(request, env) {
  try {
    return await handle(request, env);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    return json({ error: '服务器暂时无法保存，请稍后重试。' }, 500);
  }
}

export { handleApi as handleAPI };
