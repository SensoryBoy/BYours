import { uploadDrive, readDrive, deleteDrive, driveHealth } from './drive.mjs';

const fileLimit = 25 * 1024 * 1024;
const sealedType = 'application/octet-stream';
const thumbnailLimit = 512 * 1024;
const mediaPath = /^\/api\/media\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(\/thumb)?$/;
const formats = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/gif', 'gif'], ['image/webp', 'webp'],
  ['video/mp4', 'mp4'], ['video/webm', 'webm'], ['video/quicktime', 'mov']
]);

function mediaError(status, error) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function originalId(url) {
  const match = typeof url === 'string' && mediaPath.exec(url);
  return match && !match[2] ? match[1] : null;
}

export async function mediaMime(env, user, url, storage) {
  const id = originalId(url);
  if (!id || !user) return null;
  const item = await env.DB.prepare('SELECT mime, storage FROM media WHERE id = ? AND owner_id = ? AND deleting = 0')
    .bind(id, user.id).first();
  return !item || (storage && item.storage !== storage) ? null : item.mime;
}

export async function validateMedia(env, user, url, expectedType, storage) {
  const mime = await mediaMime(env, user, url, storage);
  if (expectedType === 'sealed') return mime === sealedType;
  return Boolean(mime && mime !== sealedType && (!expectedType || mime.startsWith(expectedType + '/')));
}

async function originalStatus(env, drive, item) {
  if (!item.id) return 'missing';
  try {
    if (item.storage === 'drive') {
      return drive.status === 'ok' ? await drive.check(item.drive_id) : 'unavailable';
    }
    if (!env.THUMBNAILS) return 'unavailable';
    return await env.THUMBNAILS.head('originals/' + item.id) ? 'ok' : 'missing';
  } catch {
    return 'unavailable';
  }
}

export async function mediaHealth(env, user, offset) {
  const limit = 20;
  const { results } = await env.DB.prepare(`WITH attachments AS (
    SELECT id AS entryId, photo AS url, 0 AS slot FROM entries WHERE author_id = ?1 AND photo GLOB '/api/media/*'
    UNION ALL
    SELECT id, sticker, 1 FROM entries WHERE author_id = ?1 AND sticker GLOB '/api/media/*'
    UNION ALL
    SELECT e.id, a.media_url, a.rowid + 2 FROM gallery_assets a JOIN entries e ON e.id = a.entry_id
    WHERE e.author_id = ?1 AND a.media_url IS NOT NULL
  )
  SELECT a.entryId, m.id, m.storage, m.drive_id FROM attachments a
  LEFT JOIN media m ON m.id = substr(a.url, 12) AND m.owner_id = ?1 AND m.deleting = 0
  ORDER BY a.entryId, a.slot LIMIT ?2 OFFSET ?3`).bind(user.id, limit + 1, offset).all();
  const drive = await driveHealth(env);
  const more = results.length > limit;
  if (more) results.pop();
  const files = [];
  for (let i = 0; i < results.length; i += 4) {
    files.push(...await Promise.all(results.slice(i, i + 4).map(async item => ({
      entryId: item.entryId, status: await originalStatus(env, drive, item)
    }))));
  }
  return { drive: drive.status, files, more, nextOffset: more ? offset + limit : undefined };
}

async function validFormat(file) {
  if (!file?.size || !formats.has(file.type)) return false;
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const prefix = String.fromCharCode(...bytes);
  switch (file.type) {
    case 'image/jpeg': return prefix.startsWith('\xff\xd8\xff');
    case 'image/png': return prefix.startsWith('\x89PNG\r\n\x1a\n');
    case 'image/gif': return prefix.startsWith('GIF87a') || prefix.startsWith('GIF89a');
    case 'image/webp': return prefix.startsWith('RIFF') && prefix.slice(8) === 'WEBP';
    case 'video/webm': return prefix.startsWith('\x1a\x45\xdf\xa3');
    default: return prefix.slice(4, 8) === 'ftyp';
  }
}

