'use strict';

function galleryThumb({ entry, asset }) {
  const frame = element('span', 'gallery-thumb');
  const url = asset?.url || entry?.photo;
  const video = (asset?.mime || entry?.photoMime)?.startsWith('video/');
  const cloud = url?.startsWith('/api/media/');
  if (url) {
    const visual = element(video && !cloud ? 'video' : 'img');
    if (visual.tagName === 'VIDEO') {
      visual.muted = visual.playsInline = true;
      visual.preload = 'metadata';
    } else {
      visual.loading = 'lazy';
      visual.alt = '';
    }
    visual.addEventListener('error', () => visual.replaceWith(element('span', 'album-unavailable', video ? '视频' : '预览不可用')));
    visual.src = cloud ? url + '/thumb' : url;
    frame.append(visual);
  } else if (entry?.crop) photoArt(frame, entry);
  if (video) frame.append(element('span', 'album-play', '▶'));
  return frame;
}

function albumDetails({ entry, trip, asset }, ctx) {
  const places = entry ? ctx.trips.filter(route => route.memberIds.includes(entry.authorId) &&
    route.start <= entry.date && route.end >= entry.date).map(route => route.to) : [trip.to];
  const owner = ctx.members.find(member => member.id === (entry || trip).authorId);
  return {
    id: asset ? 'asset-' + asset.id : 'cover-' + entry.id,
    date: entry ? entry.date : trip.start,
    title: entry ? entry.title : trip.from + ' → ' + trip.to,
    author: owner?.name,
    cities: [...new Set(places)],
    video: (asset?.mime || entry?.photoMime)?.startsWith('video/'),
    privateEntry: entry?.scope === 'private'
  };
}

function albumStars(ctx) {
  const key = 'byours:stars:' + (ctx.user?.id || 'demo');
  return {
    has: id => localStorage.getItem(key + ':' + id) === '1',
    toggle(id) {
      if (this.has(id)) localStorage.removeItem(key + ':' + id);
      else localStorage.setItem(key + ':' + id, '1');
    }
  };
}

