'use strict';

const vaultEncoder = new TextEncoder();
const vaultFiles = new Map();
const vaultMediaPath = /^\/api\/media\/[a-f0-9-]{36}$/;

async function journalKey(passphrase, salt) {
  if (!crypto.subtle) throw new Error('请使用 HTTPS 或本机预览打开加密日记。');
  if (!passphrase) throw new Error('请输入加密口令。');
  const key = await crypto.subtle.importKey('raw', vaultEncoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

function journalCipher(iv, date) {
  return { name: 'AES-GCM', iv, additionalData: vaultEncoder.encode('BYOURS:1:' + date) };
}

function vaultBytes(text) {
  return Uint8Array.from(atob(text), char => char.charCodeAt(0));
}

function validJournalType(type, sticker) {
  return /^image\/(jpeg|png|gif|webp)$/.test(type) || (!sticker && /^video\/(mp4|webm|quicktime)$/.test(type));
}

async function journalFile(url) {
  if (!url) return null;
  if (vaultFiles.has(url)) return vaultFiles.get(url);
  const inline = /^data:(image\/(?:jpeg|png|gif|webp));base64,/.exec(url);
  if (inline) return new Blob([vaultBytes(url.slice(inline[0].length))], { type: inline[1] });
  if (!vaultMediaPath.test(url)) throw new Error('附件地址无效，请重新选择。');
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error', cache: 'no-store' });
  if (response.status !== 200) throw new Error('附件读取失败，请检查网络或云盘连接。');
  return response.blob();
}

async function sealJournal(entry, file, passphrase, useDrive) {
  const photo = file?.size ? file : await journalFile(entry.photo);
  const sticker = await journalFile(entry.sticker);
  if (photo && (!photo.size || !validJournalType(photo.type, false))) throw new Error('请使用 JPG、PNG、GIF、WebP、MP4、MOV 或 WebM 附件。');
  if (sticker && (!sticker.size || !validJournalType(sticker.type, true))) throw new Error('表情包格式无效。');
  const { date, id, title, body, mood } = entry;
  const metadata = vaultEncoder.encode(JSON.stringify({
    title, body, mood, photoMime: photo?.type, stickerMime: sticker?.type, stickerSize: sticker?.size || 0
  }));
  // The encrypted payload starts with a big-endian JSON byte count, then JSON, sticker and original media.
  const header = new DataView(new ArrayBuffer(4));
  header.setUint32(0, metadata.length);
  const plain = new Blob([header, metadata, sticker || '', photo || '']);
  const size = plain.size + 16 + 12 + 16;
  if (useDrive && size > 25 * 1024 * 1024 + 131072) throw new Error('加密包过大，请选择更小的附件。');
  if (!useDrive && 9 + Math.ceil(size / 3) * 4 > 1450000) throw new Error('加密包超过日记库容量，请选择更小的附件或使用云盘。');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await journalKey(passphrase, salt);
  const encrypted = await crypto.subtle.encrypt(journalCipher(iv, date), key, await plain.arrayBuffer());
  const pack = new Blob([salt, iv, encrypted], { type: 'application/octet-stream' });
  const record = {
    sealed: true, scope: 'private', readerIds: [], title: '加密日记', mood: '已锁定',
    date, id, photo: null, sticker: null, body: 'BYOURS:1:drive'
  };
  if (useDrive) {
    const form = new FormData();
    form.set('storage', 'sealed');
    form.set('file', pack, 'journal.byours');
    const response = await fetch('/api/media', { method: 'POST', body: form, redirect: 'error' });
    const result = await response.json();
    if (!response.ok || !vaultMediaPath.test(result.url)) throw new Error(result.error || '云盘上传失败。');
    record.photo = result.url;
  } else {
    const bytes = new Uint8Array(await pack.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    record.body = 'BYOURS:1:' + btoa(binary);
  }
  return record;
}

function journalUrl(bytes, type) {
  if (!bytes.length) return null;
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  vaultFiles.set(url, blob);
  return url;
}

function releaseJournal(entry) {
  for (const url of [entry?.photo, entry?.sticker]) {
    if (vaultFiles.delete(url)) URL.revokeObjectURL(url);
  }
}

async function unsealJournal(entry, passphrase) {
  let bytes;
  if (entry.body === 'BYOURS:1:drive') {
    const file = await journalFile(entry.photo);
    if (file?.type !== 'application/octet-stream') throw new Error('云盘加密包缺失或格式不正确。');
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    bytes = vaultBytes(entry.body.slice(9));
  }
  const key = await journalKey(passphrase, bytes.subarray(0, 16));
  let plain;
  try {
    plain = await crypto.subtle.decrypt(journalCipher(bytes.subarray(16, 28), entry.date), key, bytes.subarray(28));
  } catch {
    throw new Error('口令不正确或加密包已损坏。');
  }
  const end = 4 + new DataView(plain).getUint32(0);
  const data = JSON.parse(new TextDecoder().decode(new Uint8Array(plain, 4, end - 4)));
  const { title, body, mood, stickerSize, stickerMime, photoMime } = data;
  if (![title, body, mood].every(value => typeof value === 'string') ||
      !Number.isInteger(stickerSize) || stickerSize < 0 || end + stickerSize > plain.byteLength ||
      (stickerSize && !validJournalType(stickerMime, true)) ||
      (end + stickerSize < plain.byteLength && !validJournalType(photoMime, false))) {
    throw new Error('加密包内容格式不正确。');
  }
  return {
    ...entry, sealed: true, title, body, mood, photoMime,
    sticker: journalUrl(new Uint8Array(plain, end, stickerSize), stickerMime),
    photo: journalUrl(new Uint8Array(plain, end + stickerSize), photoMime)
  };
}
