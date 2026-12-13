async function exportJournal(entries, onProgress) {
  const mediaPath = /^\/api\/media\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
  const exportedAt = new Date().toISOString();
  const parts = [`{"format":"BYours","version":1,"exportedAt":"${exportedAt}","entries":[`];
  let omitted = 0;

  async function inlineMedia(value) {
    if (/^data:(image|video)\//i.test(value)) return value;
    if (!mediaPath.test(value) && !/^\/api\/assets\/[a-f0-9-]{36}$/.test(value)) return null;
    const response = await fetch(value, { mode: 'same-origin', redirect: 'error' });
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.size || (blob.type !== 'application/octet-stream' && !/^(image|video)\//.test(blob.type))) return null;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  for (const [index, entry] of entries.entries()) {
    onProgress(`正在导出第 ${index + 1} / ${entries.length} 篇日记…`);
    const { id, authorId, date, title, body, mood, scope, photoMime } = entry;
    const record = { id, authorId, date, title, body, mood, scope, photoMime };
    const missing = [];
    for (const field of ['photo', 'sticker']) {
      record[field] = entry[field] ? await inlineMedia(entry[field]).catch(() => null) : null;
      if (entry[field] && !record[field]) missing.push(field);
    }
    record.assets = [];
    for (const asset of entry.assets || []) {
      const data = await inlineMedia(asset.url).catch(() => null);
      record.assets.push({ id: asset.id, mime: asset.mime, data });
      if (!data) missing.push(asset.id);
    }
    if (missing.length) record.missing = missing;
    omitted += missing.length;
    if (index) parts.push(',');
    parts.push(new Blob([JSON.stringify(record)]));
  }
  parts.push(']}');
  const url = URL.createObjectURL(new Blob(parts, { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `BYours-${exportedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return omitted;
}