function albumUpload(ctx, targets) {
  const dialog = element('dialog', 'album-upload');
  dialog.setAttribute('aria-label', '添加照片或视频');
  const pick = element('select');
  pick.setAttribute('aria-label', '归入日记或行程');
  targets.forEach((target, i) => {
    const name = target.start ? '共享行程 · ' + target.to :
      (target.scope === 'private' ? '私密日记 · ' : '共享日记 · ') + target.title;
    pick.add(new Option((target.date || target.start) + '　' + name, i));
  });
  const destination = element('label', '', '归入日记或行程');
  destination.append(pick);
  const input = element('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
  const files = element('label', '', '选择照片或视频，可多选');
  files.append(input);
  const note = element('p', 'hint');
  function updateNote() {
    const target = targets[pick.value];
    note.textContent = target.scope === 'private' ? '仅日记作者及已授权读者可看。' : '所有手册成员都能看到这些影像。';
  }
  pick.onchange = updateNote;
  updateNote();
  const message = element('p', 'form-error');
  message.setAttribute('role', 'status');
  const cancel = element('button', '', '取消');
  cancel.onclick = () => dialog.close();
  const add = element('button', 'primary', '上传');
  add.disabled = true;
  input.onchange = () => {
    add.disabled = !input.files.length;
    add.textContent = input.files.length ? '上传 ' + input.files.length + ' 项' : '上传';
  };
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  add.onclick = async () => {
    add.disabled = pick.disabled = input.disabled = cancel.disabled = true;
    message.textContent = '正在上传…';
    try {
      await ctx.upload(targets[pick.value], Array.from(input.files));
      dialog.close();
    } catch (error) {
      message.textContent = error.message;
      add.disabled = pick.disabled = input.disabled = cancel.disabled = false;
    }
  };
  const actions = element('div', 'dialog-actions');
  actions.append(cancel, add);
  dialog.append(element('h2', '', '添加影像'), destination, note, files, message, actions);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function renderAlbum(root, ctx) {
  const stars = albumStars(ctx);
  const entries = ctx.entries.filter(entry => !isLocked(entry));
  const items = [];
  for (const entry of entries) {
    if (entry.photo || entry.crop) items.push({ entry });
    for (const asset of entry.assets || []) items.push({ entry, asset });
  }
  for (const trip of ctx.trips) {
    for (const asset of trip.assets || []) items.push({ trip, asset });
  }
  const details = new Map(items.map(item => [item, albumDetails(item, ctx)]));
  items.sort((a, b) => details.get(b).date.localeCompare(details.get(a).date));
  const sheet = element('section', 'album-sheet');
  const heading = element('div', 'album-heading');
  heading.append(element('h2', '', '拾光相册'));
  if (ctx.user) {
    const add = element('button', 'primary', '＋ 添加影像');
    const targets = [...entries, ...ctx.trips].filter(target => target.authorId === ctx.user.id)
      .sort((a, b) => (b.date || b.start).localeCompare(a.date || a.start));
    add.onclick = () => albumUpload(ctx, targets);
    const create = element('span', 'hint', '请先写一篇未加密日记或创建一段行程。');
    create.hidden = Boolean(targets.length);
    add.disabled = !targets.length;
    heading.append(create, add);
  }
  const filters = element('div', 'album-filters');
  const note = element('p', 'hint');
  const library = element('div', 'album-library');
  const city = element('select');
  city.setAttribute('aria-label', '按城市筛选');
  city.add(new Option('所有城市', ''));
  for (const name of new Set([...details.values()].flatMap(detail => detail.cities))) city.add(new Option(name, name));
  let tab = '时光';
  for (const label of ['时光', '共同', '城市', '私密', '收藏']) {
    const filter = element('button', '', label);
    filter.onclick = () => { tab = label; drawAlbum(); };
    filters.append(filter);
  }
  city.onchange = drawAlbum;
  filters.append(city);
  function drawAlbum() {
    for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.textContent === tab));
    city.hidden = tab !== '城市';
    const visible = items.filter(item => {
      const info = details.get(item);
      switch (tab) {
        case '共同': return !info.privateEntry;
        case '私密': return info.privateEntry;
        case '城市': return city.value ? info.cities.includes(city.value) : info.cities.length;
        case '收藏': return stars.has(info.id);
        default: return true;
      }
    });
    const films = visible.filter(item => details.get(item).video).length;
    note.textContent = (visible.length - films) + ' 张照片 · ' + films + ' 段视频' +
      (tab === '收藏' ? '　收藏只保存在本浏览器' : tab === '城市' ? '　按行程目的地与日记日期归类' : '　加密日记仅在原文中查看');
    library.replaceChildren();
    if (!visible.length) {
      library.append(element('p', 'album-empty', tab === '收藏' ? '打开照片或视频，轻点爱心即可收藏。' :
        tab === '城市' ? '为行程添加影像，或在旅行当天写下带照片的日记。' : '这里还没有影像。'));
    }
    let month, grid;
    visible.forEach((item, index) => {
      const info = details.get(item);
      if (month !== info.date.slice(0, 7)) {
        month = info.date.slice(0, 7);
        grid = element('div', 'album-grid');
        library.append(element('h3', '', month.replace('-', ' 年 ') + ' 月'), grid);
      }
      const tile = element('button', 'album-tile');
      const caption = [info.date.slice(5).replace('-', '.'), info.author, info.cities.join('、')].filter(Boolean);
      const image = galleryThumb(item);
      if (stars.has(info.id)) image.append(element('span', 'album-heart', '♥'));
      if (info.privateEntry) image.append(element('span', 'album-private', '私密'));
      tile.append(image, element('strong', '', info.title), element('small', '', caption.join(' · ')));
      tile.onclick = () => showGallery(visible, index, ctx, drawAlbum);
      grid.append(tile);
    });
  }
  sheet.append(heading, filters, note, library);
  root.replaceChildren(sheet);
  drawAlbum();
}

