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

function assetList(parent) {
  const key = parent === 'trips' ? 'trip_id' : 'entry_id';
  return `(SELECT json_group_array(json_object('id', id, 'mime', mime, 'url', coalesce(media_url, '/api/assets/' || id)))
    FROM gallery_assets WHERE ${key} = ${parent}.id) AS assets`;
}

async function readerState(env, user) {
  const { DB: db } = env;
  const mediaType = env.media
    ? ", (SELECT mime FROM media WHERE id = substr(entries.photo, 12)) AS photoMime"
    : '';
  const [members, entries, links, stickers, preferences, driveConnected, trips] = await Promise.all([
    db.prepare('SELECT id, name FROM users ORDER BY owner DESC, rowid').all(),
    db.prepare(`SELECT id, author_id AS authorId, date, title, body, mood, scope, photo, sticker ${mediaType},
        ${assetList('entries')},
        CASE WHEN author_id = ? AND scope = 'private' THEN
          (SELECT json_group_array(reader_id) FROM entry_readers WHERE entry_id = entries.id)
        END AS readers
      FROM entries WHERE author_id = ? OR scope = 'shared'
        OR EXISTS (SELECT 1 FROM entry_readers WHERE entry_id = entries.id AND reader_id = ?)
      ORDER BY date, rowid`).bind(user.id, user.id, user.id).all(),
    db.prepare('SELECT id, first_id AS first, second_id AS second FROM links').all(),
    db.prepare('SELECT id, name, url FROM stickers WHERE user_id = ? ORDER BY rowid').bind(user.id).all(),
    appearance(env, user),
    env.drive?.driveConnected(env),
    db.prepare(`SELECT id, author_id AS authorId, member_ids AS memberIds, origin AS "from", destination AS "to",
        start_date AS start, end_date AS "end", mode, note, ${assetList('trips')}
      FROM trips ORDER BY start_date, rowid`).all()
  ]);
  return json({
    user: presentUser(user), members: members.results,
    trips: trips.results.map(trip => ({
      ...trip, memberIds: JSON.parse(trip.memberIds), assets: JSON.parse(trip.assets)
    })),
    entries: entries.results.map(({ readers, ...entry }) => {
      entry.assets = JSON.parse(entry.assets);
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
    previous = await db.prepare(`SELECT photo, scope, EXISTS (SELECT 1 FROM gallery_assets WHERE entry_id = entries.id) AS hasAssets
      FROM entries WHERE id = ? AND author_id = ?`).bind(id, user.id).first();
    if (!previous) throw new ApiError(404, '找不到可编辑的日记。');
    if (previous.hasAssets && (sealed || scope !== previous.scope)) {
      throw new ApiError(409, '请先移除相册里的额外附件，再加密或切换日记本。');
    }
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

async function saveTrip(db, user, input) {
  const { memberIds, mode, note = '' } = input;
  const from = textField(input.from, '出发地', 64);
  const to = textField(input.to, '目的地', 64);
  const start = dateField(input.start);
  const end = dateField(input.end);
  if (end < start) throw new ApiError(400, '行程结束日期不能早于开始日期。');
  if (!['飞机', '高铁', '自驾', '汽车', '其他'].includes(mode)) throw new ApiError(400, '请选择出行方式。');
  if (typeof note !== 'string' || note.length > 2000) throw new ApiError(400, '备注最多 2000 个字符。');
  if (!Array.isArray(memberIds) || !memberIds.includes(user.id) || memberIds.some(id => typeof id !== 'string')) {
    throw new ApiError(400, '行程成员须包含本人。');
  }
  const members = JSON.stringify(memberIds);
  const count = await db.prepare('SELECT count(*) AS n FROM users WHERE id IN (SELECT value FROM json_each(?))')
    .bind(members).first('n');
  if (count !== memberIds.length) throw new ApiError(400, '成员不存在或重复。');
  const values = [members, from, to, start, end, mode, note.trim()];
  if (input.id) {
    const id = textField(input.id, '行程编号', 64);
    const result = await db.prepare(`UPDATE trips SET member_ids = ?, origin = ?, destination = ?, start_date = ?, end_date = ?, mode = ?, note = ?
      WHERE id = ? AND author_id = ?`).bind(...values, id, user.id).run();
    if (!result.meta.changes) throw new ApiError(404, '找不到可编辑的行程。');
    return json({ id });
  }
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO trips (id, author_id, member_ids, origin, destination, start_date, end_date, mode, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, user.id, ...values).run();
  return json({ id }, 201);
}

function inlineAsset(url, voice = false, limit = 1.25 * 1024 * 1024) {
  const format = voice ? /^data:(audio\/(?:webm|ogg|mp4))(?:;codecs=[\w.-]+)?;base64,/
    : /^data:(image\/(?:jpeg|png|gif|webp)|video\/(?:mp4|quicktime|webm));base64,/;
  const match = typeof url === 'string' && format.exec(url);
  if (!match) throw new ApiError(415, voice ? '请选择 WebM、Ogg 或 MP4 录音。' : '请上传常用格式的图片或视频。');
  const content = url.slice(match[0].length);
  const padding = content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0;
  if (content.length * 3 / 4 - padding > limit) throw new ApiError(413, limit === 350000 ? '照片不能超过 350 KB。' : '内嵌附件不能超过 1.25 MB。');
  if (content.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new ApiError(400, '附件格式错误。');
  const mime = match[1];
  const head = atob(content.slice(0, 16));
  const valid = {
    'audio/webm': head.startsWith('\x1a\x45\xdf\xa3'),
    'audio/ogg': head.startsWith('OggS'),
    'audio/mp4': head.slice(4) === 'ftyp',
    'image/jpeg': head.startsWith('\xff\xd8\xff'),
    'image/png': head.startsWith('\x89PNG\r\n\x1a\n'),
    'image/gif': /^GIF8[79]a/.test(head),
    'image/webp': head.startsWith('RIFF') && head.slice(8) === 'WEBP',
    'video/webm': head.startsWith('\x1a\x45\xdf\xa3'),
    'video/mp4': head.slice(4) === 'ftyp',
    'video/quicktime': head.slice(4) === 'ftyp'
  };
  if (!valid[mime]) throw new ApiError(415, '附件内容与文件类型不符。');
  return { content, mime };
}

async function addAsset(env, user, input) {
  const { tripId = null, entryId = null, url } = input;
  if (Boolean(tripId) === Boolean(entryId) || typeof url !== 'string') throw new ApiError(400, '请选择一个附件归属。');
  const db = env.DB;
  const parentId = textField(tripId || entryId, '归属编号', 64);
  const parent = tripId ? "SELECT 'shared' AS scope FROM trips WHERE id = ? AND author_id = ?"
    : "SELECT scope FROM entries WHERE id = ? AND author_id = ? AND body NOT GLOB 'BYOURS:1:*'";
  const scope = await db.prepare(parent).bind(parentId, user.id).first('scope');
  if (!scope) throw new ApiError(404, '只能给自己的行程和未加密日记添加附件。');
  let mediaUrl = null;
  let content = null;
  let mime;
  if (url.startsWith('/api/media/')) {
    mime = await env.media?.mediaMime(env, user, url, scope === 'private' ? 'private' : 'drive');
    if (!mime || !/^(image|video)\//.test(mime)) throw new ApiError(400, '无法使用此附件。');
    mediaUrl = url;
  } else {
    ({ content, mime } = inlineAsset(url));
  }
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO gallery_assets (id, trip_id, entry_id, mime, media_url, content)
    SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM (${parent}) WHERE scope = ?)`)
    .bind(id, tripId ? parentId : null, entryId ? parentId : null, mime, mediaUrl, content, parentId, user.id, scope).run();
  if (!result.meta.changes) throw new ApiError(409, '日记或行程已变动，请刷新后重试。');
  return json({ id }, 201);
}

async function readAsset(request, db, user, id) {
  const asset = await db.prepare(`SELECT a.content, a.mime FROM gallery_assets a
    LEFT JOIN entries e ON a.entry_id = e.id
    WHERE a.id = ? AND a.content IS NOT NULL AND (a.trip_id IS NOT NULL OR e.author_id = ? OR e.scope = 'shared'
      OR EXISTS (SELECT 1 FROM entry_readers WHERE entry_id = e.id AND reader_id = ?))`)
    .bind(id, user.id, user.id).first();
  if (!asset) throw new ApiError(404, '找不到附件。');
  return inlineResponse(request, asset);
}

function inlineResponse(request, asset) {
  const binary = atob(asset.content);
  const size = binary.length;
  const headers = new Headers({
    'Cache-Control': 'private, no-store', 'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Accept-Ranges': 'bytes'
  });
  const range = request.headers.get('Range');
  let start = 0;
  let end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416 });
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  const bytes = new Uint8Array(end - start + 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(start + i);
  return new Response(bytes, { status: range ? 206 : 200, headers });
}

async function promiseList(db, user, today) {
  const [days, wishes, letters] = await Promise.all([
    db.prepare(`SELECT id, author_id AS authorId, title, date, kind,
      CASE WHEN photo IS NOT NULL THEN '/api/promises/days/' || id || '/photo' END AS photo
      FROM promise_days ORDER BY date`).all(),
    db.prepare(`SELECT w.id, w.author_id AS authorId, w.title, w.date, w.done, w.note,
      w.trip_id AS tripId, e.id AS entryId,
      CASE WHEN w.photo IS NOT NULL THEN '/api/promises/wishes/' || w.id || '/photo' END AS photo
      FROM promise_wishes w LEFT JOIN entries e ON e.id = w.entry_id AND e.scope = 'shared'
      AND e.body NOT GLOB 'BYOURS:1:*' ORDER BY w.done, w.rowid DESC`).all(),
    db.prepare(`SELECT id, author_id AS authorId, recipient_id AS recipientId, title, date, joint,
      partner_text IS NOT NULL AS contributed, CASE WHEN date <= ? THEN text END AS text,
      CASE WHEN date <= ? THEN partner_text END AS partnerText, photo IS NOT NULL AS hasPhoto,
      EXISTS (SELECT 1 FROM letter_audio WHERE letter_id = id) AS hasAudio
      FROM promise_letters WHERE author_id = ? OR recipient_id = ? ORDER BY date`)
      .bind(today, today, user.id, user.id).all()
  ]);
  return json({
    today, days: days.results,
    wishes: wishes.results.map(w => ({ ...w, done: Boolean(w.done) })),
    letters: letters.results.map(({ joint, contributed, text, partnerText, hasPhoto, hasAudio, ...letter }) => {
      const opened = letter.date <= today;
      const path = '/api/promises/letters/' + letter.id;
      return { ...letter, joint: Boolean(joint), contributed: Boolean(contributed), opened,
        ...(opened && { text, partnerText, photo: hasPhoto ? path + '/photo' : null, audio: hasAudio ? path + '/audio' : null }) };
    })
  });
}

async function saveWish(db, user, input, id) {
  const entry = input.entryId ? textField(input.entryId, '日记编号', 64) : null;
  const trip = input.tripId ? textField(input.tripId, '行程编号', 64) : null;
  if (entry && !await db.prepare("SELECT id FROM entries WHERE id = ? AND scope = 'shared' AND body NOT GLOB 'BYOURS:1:*'")
    .bind(entry).first()) throw new ApiError(400, '只能关联共享日记。');
  if (trip && !await db.prepare('SELECT id FROM trips WHERE id = ?').bind(trip).first()) {
    throw new ApiError(400, '找不到关联行程。');
  }
  if (!id) {
    const title = textField(input.title, '愿望', 100);
    const date = input.date ? dateField(input.date) : '';
    id = crypto.randomUUID();
    await db.prepare('INSERT INTO promise_wishes (id, author_id, title, date, entry_id, trip_id) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, user.id, title, date, entry, trip).run();
    return json({ id }, 201);
  }
  const { done, note = '' } = input;
  if (typeof done !== 'boolean') throw new ApiError(400, '请指定愿望完成状态。');
  if (typeof note !== 'string' || note.length > 2000) throw new ApiError(400, '感想最多 2000 个字符。');
  const result = await db.prepare(`UPDATE promise_wishes SET done = ?, note = ?, photo = ?,
    entry_id = CASE WHEN ? THEN ? ELSE entry_id END, trip_id = CASE WHEN ? THEN ? ELSE trip_id END
    WHERE id = ? AND done <> ?`)
    .bind(Number(done), done ? note.trim() : '', done ? promisePhoto(input.photo) : null,
      Number('entryId' in input), entry, Number('tripId' in input), trip, id, Number(done)).run();
  if (!result.meta.changes) throw new ApiError(409, '愿望已变更，请刷新。');
  return json({ id });
}

function promisePhoto(photo) {
  if (!photo) return null;
  const asset = inlineAsset(photo, false, 350000);
  if (asset.mime !== 'image/jpeg') throw new ApiError(415, '请选择 JPEG 图片。');
  return asset.content;
}

async function saveLetter(db, user, input, today, id) {
  if (id) {
    const text = textField(input.text, '共同信件正文', 12000);
    const result = await db.prepare(`UPDATE promise_letters SET partner_text = ? WHERE id = ? AND recipient_id = ?
      AND date > ? AND joint = 1 AND partner_text IS NULL`).bind(text, id, user.id, today).run();
    if (!result.meta.changes) throw new ApiError(404, '找不到可续写的信件。');
    return json({ id });
  }
  const title = textField(input.title, '信件标题', 100);
  const date = dateField(input.date);
  if (date <= today) throw new ApiError(400, '请选择明天或更晚的日期开启。');
  const recipient = textField(input.recipientId, '收信人', 64);
  if (!await db.prepare('SELECT id FROM users WHERE id = ?').bind(recipient).first()) {
    throw new ApiError(400, '找不到收信人。');
  }
  const { joint = false, text = '' } = input;
  if (typeof joint !== 'boolean' || (joint && recipient === user.id)) throw new ApiError(400, '请邀请另一位成员共同写信。');
  const photo = promisePhoto(input.photo);
  const voice = input.audio ? inlineAsset(input.audio, true, 1250000) : null;
  if (typeof text !== 'string' || text.length > 12000) throw new ApiError(400, '信件正文最多 12000 个字符。');
  if (!text.trim() && !photo && !voice) throw new ApiError(400, '请写下文字或添加照片、语音。');
  id = crypto.randomUUID();
  const statements = [db.prepare(`INSERT INTO promise_letters (id, author_id, recipient_id, title, date, text, joint, photo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, user.id, recipient, title, date, text.trim(), Number(joint), photo)];
  if (voice) statements.push(db.prepare('INSERT INTO letter_audio (letter_id, mime, content) VALUES (?, ?, ?)')
    .bind(id, voice.mime, voice.content));
  await db.batch(statements);
  return json({ id }, 201);
}

async function promises(request, db, user, collection, id, media) {
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const { method } = request;
  if (!collection && method === 'GET') return promiseList(db, user, today);
  const letter = collection === 'letters';
  if (media && method === 'GET' && (letter || media === 'photo')) {
    const query = media === 'audio'
      ? 'SELECT mime, content FROM promise_letters JOIN letter_audio ON letter_id = id WHERE id = ?'
      : `SELECT 'image/jpeg' AS mime, photo AS content FROM promise_${collection} WHERE id = ? AND photo IS NOT NULL`;
    const asset = letter
      ? await db.prepare(query + ' AND date <= ? AND (author_id = ? OR recipient_id = ?)').bind(id, today, user.id, user.id).first()
      : await db.prepare(query).bind(id).first();
    if (!asset) throw new ApiError(404, '找不到附件。');
    return inlineResponse(request, asset);
  }
  if (!media && id && method === 'DELETE') {
    const query = `DELETE FROM promise_${collection} WHERE id = ? AND author_id = ?`;
    const result = letter ? await db.prepare(query + ' AND date > ? AND partner_text IS NULL').bind(id, user.id, today).run()
      : await db.prepare(query).bind(id, user.id).run();
    if (!result.meta.changes) throw new ApiError(404, '找不到可删除的记录。');
    return json({ id });
  }
  if (!media && method === 'POST') {
    const input = await readJson(request);
    if (letter) return saveLetter(db, user, input, today, id);
    if (collection === 'wishes') return saveWish(db, user, input, id);
    if (collection === 'days' && !id) {
      const title = textField(input.title, '纪念日名称', 100);
      const date = dateField(input.date);
      if (!['love', 'meet', 'annual', 'once'].includes(input.kind)) throw new ApiError(400, '请选择纪念日类型。');
      id = crypto.randomUUID();
      await db.prepare('INSERT INTO promise_days (id, author_id, title, date, kind, photo) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, user.id, title, date, input.kind, promisePhoto(input.photo)).run();
      return json({ id }, 201);
    }
  }
  throw new ApiError(404, '找不到约定。');
}

async function interact(request, db, user, entryId, action, commentId, audio) {
  const { method } = request;
  const input = method === 'POST' ? await readJson(request) : null;
  const entry = await db.prepare(`SELECT id FROM entries WHERE id = ? AND body NOT GLOB 'BYOURS:1:*'
    AND (author_id = ? OR scope = 'shared' OR EXISTS (
      SELECT 1 FROM entry_readers WHERE entry_id = entries.id AND reader_id = ?))`)
    .bind(entryId, user.id, user.id).first();
  if (!entry) throw new ApiError(404, '找不到可互动的日记。');
  if (action === 'interactions' && method === 'GET') {
    const [comments, reactions] = await Promise.all([
      db.prepare(`SELECT c.id, c.user_id AS userId, u.name, c.text, c.created_at AS createdAt,
        CASE WHEN c.mime IS NOT NULL THEN '/api/entries/' || c.entry_id || '/comments/' || c.id || '/audio' END AS audioUrl
        FROM entry_comments c JOIN users u ON u.id = c.user_id WHERE c.entry_id = ? ORDER BY c.created_at`)
        .bind(entryId).all(),
      db.prepare('SELECT user_id AS userId, emoji FROM entry_reactions WHERE entry_id = ?').bind(entryId).all()
    ]);
    return json({ comments: comments.results, reactions: reactions.results });
  }
  if (action === 'reaction' && method === 'POST') {
    if (input.emoji === '') {
      await db.prepare('DELETE FROM entry_reactions WHERE entry_id = ? AND user_id = ?').bind(entryId, user.id).run();
    } else {
      if (!['❤️', '🫂', '😄', '🥹', '👍'].includes(input.emoji)) throw new ApiError(400, '请选择有效的回应。');
      await db.prepare(`INSERT INTO entry_reactions (entry_id, user_id, emoji) VALUES (?, ?, ?)
        ON CONFLICT (entry_id, user_id) DO UPDATE SET emoji = excluded.emoji`).bind(entryId, user.id, input.emoji).run();
    }
    return json({ ok: true });
  }
  if (action === 'comments' && !commentId && method === 'POST') {
    const voice = input.audio ? inlineAsset(input.audio, true) : null;
    const text = voice && !input.text ? '' : textField(input.text, '留言', 500);
    const id = crypto.randomUUID();
    await db.prepare(`INSERT INTO entry_comments (id, entry_id, user_id, text, mime, content, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(id, entryId, user.id, text, voice?.mime ?? null, voice?.content ?? null,
      new Date().toISOString()).run();
    return json({ id }, 201);
  }
  if (audio && method === 'GET') {
    const voice = await db.prepare('SELECT mime, content FROM entry_comments WHERE entry_id = ? AND id = ? AND mime IS NOT NULL')
      .bind(entryId, commentId).first();
    if (!voice) throw new ApiError(404, '找不到语音。');
    return inlineResponse(request, voice);
  }
  if (commentId && !audio && method === 'DELETE') {
    const result = await db.prepare('DELETE FROM entry_comments WHERE entry_id = ? AND id = ? AND user_id = ?')
      .bind(entryId, commentId, user.id).run();
    if (!result.meta.changes) throw new ApiError(404, '找不到可删除的留言。');
    return json({ ok: true });
  }
  throw new ApiError(405, '不支持该操作。');
}

async function deleteWithAssets(env, user, id, trip) {
  const table = trip ? 'trips' : 'entries';
  const key = trip ? 'trip_id' : 'entry_id';
  const { results } = await env.DB.prepare(`SELECT media_url FROM gallery_assets WHERE ${key} = ? AND media_url IS NOT NULL`).bind(id).all();
  const deleted = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND author_id = ? RETURNING ${trip ? 'id' : 'photo'}`)
    .bind(id, user.id).first();
  if (!deleted) throw new ApiError(404, trip ? '找不到可删除的行程。' : '找不到可删除的日记。');
  await releaseMedia(env, user, deleted.photo);
  for (const asset of results) await releaseMedia(env, user, asset.media_url);
  return json({ ok: true });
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

  const promise = /^\/api\/promises(?:\/(days|letters|wishes)(?:\/([^/]+)(?:\/(photo|audio))?)?)?$/.exec(path);
  if (promise) return promises(request, db, user, ...promise.slice(1));
  if (method === 'POST' && path === '/api/entries') return saveEntry(env, user, await readJson(request));
  const interaction = /^\/api\/entries\/([^/]+)\/(?:(interactions|reaction)|comments\/([^/]+)(\/audio)?|comments)$/.exec(path);
  if (interaction) {
    const [, entryId, action, commentId, audio] = interaction;
    return interact(request, db, user, entryId, action || 'comments', commentId, audio);
  }
  if (method === 'DELETE' && path.startsWith('/api/entries/')) {
    return deleteWithAssets(env, user, path.slice('/api/entries/'.length), false);
  }
  if (method === 'POST' && path === '/api/trips') return saveTrip(db, user, await readJson(request));
  if (method === 'DELETE' && path.startsWith('/api/trips/')) {
    return deleteWithAssets(env, user, path.slice('/api/trips/'.length), true);
  }
  if (method === 'POST' && path === '/api/assets') return addAsset(env, user, await readJson(request));
  if (method === 'GET' && path.startsWith('/api/assets/')) {
    return readAsset(request, db, user, path.slice('/api/assets/'.length));
  }
  if (method === 'DELETE' && path.startsWith('/api/assets/')) {
    const result = await db.prepare(`DELETE FROM gallery_assets WHERE id = ? AND (
      EXISTS (SELECT 1 FROM entries WHERE id = gallery_assets.entry_id AND author_id = ?)
      OR EXISTS (SELECT 1 FROM trips WHERE id = gallery_assets.trip_id AND author_id = ?)
    ) RETURNING media_url`).bind(path.slice('/api/assets/'.length), user.id, user.id).first();
    if (!result) throw new ApiError(404, '找不到可删除的附件。');
    await releaseMedia(env, user, result.media_url);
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