async function upload(request, env, user) {
  if (!request.headers.get('Content-Type')?.startsWith('multipart/form-data;')) {
    return mediaError(415, '请使用文件表单上传。');
  }
  const limit = fileLimit + thumbnailLimit + 16384;
  if (Number(request.headers.get('Content-Length')) > limit) return mediaError(413, '文件超过 25 MB。');
  let form;
  try {
    form = await request.formData();
  } catch {
    return mediaError(400, '无法读取上传的文件。');
  }
  const file = form.get('file');
  const thumbnail = form.get('thumbnail');
  const sealed = form.get('storage') === 'sealed';
  const storage = sealed ? 'drive' : form.get('storage');
  if (storage !== 'private' && storage !== 'drive') return mediaError(400, '请选择文件存储方式。');
  if (storage === 'private' && !env.THUMBNAILS) return mediaError(400, '未启用私密文件存储，请直接在日记内保存照片。');
  if (file?.size > fileLimit + (sealed ? 128 * 1024 : 0)) return mediaError(413, '文件超过 25 MB。');
  if (sealed) {
    if (file?.type !== sealedType || file.size < 44 || form.has('thumbnail')) {
      return mediaError(415, '请上传不含缩略图的加密文件。');
    }
  } else if (!await validFormat(file)) return mediaError(415, '请选择 JPG、PNG、GIF、WebP、MP4、MOV 或 WebM 文件。');
  if (thumbnail && (thumbnail.size > thumbnailLimit || thumbnail.type !== 'image/jpeg' || !await validFormat(thumbnail))) {
    return mediaError(400, '预览图需要使用 512 KB 以内的 JPEG 图片。');
  }
  const id = crypto.randomUUID();
  let driveId = null;
  if (storage === 'private') {
    await env.THUMBNAILS.put('originals/' + id, file, { httpMetadata: { contentType: file.type } });
  } else {
    driveId = await uploadDrive(env, file, id + '.' + (sealed ? 'byours' : formats.get(file.type)));
  }
  try {
    const preview = thumbnail && !env.THUMBNAILS ? await thumbnail.arrayBuffer() : null;
    if (thumbnail && env.THUMBNAILS) await env.THUMBNAILS.put(id, thumbnail, { httpMetadata: { contentType: 'image/jpeg' } });
    await env.DB.prepare('INSERT INTO media (id, owner_id, storage, drive_id, mime, has_thumbnail, thumbnail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, user.id, storage, driveId, file.type, thumbnail ? 1 : 0, preview).run();
  } catch (error) {
    const cleanup = [storage === 'private' ? env.THUMBNAILS.delete('originals/' + id) : deleteDrive(env, driveId)];
    if (thumbnail && env.THUMBNAILS) cleanup.push(env.THUMBNAILS.delete(id));
    await Promise.allSettled(cleanup);
    throw error;
  }
  return Response.json({ url: '/api/media/' + id, type: sealed ? 'sealed' : file.type.split('/')[0] }, { status: 201 });
}

async function download(request, env, user, id, thumbnail) {
  const url = '/api/media/' + id;
  const item = await env.DB.prepare(`SELECT storage, drive_id, mime, has_thumbnail,
    CASE WHEN ? THEN thumbnail END AS preview FROM media
    WHERE id = ? AND deleting = 0 AND (owner_id = ? OR mime <> ? AND EXISTS (
      SELECT 1 FROM entries e WHERE e.author_id = media.owner_id AND (
        (e.scope = 'shared' AND ((media.storage = 'drive' AND e.photo = ?) OR e.sticker = ?))
        OR (e.scope = 'private' AND (e.photo = ? OR e.sticker = ?)
          AND EXISTS (SELECT 1 FROM entry_readers WHERE entry_id = e.id AND reader_id = ?))
      )
      UNION ALL
      SELECT 1 FROM gallery_assets a
      LEFT JOIN trips t ON t.id = a.trip_id
      LEFT JOIN entries e ON e.id = a.entry_id
      WHERE a.media_url = ? AND (
        (t.author_id = media.owner_id AND media.storage = 'drive')
        OR (e.author_id = media.owner_id AND (
          (e.scope = 'shared' AND media.storage = 'drive')
          OR (e.scope = 'private' AND media.storage = 'private' AND EXISTS
            (SELECT 1 FROM entry_readers WHERE entry_id = e.id AND reader_id = ?))
        ))
      )
    ))`).bind(thumbnail ? 1 : 0, id, user.id, sealedType, url, url, url, url, user.id, url, user.id).first();
  if (!item || (thumbnail && item.mime === sealedType)) return mediaError(404, '找不到该文件。');

  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin'
  });
  if (thumbnail && item.has_thumbnail) {
    const body = item.preview ? new Uint8Array(item.preview) : (await env.THUMBNAILS?.get(id))?.body;
    if (body) {
      headers.set('Content-Type', 'image/jpeg');
      return new Response(body, { headers });
    }
  }
  const range = request.headers.get('Range');
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return mediaError(416, '文件范围无效。');
  headers.set('Content-Type', item.mime);
  headers.set('Accept-Ranges', 'bytes');
  if (item.storage === 'private') {
    if (!env.THUMBNAILS) return mediaError(503, '私密文件存储未启用。');
    const key = 'originals/' + id;
    let object;
    try {
      object = await env.THUMBNAILS.get(key, range ? { range: request.headers } : {});
    } catch (error) {
      if (!range || !error.message.endsWith('(10039)')) throw error;
      const metadata = await env.THUMBNAILS.head(key);
      if (metadata) headers.set('Content-Range', 'bytes */' + metadata.size);
      return new Response(null, { status: 416, headers });
    }
    if (!object) return mediaError(404, '找不到该文件。');
    if (range && object.range) {
      const { offset, length } = object.range;
      headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
      return new Response(object.body, { status: 206, headers });
    }
    return new Response(object.body, { headers });
  }
  const response = await readDrive(env, item.drive_id, range);
  if (!response.ok && response.status !== 416) return mediaError(502, '暂时无法读取云端文件。');
  const contentRange = response.headers.get('Content-Range');
  if (contentRange) headers.set('Content-Range', contentRange);
  return new Response(response.status === 416 ? null : response.body, { status: response.status, headers });
}