function showGallery(items, index, ctx, onStarsChanged) {
  const stars = albumStars(ctx);
  const dialog = element('dialog', 'album-viewer');
  dialog.setAttribute('aria-label', '影像浏览');
  const bar = element('div', 'album-bar');
  const counter = element('span');
  const zoom = element('button');
  const star = element('button');
  const close = element('button', '', '关闭');
  close.onclick = () => dialog.close();
  bar.append(counter, zoom, star, close);
  const canvas = element('div', 'album-canvas');
  const frame = element('div', 'album-frame');
  const prev = element('button', '', '‹');
  const next = element('button', '', '›');
  prev.setAttribute('aria-label', '上一项');
  next.setAttribute('aria-label', '下一项');
  prev.onclick = () => { index--; show(); };
  next.onclick = () => { index++; show(); };
  frame.append(prev, canvas, next);
  const footer = element('div', 'album-bar');
  const caption = element('div', 'album-caption');
  const remove = element('button', '', '删除');
  const open = element('button');
  footer.append(caption, remove, open);
  dialog.append(bar, frame, footer);
  let changed = false;
  function show() {
    const item = items[index];
    const { entry, asset, trip } = item;
    const info = albumDetails(item, ctx);
    prev.disabled = index === 0;
    next.disabled = index === items.length - 1;
    counter.textContent = (index + 1) + ' / ' + items.length;
    const meta = [info.date, info.author, info.cities.join('、'), info.privateEntry ? '私密' : '共享'];
    caption.replaceChildren(element('strong', '', info.title), element('small', '', meta.filter(Boolean).join(' · ')));
    open.textContent = trip ? '查看行程' : '查看日记';
    open.onclick = () => {
      dialog.close();
      if (trip) ctx.openTrip(trip);
      else ctx.openEntry(entry);
    };
    remove.hidden = !asset || !ctx.user || ctx.user.id !== (entry || trip).authorId;
    remove.onclick = async () => {
      if (!confirm('从原记录中删除这份附件？删除后无法撤销。')) return;
      remove.disabled = true;
      try {
        await ctx.removeAsset(asset);
        dialog.close();
      } catch (error) {
        alert(error.message);
      } finally {
        remove.disabled = false;
      }
    };
    function updateStar() {
      const picked = stars.has(info.id);
      star.setAttribute('aria-pressed', String(picked));
      star.textContent = picked ? '♥ 已收藏' : '♡ 收藏';
    }
    star.onclick = () => {
      stars.toggle(info.id);
      changed = true;
      updateStar();
    };
    updateStar();
    canvas.replaceChildren();
    canvas.classList.remove('enlarged');
    zoom.hidden = Boolean(info.video);
    zoom.textContent = '放大';
    const src = asset?.url || entry?.photo;
    const media = element(info.video ? 'video' : src ? 'img' : 'div', 'album-media');
    if (info.video) {
      media.controls = true;
      media.playsInline = true;
    } else {
      media.alt = info.title;
      media.onclick = zoom.onclick = () => {
        const enlarged = canvas.classList.toggle('enlarged');
        zoom.textContent = enlarged ? '还原' : '放大';
        canvas.scrollLeft = (canvas.scrollWidth - canvas.clientWidth) / 2;
        canvas.scrollTop = (canvas.scrollHeight - canvas.clientHeight) / 2;
      };
    }
    if (src) {
      media.onerror = () => media.replaceWith(element('p', '', '无法打开此影像，请检查附件或访问权限。'));
      media.src = src;
    } else {
      photoArt(media, entry, true);
      const [, , width, height] = entry.largeCrop || entry.crop;
      media.style.aspectRatio = width + '/' + height;
    }
    canvas.append(media);
  }
  dialog.onkeydown = event => {
    if (event.target.tagName === 'VIDEO' || canvas.classList.contains('enlarged')) return;
    if (event.key === 'ArrowRight') next.click();
    if (event.key === 'ArrowLeft') prev.click();
  };
  dialog.onclose = () => {
    dialog.remove();
    if (changed && onStarsChanged) onStarsChanged();
  };
  show();
  document.body.append(dialog);
  dialog.showModal();
}