export async function cleanupMedia(env, user, url) {
  const id = originalId(url);
  if (!id || !user) return;
  const item = await env.DB.prepare(`UPDATE media SET deleting = 1 WHERE id = ? AND owner_id = ?
    AND NOT EXISTS (SELECT 1 FROM entries WHERE photo = ? OR sticker = ?)
    AND NOT EXISTS (SELECT 1 FROM stickers WHERE url = ?)
    AND NOT EXISTS (SELECT 1 FROM appearances WHERE background = ?)
    AND NOT EXISTS (SELECT 1 FROM gallery_assets WHERE media_url = ?)
    RETURNING storage, drive_id, has_thumbnail AND thumbnail IS NULL AS r2_thumbnail`).bind(id, user.id, url, url, url, url, url).first();
  if (!item) return;
  if (item.r2_thumbnail) await env.THUMBNAILS.delete(id);
  if (item.storage === 'private') await env.THUMBNAILS.delete('originals/' + id);
  else await deleteDrive(env, item.drive_id);
  await env.DB.prepare('DELETE FROM media WHERE id = ? AND deleting = 1').bind(id).run();
}

export async function handleMedia(request, env, user) {
  if (!user) return mediaError(401, '请先登录。');
  const { pathname, origin } = new URL(request.url);
  try {
    if (request.method === 'POST' && pathname === '/api/media') {
      if (request.headers.get('Origin') !== origin) return mediaError(403, '上传来源无效。');
      return await upload(request, env, user);
    }
    const match = mediaPath.exec(pathname);
    if (request.method === 'GET' && match) return await download(request, env, user, match[1], Boolean(match[2]));
    return mediaError(404, '找不到该文件。');
  } catch {
    return mediaError(502, '媒体服务暂时不可用，请检查云盘连接后重试。');
  }
}
