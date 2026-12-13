'use strict';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const canvas = byId('ropes');
const ctx = canvas.getContext('2d');
let ropeLeft = 0;
const scroller = stage.parentElement;
const viewOverrides = new Map();
const defaultAppearance = { background: null, opacity: 24, fit: 'contain' };
const moods = new Map(Object.entries({
  笑脸: '😄', 哭哭: '😢', 烦恼: '😣', 无聊: '😑',
  生气: '😠', 平静: '😌', 惊喜: '😮', 想念: '🥹'
}));
const demoMembers = [{ id: 'xm', name: '小满' }, { id: 'ay', name: '阿屿' }, { id: 'll', name: '林林' }];
const currentYear = String(new Date().getFullYear());
const examples = [
  ['cafe', 'xm', '09-06', '又在这家咖啡馆见面了', '笑脸', [222,269,192,151], '两只不同的杯子。我记得你上次也挑了这张靠窗的桌子。'],
  ['rain', 'xm', '10-18', '雨停以前', '平静', [493,271,193,153], '我们在站牌下等了很久。上车以后，车窗上的水珠一直往后跑。\n阿屿把耳机分给我一只。歌放完了，雨还没停。', [1047,290,517,366]],
  ['film', 'xm', '12-05', '今年最后一场电影', '烦恼', [765,270,197,151], '票根折了一个小角，夹回日记本里。'],
  ['window', 'ay', '09-06', '留给你的窗边座位', '惊喜', null, '提前到了十分钟，刚好等到窗边的位置。'],
  ['train', 'ay', '09-21', '去邻市的路上', '想念', [244,563,200,126], '车窗外的天很干净。想把这段路拍给你。'],
  ['street', 'ay', '10-18', '下雨也很开心', '哭哭', [533,563,199,126], '等车时雨打进伞里了。小满看见我湿掉的袖子，笑了好一会儿。'],
  ['flowers', 'll', '09-29', '路过花市', '惊喜', [295,822,196,118], '买了一束小花，插在喝完的汽水瓶里。'],
  ['noodles', 'll', '11-23', '又去了那家牛肉面', '笑脸', [628,821,200,119], '老板还记得我上次说少一点辣。']
].map(([id, authorId, date, title, mood, crop, body, largeCrop]) =>
  ({ id, authorId, date: currentYear + '-' + date, title, mood, crop, largeCrop, body, scope: 'shared' }));

let state = { user: null, needsSetup: false };
let scope = 'shared';
let year = currentYear;
let selectedId = 'rain';
let demoLinks = [{ id: 'rain-street', first: 'rain', second: 'street' }];
let layout = { lanes: [], points: [], columns: [], height: 0, right: 0 };
let renderedEntries = new Map();
let renderedFasteners = [];
let drag = null;
let skipClick;
let accountMode = 'login';
let editing;
let editorMood = '平静';
let editorSticker = null;
let busyLink = false;

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label !== undefined) node.textContent = label;
  if (tag === 'button') node.type = 'button';
  return node;
}

function inform(message) {
  byId('status').textContent = message;
}

async function api(path, method = 'GET', body) {
  const response = await fetch('/api/' + path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {})
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '操作暂未完成，请重试。');
  return data;
}

function currentDate() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
}

async function refresh() {
  state = await api('state');
  redraw();
}

function photoArt(node, entry, large = false) {
  node.style.backgroundImage = '';
  node.style.backgroundSize = '';
  node.style.backgroundPosition = '';
  if (entry.photo) {
    const path = !large && entry.photo.startsWith('/api/media/') ? entry.photo + '/thumb' : entry.photo;
    node.style.backgroundImage = 'url("' + path + '")';
    node.style.backgroundSize = 'cover';
    node.style.backgroundPosition = 'center';
  } else if (entry.crop) {
    const [x, y, width, height] = large && entry.largeCrop ? entry.largeCrop : entry.crop;
    node.style.backgroundImage = 'url("sample-photos.png")';
    node.style.backgroundSize = `${1586 / width * 100}% ${992 / height * 100}%`;
    node.style.backgroundPosition = `${x / (1586 - width) * 100}% ${y / (992 - height) * 100}%`;
  }
}

function moodFace(entry) {
  if (isLocked(entry)) return element('span', 'face', '🔒');
  if (entry.sticker) {
    const image = element('img');
    image.src = entry.sticker;
    image.alt = '';
    return image;
  }
  return element('span', 'face', moods.get(entry.mood) || '😌');
}

function availableEntries() {
  if (!state.user) return examples;
  return state.entries.filter(entry => scope === 'shared' ? entry.scope === 'shared'
    : entry.scope === 'private' && (entry.authorId === state.user.id) === (scope === 'private'));
}

function links() {
  return state.user ? state.links : demoLinks;
}

function linkFor(id) {
  return links().find(link => link.first === id || link.second === id);
}

function canLink(entry, other) {
  return other && scope === 'shared' && entry.authorId !== other.authorId &&
    entry.date === other.date && !linkFor(entry.id) && !linkFor(other.id) &&
    (!state.user || [entry.authorId, other.authorId].includes(state.user.id));
}

function canUnlink(link) {
  return !state.user || state.entries.some(entry =>
    [link.first, link.second].includes(entry.id) && entry.authorId === state.user.id);
}

function entryById(id) {
  return availableEntries().find(entry => entry.id === id);
}

function applyAppearance() {
  const appearance = state.appearance || defaultAppearance;
  stage.style.setProperty('--background-image', appearance.background ? `url("${appearance.background}")` : 'none');
  stage.style.setProperty('--background-opacity', appearance.opacity / 100);
  stage.style.setProperty('--background-fit', appearance.fit);
  byId('opacity').value = appearance.opacity;
  byId('opacity-value').textContent = appearance.opacity + '%';
  byId('background-fit').value = appearance.fit;
}

function redraw() {
  const signedIn = Boolean(state.user);
  for (const id of ['background-button', 'background-fit', 'opacity-control']) byId(id).hidden = !signedIn;
  byId('demo-label').hidden = signedIn;
  byId('preferences').hidden = !signedIn;
  byId('signin-hint').hidden = signedIn;
  byId('safety').hidden = !signedIn;
  byId('invite-button').hidden = !state.user?.owner;
  byId('drive-connect').hidden = !state.user?.owner || !state.mediaEnabled;
  byId('drive-connect').textContent = state.driveConnected ? '重新连接 Google Drive' : '连接 Google Drive';
  byId('account-button').classList.toggle('guest', !signedIn);
  byId('account-button').textContent = signedIn ? '退出 · ' + state.user.name : (state.needsSetup ? '创建日记本' : '登录');
  byId('received').hidden = !signedIn;
  for (const id of ['shared', 'private', 'received']) {
    if (id === scope) byId(id).setAttribute('aria-current', 'page');
    else byId(id).removeAttribute('aria-current');
  }
  byId('story-title').textContent = {shared: '我们的故事线', private: '我的故事线', received: '分享给我的日记'}[scope];
  byId('drag-hint').hidden = scope !== 'shared';
  byId('memories-open').hidden = scope !== 'shared';
  if (scope === 'shared') byId('memory-total').textContent = links().length;
  applyAppearance();

  const entries = availableEntries();
  const years = [...new Set([currentYear, ...entries.map(entry => entry.date.slice(0, 4))])].sort().reverse();
  if (!years.includes(year)) year = currentYear;
  byId('year').replaceChildren(...years.map(value => {
    const option = element('option', '', value + ' 年');
    option.value = value;
    option.selected = value === year;
    return option;
  }));
  const visible = entries.filter(entry => entry.date.startsWith(year + '-'));
  byId('story-count').textContent = visible.length + ' 篇';
  byId('folio-year').textContent = year;
  if (!visible.some(entry => entry.id === selectedId)) selectedId = visible[0]?.id;
  const members = !state.user ? demoMembers : scope === 'private' ? [state.user]
    : scope === 'received' ? state.members.filter(person => visible.some(entry => entry.authorId === person.id)) : state.members;
  const lanes = members.map((member, index) => ({ ...member, index }));
  const points = visible.map(entry => ({ entry, lane: lanes.find(lane => lane.id === entry.authorId) }));
  const columns = [];
  for (const day of [...new Set(visible.map(entry => entry.date))].sort()) {
    const group = points.filter(point => point.entry.date === day);
    const paired = new Set();
    for (const point of group) {
      const link = linkFor(point.entry.id);
      if (!link || paired.has(point)) continue;
      const peer = group.find(other => other !== point && [link.first, link.second].includes(other.entry.id));
      if (peer) {
        columns.push([point, peer]);
        paired.add(point);
        paired.add(peer);
      }
    }
    const rows = lanes.map(lane => group.filter(point => point.lane === lane && !paired.has(point)));
    for (let slot = 0; slot < Math.max(...rows.map(row => row.length)); slot++) {
      columns.push(rows.map(row => row[slot]).filter(Boolean));
    }
  }
  layout = { lanes, points, columns };
  const compact = isCompact();
  byId('photo-mode').setAttribute('aria-pressed', String(!compact));
  byId('compact-mode').setAttribute('aria-pressed', String(compact));
  stage.replaceChildren(canvas);
  renderedEntries = new Map();
  for (const lane of lanes) {
    const label = element('div', 'author');
    label.append(element('span', 'avatar', lane.name.slice(0, 1)), element('span', 'author-name', lane.name));
    label.title = lane.name;
    lane.label = label;
    stage.append(label);
  }
  for (const point of points) addEntry(point);
  renderedFasteners = links().map(link => {
    const pair = [link.first, link.second].map(id => points.find(point => point.entry.id === id));
    if (pair.includes(undefined)) return null;
    const node = makeFastener(pair[0].entry.date.slice(5).replace('-', '.') + ' · 见面');
    node.dataset.link = link.id;
    node.addEventListener('click', () => openMemories(link.id));
    stage.append(node);
    return { link, pair: pair.sort((a, b) => a.lane.index - b.lane.index), node };
  }).filter(Boolean);
  if (visible.length === 0) {
    stage.append(element('p', 'empty-story', scope === 'received' ? '还没有人单独分享日记给你。' : '写下第一篇日记，让照片挂上故事线。'));
  }
  arrange();
  showReader();
}

function addEntry(point) {
  const { entry } = point;
  const node = element('div', 'entry');
  node.dataset.entry = entry.id;
  const date = element('time', 'date', entry.date.slice(5).replace('-', '.'));
  date.dateTime = entry.date;
  const mood = element('button', 'mood');
  mood.setAttribute('aria-label', point.lane.name + ' ' + date.textContent + ' ' + entry.mood);
  mood.append(moodFace(entry));
  mood.addEventListener('pointerdown', event => beginDrag(event, point));
  mood.addEventListener('click', event => {
    if (event.detail && skipClick === entry.id) return;
    openEntry(entry.id, true);
  });
  const cover = element('button', 'cover');
  const art = element('span', 'photo-art');
  art.hidden = isLocked(entry) || (!entry.photo && !entry.crop);
  if (!art.hidden) photoArt(art, entry);
  cover.append(art, element('span', 'caption', entry.title));
  cover.addEventListener('click', () => openEntry(entry.id, true));
  const wrap = element('div', 'cover-wrap');
  wrap.append(cover);
  if (!art.hidden) {
    const fold = element('button', 'fold');
    const key = viewKey() + ':' + entry.id;
    const overrides = viewOverrides.get(viewKey()) || new Set();
    viewOverrides.set(viewKey(), overrides);
    function updateCover() {
      const folded = isCompact() !== overrides.has(key);
      art.hidden = folded;
      node.classList.toggle('is-folded', folded);
      fold.textContent = folded ? '⌄' : '⌃';
      fold.title = folded ? '展开封面' : '收起封面';
      fold.setAttribute('aria-label', fold.title + ' · ' + entry.title);
      fold.setAttribute('aria-expanded', String(!folded));
    }
    fold.addEventListener('click', () => {
      if (overrides.has(key)) overrides.delete(key);
      else overrides.add(key);
      updateCover();
      arrange();
    });
    updateCover();
    wrap.append(fold);
  }
  node.append(date, mood, element('span', 'clip'), wrap);
  stage.append(node);
  renderedEntries.set(entry.id, node);
}

function makeFastener(label) {
  const node = element('button', 'fastener');
  node.setAttribute('aria-label', label + '，打开双人回忆');
  node.append(element('span', 'button-holes'), element('span', 'fastener-label', label));
  return node;
}

function openEntry(id, reveal = false) {
  selectedId = id;
  for (const [key, node] of renderedEntries) node.classList.toggle('is-active', key === id);
  showReader();
  if (reveal && matchMedia('(max-width: 790px)').matches) {
    document.querySelector('.reader').scrollIntoView({ block: 'start' });
  }
}

function isLocked(entry) {
  return entry?.mood === '已锁定' && entry.body.startsWith('BYOURS:1:');
}

let unlocked;
const unlockDialog = byId('unlock-dialog');
byId('unlock').addEventListener('click', () => {
  byId('unlock-form').querySelector('.form-error').textContent = '';
  unlockDialog.showModal();
});
byId('unlock-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  formAction(form, async () => {
    const secret = await unsealJournal(entryById(selectedId), byId('unlock-key').value);
    if (!unlockDialog.open) return releaseJournal(secret);
    unlocked = secret;
    form.reset();
    form.hidden = true;
    byId('unlocked').hidden = false;
    byId('secret-title').textContent = secret.title;
    byId('secret-meta').textContent = secret.date + ' · ' + secret.mood;
    if (secret.sticker) byId('secret-meta').append(moodFace(secret));
    byId('secret-text').textContent = secret.body;
    if (secret.photo) {
      const media = byId(secret.photoMime.startsWith('video/') ? 'secret-video' : 'secret-photo');
      media.src = secret.photo;
      media.hidden = false;
    }
    byId('edit-secret').focus();
  });
});
byId('edit-secret').addEventListener('click', () => {
  const entry = unlocked;
  unlocked = null;
  unlockDialog.close();
  editEntry(entry);
});
unlockDialog.addEventListener('close', () => {
  releaseJournal(unlocked);
  unlocked = null;
  byId('unlock-form').reset();
  byId('unlock-form').hidden = false;
  byId('unlocked').hidden = true;
  for (const id of ['secret-title', 'secret-meta', 'secret-text']) byId(id).textContent = '';
  for (const id of ['secret-video', 'secret-photo']) {
    byId(id).hidden = true;
    byId(id).removeAttribute('src');
  }
  byId('secret-video').load();
});

function showReader() {
  const entry = entryById(selectedId);
  const member = layout.lanes.find(lane => lane.id === entry?.authorId);
  byId('detail-title').textContent = entry?.title ?? '还没有日记';
  const visibility = scope === 'shared' ? '共享成员可见' : scope === 'received' ? '可阅读和留言'
    : entry?.readerIds?.length ? '分享给 ' + state.members.filter(m => entry.readerIds.includes(m.id)).map(m => m.name).join('、') : '仅自己可见';
  byId('detail-meta').textContent = entry ? [member.name, entry.date, visibility].join(' · ') : '';
  byId('detail-mood').textContent = entry ? (moods.get(entry.mood) || '😌') + ' ' + entry.mood : '';
  const page = layout.points.findIndex(point => point.entry.id === selectedId);
  byId('page-number').textContent = page < 0 ? '日记详情' : '日记手札  /  ' + String(page + 1).padStart(2, '0');
  const locked = isLocked(entry);
  byId('unlock').hidden = !locked;
  byId('edit').hidden = locked || !state.user || entry?.authorId !== state.user.id;
  if (locked) byId('detail-mood').textContent = entry.photo ? '🔒 Google Drive · 密文' : '🔒 日记库 · 密文';
  const photo = byId('detail-photo');
  const video = byId('detail-video');
  const movie = entry?.photoMime?.startsWith('video/');
  video.hidden = !movie;
  if (movie) {
    if (video.getAttribute('src') !== entry.photo) video.src = entry.photo;
  } else if (video.hasAttribute('src')) {
    video.removeAttribute('src');
    video.load();
  }
  photo.hidden = locked || movie || (!entry?.photo && !entry?.crop);
  photo.style.backgroundImage = '';
  if (entry && !movie && !locked) {
    photoArt(photo, entry, true);
    photo.setAttribute('aria-label', entry.title + '的封面');
  }
  byId('detail-body').replaceChildren(...(!locked && entry?.body ? entry.body.split(/\r?\n/) : []).map(text => element('p', '', text)));
  showExtraPhotos(entry);
  showConversation(locked ? null : entry);
  const controls = byId('meeting-controls');
  controls.replaceChildren();
  controls.hidden = true;
  if (!entry) return;
  const link = linkFor(entry.id);
  if (link) {
    controls.hidden = false;
    const together = element('button', '', '双人阅读');
    together.addEventListener('click', () => openMemories(link.id));
    controls.append(together);
    for (const id of [link.first, link.second]) {
      const peer = entryById(id);
      const button = element('button', '', layout.lanes.find(lane => lane.id === peer.authorId).name);
      button.setAttribute('aria-pressed', String(id === entry.id));
      button.addEventListener('click', () => openEntry(id));
      controls.append(button);
    }
    if (canUnlink(link)) {
      const unlink = element('button', '', '解开纽扣');
      unlink.id = 'unlink';
      unlink.addEventListener('click', () => {
        if (confirm('解开这枚纽扣？两篇日记都会保留。')) updateLink(link);
      });
      controls.append(unlink);
    }
  } else {
    for (const peer of availableEntries().filter(other => canLink(entry, other))) {
      controls.hidden = false;
      const person = layout.lanes.find(lane => lane.id === peer.authorId).name;
      const attach = element('button', '', '与' + person + '的《' + peer.title + '》扣在一起');
      attach.addEventListener('click', () => updateLink(null, entry.id, peer.id));
      controls.append(attach);
    }
  }
}

const memoryDialog = byId('memories');
const memoryPair = byId('memory-pair');
const memoryPages = byId('memory-pages');
let meetings = [];
let memoryIndex = 0;

function openMemories(linkId) {
  if (scope !== 'shared') return;
  const entries = new Map(availableEntries().map(entry => [entry.id, entry]));
  const members = state.user ? state.members : demoMembers;
  const authors = new Map(members.map((member, index) => [member.id, { name: member.name, index }]));
  const pairs = new Map();
  meetings = [];
  for (const link of links()) {
    const pages = [entries.get(link.first), entries.get(link.second)];
    if (pages.some(entry => !entry || entry.scope !== 'shared')) continue;
    pages.sort((a, b) => authors.get(a.authorId).index - authors.get(b.authorId).index);
    const key = pages.map(page => page.authorId).join('/');
    const names = pages.map(page => authors.get(page.authorId).name);
    pairs.set(key, names.join(' 与 '));
    meetings.push({ id: link.id, date: pages[0].date, pages, key, names });
  }
  meetings.sort((a, b) => a.date.localeCompare(b.date));
  memoryPair.replaceChildren(new Option('全部组合', ''));
  for (const [key, label] of pairs) memoryPair.add(new Option(label, key));
  const chosen = meetings.find(item => item.id === linkId);
  memoryPair.value = chosen?.key || '';
  const group = currentMeetings();
  memoryIndex = chosen ? group.indexOf(chosen) : group.length - 1;
  renderMemory();
  memoryDialog.showModal();
}

function currentMeetings() {
  return memoryPair.value ? meetings.filter(item => item.key === memoryPair.value) : meetings;
}

function returnToStory(entry) {
  memoryDialog.close();
  year = entry.date.slice(0, 4);
  selectedId = entry.id;
  redraw();
  renderedEntries.get(entry.id)?.scrollIntoView({ inline: 'center', block: 'nearest' });
  openEntry(entry.id, true);
}

function renderMemory() {
  const group = currentMeetings();
  const item = group[memoryIndex];
  memoryPages.replaceChildren();
  memoryDialog.scrollTop = 0;
  byId('memory-empty').hidden = Boolean(item);
  memoryPair.parentElement.hidden = !item;
  memoryPages.hidden = !item;
  byId('memory-index').parentElement.hidden = !item;
  byId('memory-title').textContent = item ? item.date.replaceAll('-', ' · ') : '双人回忆';
  if (!item) return;
  byId('memory-count').textContent = '共 ' + group.length + ' 枚纽扣';
  byId('memory-index').textContent = (memoryIndex + 1) + ' / ' + group.length;
  byId('memory-prev').disabled = memoryIndex === 0;
  byId('memory-next').disabled = memoryIndex === group.length - 1;
  item.pages.forEach((entry, index) => {
    const article = element('article', 'memory-page');
    const author = element('button', 'memory-author');
    author.append(moodFace(entry), item.names[index]);
    author.setAttribute('aria-label', '查看' + item.names[index] + '的原文');
    const open = element('button', 'memory-open', '回到原文 →');
    for (const button of [author, open]) button.addEventListener('click', () => returnToStory(entry));
    article.append(author, element('h3', '', entry.title));
    if (entry.photoMime?.startsWith('video/')) {
      const video = element('video');
      video.controls = video.playsInline = true;
      video.preload = 'metadata';
      video.src = entry.photo;
      article.append(video);
    } else if (entry.photo || entry.crop) {
      const art = element('div', 'photo-art');
      art.setAttribute('role', 'img');
      art.setAttribute('aria-label', entry.title + '的封面');
      photoArt(art, entry, true);
      article.append(art);
    }
    article.append(element('div', 'memory-text', entry.body), open);
    memoryPages.append(article);
  });
}

byId('memories-open').addEventListener('click', () => openMemories());
memoryPair.addEventListener('change', () => {
  memoryIndex = currentMeetings().length - 1;
  renderMemory();
});
for (const [id, step] of [['memory-prev', -1], ['memory-next', 1]]) {
  byId(id).addEventListener('click', () => {
    memoryIndex += step;
    renderMemory();
  });
}
memoryDialog.addEventListener('close', () => {
  memoryPages.replaceChildren();
  memoryPair.replaceChildren();
  meetings = [];
});

function viewKey() {
  return 'byours:view:' + (state.user?.id || 'demo') + ':' + scope;
}

function isCompact() {
  return localStorage.getItem(viewKey()) === 'compact';
}

for (const mode of ['photo', 'compact']) {
  byId(mode + '-mode').addEventListener('click', () => {
    localStorage.setItem(viewKey(), mode);
    viewOverrides.delete(viewKey());
    redraw();
  });
}

function arrange() {
  const { lanes, points, columns } = layout;
  if (!lanes.length) {
    canvas.width = 0;
    stage.style.removeProperty('min-width');
    stage.style.removeProperty('height');
    syncPaging();
    return;
  }
  ropeLeft = Math.max(...lanes.map(lane => lane.label.offsetWidth)) + 30;
  const cardWidth = renderedEntries.values().next().value?.offsetWidth || 148;
  const step = cardWidth + 28;
  const start = ropeLeft + 16;
  const widths = columns.map(column => step + (column.some(point => linkFor(point.entry.id)) ? 224 : 0));
  const advances = columns.map((column, i) => {
    const next = columns[i + 1];
    if (!next || widths[i] > step || widths[i + 1] > step) return widths[i];
    const sameLane = column.some(a => next.some(b => a.lane === b.lane));
    return sameLane ? step : step / 2;
  });
  const minimum = start + advances.reduce((sum, size) => sum + size, 0) + 22;
  const width = Math.max(scroller.clientWidth, minimum, ropeLeft + 120);
  layout.right = width - 16;
  const gap = Math.min(60, (width - minimum) / Math.max(1, columns.length - 1));
  let y = 70;
  for (const lane of lanes) {
    lane.y = y;
    const heights = points.filter(point => point.lane === lane)
      .map(point => renderedEntries.get(point.entry.id).offsetHeight);
    y += Math.max(70, ...heights) + 67;
  }
  let cursor = start;
  for (const [i, column] of columns.entries()) {
    for (const point of column) {
      point.x = cursor + widths[i] / 2;
      point.y = baseY(point.lane, point.x);
    }
    cursor += advances[i] + gap;
  }
  layout.height = Math.max(215, y - 67);
  stage.style.minWidth = Math.ceil(width) + 'px';
  stage.style.height = layout.height + 'px';
  syncPaging();
  draw();
}

function baseY(lane, x) {
  return lane.y + Math.sin((x - ropeLeft) / 81 + lane.index * 1.3) * 8;
}

function bounds(point) {
  const peers = layout.points.filter(other => other.lane === point.lane && other !== point);
  const previous = Math.max(ropeLeft, ...peers.filter(other => other.x < point.x).map(other => (other.x + point.x) / 2));
  const next = Math.min(layout.right, ...peers.filter(other => other.x > point.x).map(other => (other.x + point.x) / 2));
  return [Math.min(previous, point.x - 1), Math.max(next, point.x + 1)];
}

function smoothOffset(lane, x, knots) {
  let offset = 0;
  for (const knot of knots) {
    const { left, right, control } = knot;
    if (x < left || x > right) continue;
    const points = [{ x: left, y: baseY(lane, left) }, ...control, { x: right, y: baseY(lane, right) }];
    const rightIndex = points.findIndex(point => point.x >= x);
    if (rightIndex < 1) continue;
    const a = points[rightIndex - 1];
    const b = points[rightIndex];
    const t = (x - a.x) / (b.x - a.x);
    const ease = t * t * (3 - 2 * t);
    offset += (a.y - baseY(lane, a.x)) * (1 - ease) + (b.y - baseY(lane, b.x)) * ease;
  }
  return offset;
}

function draw() {
  const ratio = devicePixelRatio || 1;
  const { height, right, lanes, points } = layout;
  if (!lanes.length) return;
  const scroll = scroller.scrollLeft;
  const width = scroller.clientWidth;
  canvas.style.left = scroll + 'px';
  canvas.style.width = width + 'px';
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  ctx.setTransform(ratio, 0, 0, ratio, -scroll * ratio, 0);
  ctx.clearRect(scroll, 0, width, height);

  const positions = new Map();
  const bends = new Map(lanes.map(lane => [lane, []]));
  function move(point, position, extra) {
    const [left, right] = bounds(point);
    const control = [position, ...(extra ? [extra] : [])].sort((a, b) => a.x - b.x);
    bends.get(point.lane).push({ left, right, control });
    positions.set(point.entry.id, position);
  }
  const activeFasteners = [...renderedFasteners];
  if (drag?.target) activeFasteners.push({ pair: [drag.point, drag.target].sort((a, b) => a.lane.index - b.lane.index), node: drag.preview });
  for (const { pair: [a, b], node } of activeFasteners) {
    const [leftA, rightA] = bounds(a);
    const [leftB, rightB] = bounds(b);
    const center = Math.max(Math.max(leftA, leftB) + 18, Math.min(Math.min(rightA, rightB) - 18, (a.x + b.x) / 2));
    const middle = (a.y + b.y) / 2;
    const leftMood = Math.max(leftA + 2, center - 112);
    const rightMood = Math.min(rightB - 2, center + 112);
    move(a, { x: leftMood, y: middle - 42 }, { x: center, y: middle - 7 });
    move(b, { x: rightMood, y: middle + 42 }, { x: center, y: middle + 7 });
    node.style.left = center + 'px';
    node.style.top = middle + 'px';
  }
  if (drag?.moved && !drag.target) {
    const [left, right] = bounds(drag.point);
    move(drag.point, { x: Math.max(left + 1, Math.min(right - 1, drag.x)), y: drag.y });
  }
  for (const lane of lanes) {
    lane.label.style.left = '6px';
    lane.label.style.top = baseY(lane, ropeLeft) + 'px';
    drawRope(lane, right, bends.get(lane), scroll, width);
  }
  for (const point of points) {
    const node = renderedEntries.get(point.entry.id);
    const position = positions.get(point.entry.id) || point;
    node.style.left = position.x + 'px';
    node.style.top = position.y - 21 + 'px';
    node.classList.toggle('is-active', point.entry.id === selectedId);
    node.classList.toggle('is-dragging', Boolean(drag?.moved && drag.point === point));
    node.classList.toggle('is-target', drag?.target === point);
  }
}

function drawRope(lane, right, bends, scroll, width) {
  const start = ropeLeft + Math.max(0, Math.floor((scroll - ropeLeft - 10) / 6)) * 6;
  const end = Math.min(right, scroll + width + 10);
  const ropeY = x => baseY(lane, x) + smoothOffset(lane, x, bends);
  const colors = [['#b47d73', '#dfaa97', '#ffe6c9'], ['#818a70', '#b8bc90', '#f5ebc9'], ['#987d66', '#dab48a', '#ffebcb']];
  const [edge, middle, highlight] = colors[lane.index % colors.length];
  ctx.beginPath();
  ctx.moveTo(start, ropeY(start));
  for (let x = start + 2; x < end; x += 2) ctx.lineTo(x, ropeY(x));
  ctx.lineTo(end, ropeY(end));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = edge;
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = middle;
  ctx.stroke();
  ctx.beginPath();
  for (let x = start + 4; x < end - 3; x += 6) {
    ctx.moveTo(x - 2, ropeY(x - 2) - 2);
    ctx.lineTo(x + 2, ropeY(x + 2) + 2);
  }
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = highlight;
  ctx.stroke();
  for (const x of [ropeLeft, right]) {
    ctx.beginPath();
    ctx.arc(x, ropeY(x), 6, 0, Math.PI * 2);
    ctx.fillStyle = edge;
    ctx.fill();
  }
}

function beginDrag(event, point) {
  skipClick = null;
  if (event.button !== 0 || !layout.points.some(other => canLink(point.entry, other.entry))) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag = { point, startX: event.clientX, startY: event.clientY, pointerId: event.pointerId };
}

function moveDrag(event) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
  if (!drag.moved) {
    for (const candidate of layout.points) {
      if (canLink(drag.point.entry, candidate.entry)) renderedEntries.get(candidate.entry.id).classList.add('is-eligible');
    }
  }
  drag.moved = true;
  const rect = stage.getBoundingClientRect();
  drag.x = (event.clientX - rect.left);
  const pointerY = event.clientY - rect.top;
  drag.y = Math.max(22, Math.min(layout.height - 22, pointerY));
  drag.target = layout.points.find(point => canLink(drag.point.entry, point.entry) &&
    Math.hypot((point.x - drag.x), (point.y - pointerY)) <= 45);
  if (drag.target && !drag.preview) {
    drag.preview = makeFastener('扣在一起');
    drag.preview.classList.add('is-preview');
    drag.preview.tabIndex = -1;
    stage.append(drag.preview);
  }
  if (drag.preview) drag.preview.hidden = !drag.target;
  draw();
}

function endDrag(event) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (event.type === 'pointerup' && drag.moved) moveDrag(event);
  const { point, target, moved, preview } = drag;
  drag = null;
  preview?.remove();
  for (const node of stage.querySelectorAll('.is-eligible')) node.classList.remove('is-eligible');
  if (moved) skipClick = point.entry.id;
  draw();
  if (event.type === 'pointerup' && moved && target) updateLink(null, point.entry.id, target.entry.id);
}

async function updateLink(existing, first, second) {
  if (busyLink) return;
  busyLink = true;
  try {
    if (state.user) {
      if (existing) await api('links/' + existing.id, 'DELETE');
      else await api('links', 'POST', { first, second });
      await refresh();
    } else {
      demoLinks = existing ? demoLinks.filter(link => link !== existing) : [...demoLinks, { id: first + '-' + second, first, second }];
      redraw();
    }
    if (!existing && entryById(first)) {
      openEntry(first);
      const knot = renderedFasteners.find(item => item.link.first === first || item.link.second === first);
      knot?.node.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
    inform(existing ? '已解开纽扣，两条故事线回到原位。' : '已扣在一起。点击纽扣，打开双人回忆。');
  } catch (error) {
    inform(error.message);
  } finally {
    busyLink = false;
  }
}

function accountDialog(mode) {
  accountMode = state.needsSetup ? 'setup' : mode;
  const joining = accountMode === 'join';
  const title = { setup: '创建日记本', join: '凭邀请码加入', login: '登录日记本' }[accountMode];
  const form = byId('account-form');
  byId('account-title').textContent = title;
  byId('account-submit').textContent = title;
  byId('join-field').hidden = !joining;
  form.elements.code.required = joining;
  form.elements.setupCode.required = accountMode === 'setup' && state.setupProtected;
  byId('setup-field').hidden = !form.elements.setupCode.required;
  byId('account-mode').hidden = accountMode === 'setup';
  byId('account-mode').textContent = joining ? '已有账号' : '使用邀请码';
  form.querySelector('.form-error').textContent = '';
  if (!byId('account-dialog').open) byId('account-dialog').showModal();
}

for (const id of ['entry-dialog', 'unlock-dialog']) {
  byId(id).addEventListener('cancel', event => {
    if (event.currentTarget.querySelector('form').inert) event.preventDefault();
  });
}

async function formAction(form, action) {
  const errorNode = form.querySelector('.form-error');
  const submit = form.querySelector('[type=submit]');
  errorNode.textContent = '';
  submit.disabled = true;
  form.inert = true;
  try {
    await action();
  } catch (error) {
    errorNode.textContent = error.message;
  } finally {
    submit.disabled = false;
    form.inert = false;
  }
}

function displayEditor() {
  byId('editor-moods').replaceChildren(...[...moods].map(([mood, icon]) => {
    const button = element('button', 'mood-choice');
    button.append(element('span', 'face', icon), element('span', '', mood));
    button.setAttribute('aria-pressed', String(editorMood === mood && !editorSticker));
    button.addEventListener('click', () => {
      editorMood = mood;
      editorSticker = null;
      displayEditor();
      saveDraft();
    });
    return button;
  }));
  byId('editor-stickers').replaceChildren(...(state.stickers || []).map(sticker => {
    const button = element('button');
    button.setAttribute('aria-pressed', String(editorSticker === sticker.url));
    button.setAttribute('aria-label', sticker.name);
    const image = element('img');
    image.src = sticker.url;
    image.alt = sticker.name;
    button.append(image);
    button.addEventListener('click', () => {
      editorSticker = sticker.url;
      displayEditor();
      saveDraft();
    });
    return button;
  }));
}

function readerIds() {
  return Array.from(byId('readers').querySelectorAll(':checked'), box => box.value);
}

function showAudience() {
  const count = readerIds().length;
  byId('audience').textContent = count ? '保存后，另有 ' + count + ' 位成员可阅读正文和附件。取消勾选并保存即可撤回。'
    : byId('readers').childElementCount ? '仅自己可见。勾选成员可单独分享这一篇。' : '仅自己可见。其他成员加入后可单独分享。';
}
byId('readers').addEventListener('change', showAudience);

function editEntry(entry) {
  if (!state.user) return accountDialog('login');
  editing = entry;
  const form = byId('entry-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
  form.elements.date.value = entry?.date || currentDate();
  form.elements.title.value = entry?.title || '';
  form.elements.body.value = entry?.body || '';
  form.elements.scope.value = entry?.scope || 'private';
  byId('seal').checked = byId('seal').disabled = Boolean(entry?.sealed);
  byId('readers').replaceChildren();
  for (const member of state.members) {
    if (member.id === state.user.id) continue;
    const label = element('label');
    const box = element('input');
    box.type = 'checkbox';
    box.value = member.id;
    box.checked = entry?.readerIds?.includes(member.id) || false;
    label.append(box, member.name);
    byId('readers').append(label);
  }
  showAudience();
  updateAttachment();
  editorMood = entry?.mood || '平静';
  editorSticker = entry?.sticker || null;
  byId('delete-entry').hidden = !entry;
  byId('entry-heading').textContent = entry ? '编辑日记' : '写日记';
  const pending = draftStorage?.getItem(draftKey());
  byId('restore-draft').hidden = !pending;
  byId('discard-draft').hidden = !pending;
  byId('draft-status').textContent = pending ? '有未保存的草稿，继续输入将替换它。' : '草稿仅保留在当前标签页，附件需重新选择。';
  if (!draftStorage) byId('draft-status').textContent = '浏览器已禁用暂存，请在关闭前保存日记。';
  displayEditor();
  byId('entry-dialog').showModal();
}

let draftStorage;
try {
  draftStorage = window.sessionStorage;
} catch {
  draftStorage = null;
}

function draftKey() {
  return 'byours:draft:' + state.user.id + ':' + (editing?.id || 'new');
}

function saveDraft() {
  if (!draftStorage || byId('seal').checked) return;
  const fields = byId('entry-form').elements;
  const draft = {
    date: fields.date.value, title: fields.title.value, body: fields.body.value,
    scope: fields.scope.value, mood: editorMood,
    stickerId: state.stickers.find(item => item.url === editorSticker)?.id
  };
  try {
    draftStorage.setItem(draftKey(), JSON.stringify(draft));
    byId('restore-draft').hidden = true;
    byId('discard-draft').hidden = false;
    byId('draft-status').textContent = '已暂存到本标签页 · 不含新附件';
  } catch {
    byId('draft-status').textContent = '无法暂存草稿，请在关闭前保存日记。';
  }
}

byId('entry-form').addEventListener('input', event => {
  if (event.target.type !== 'file') saveDraft();
});
byId('restore-draft').addEventListener('click', () => {
  const draft = JSON.parse(draftStorage.getItem(draftKey()));
  const fields = byId('entry-form').elements;
  for (const key of ['date', 'title', 'body', 'scope']) fields[key].value = draft[key];
  for (const box of byId('readers').querySelectorAll('input')) box.checked = false;
  showAudience();
  editorMood = draft.mood;
  editorSticker = state.stickers.find(item => item.id === draft.stickerId)?.url || null;
  displayEditor();
  updateAttachment();
  byId('restore-draft').hidden = true;
  byId('draft-status').textContent = '已恢复草稿。请重新选择读者和新附件，核对可见范围后保存。';
});
byId('discard-draft').addEventListener('click', () => {
  if (!confirm('丢弃这份草稿并还原编辑框？已发布的日记不会改变。')) return;
  draftStorage.removeItem(draftKey());
  editEntry(editing);
});

function updateAttachment() {
  const fields = byId('entry-form').elements;
  const shared = fields.scope.value === 'shared';
  const sealed = byId('seal').checked;
  fields.scope.disabled = sealed;
  byId('vault-toggle').hidden = shared;
  byId('keys').hidden = byId('keys').disabled = !sealed;
  byId('access').hidden = shared || sealed;
  byId('draft-bar').hidden = sealed;
  byId('sticker-button').hidden = sealed;
  byId('more-label').hidden = sealed;
  updateCoverPicker();
  if (editing?.assets?.length) {
    byId('seal').disabled = true;
    byId('vault-toggle').title = '请先移除追加附件，再设置加密或更改可见范围';
  } else byId('vault-toggle').title = '';
  if (sealed) {
    byId('storage-hint').hidden = true;
    byId('destination').textContent = state.driveConnected ? '浏览器加密后存入创建者的 Google Drive。'
      : '云盘未连接，密文存入日记库。请使用小于 1 MB 的图片。';
    byId('attachment-label').textContent = state.driveConnected ? '加密附件（最多 25 MB）' : '加密照片';
    fields.photo.accept = state.driveConnected ? 'image/*,video/mp4,video/webm,video/quicktime' : 'image/*';
    return;
  }
  const enabled = shared ? state.driveConnected : state.r2Enabled;
  fields.photo.accept = enabled ? 'image/*,video/mp4,video/webm,video/quicktime' : 'image/*';
  byId('attachment-label').textContent = enabled ? '照片或视频（最多 25 MB）' : '日记封面';
  byId('storage-hint').hidden = !state.mediaEnabled;
  byId('storage-hint').textContent = !enabled ? '照片压缩后保存到日记数据库。'
    : shared ? '共享附件原件保存在创建者的 Google Drive。' : '私密附件保存在受限的 R2 存储桶。';
}

byId('seal').addEventListener('change', () => {
  if (byId('seal').checked && byId('more-files').files.length) {
    byId('seal').checked = false;
    byId('entry-form').querySelector('.form-error').textContent = '加密日记只支持一份封面附件。请先清空追加的照片或视频。';
    return;
  }
  if (byId('seal').checked) {
    if (!byId('restore-draft').hidden && !confirm('启用加密会清除尚未恢复的明文草稿。确定继续吗？')) {
      byId('seal').checked = false;
      return;
    }
    draftStorage?.removeItem(draftKey());
    byId('restore-draft').hidden = byId('discard-draft').hidden = true;
  }
  else {
    byId('seal-key').value = byId('repeat-key').value = '';
    saveDraft();
  }
  updateAttachment();
});
byId('entry-dialog').addEventListener('close', () => {
  if (!byId('seal').checked) return;
  releaseJournal(editing);
  editing = editorSticker = null;
  byId('entry-form').reset();
});
byId('entry-form').elements.scope.addEventListener('change', updateAttachment);
byId('drive-connect').addEventListener('click', async () => {
  try { location.assign((await api('drive/connect', 'POST')).url); }
  catch (error) { inform(error.message); }
});

async function attachment(file, visibility) {
  const shared = visibility === 'shared';
  if (!(shared ? state.driveConnected : state.r2Enabled)) return imageData(file);
  if (file.size > 25 * 1024 * 1024) throw new Error('附件不能超过 25 MB。');
  const movie = file.type.startsWith('video/');
  const source = movie ? document.createElement('video') : new Image();
  source.muted = true;
  source.playsInline = true;
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    await new Promise((resolve, reject) => {
      source[movie ? 'onloadeddata' : 'onload'] = resolve;
      source.onerror = () => reject(new Error('浏览器无法预览该附件，请更换格式。'));
      source.src = url;
    });
    const w = source.videoWidth || source.naturalWidth;
    const h = source.videoHeight || source.naturalHeight;
    const scale = Math.min(1, 480 / Math.max(w, h));
    canvas.width = Math.max(1, w * scale);
    canvas.height = Math.max(1, h * scale);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  } finally { URL.revokeObjectURL(url); }
  const data = new FormData();
  data.set('storage', shared ? 'drive' : 'private');
  data.set('file', file, 'attachment');
  data.set('thumbnail', await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .78)), 'thumb.jpg');
  const response = await fetch('/api/media', {method: 'POST', body: data});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '上传失败。');
  return result.url;
}

async function imageData(file, sticker = false, maxSize = 1280) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片。');
  }
  const bitmap = await createImageBitmap(file);
  const image = element('canvas');
  const factor = Math.min(1, (sticker ? 320 : maxSize) / Math.max(bitmap.width, bitmap.height));
  image.width = Math.max(1, Math.round(bitmap.width * factor));
  image.height = Math.max(1, Math.round(bitmap.height * factor));
  image.getContext('2d').drawImage(bitmap, 0, 0, image.width, image.height);
  bitmap.close();
  return image.toDataURL(sticker ? 'image/png' : 'image/jpeg', .76);
}

async function saveAppearance(values) {
  const appearance = { ...(state.appearance || defaultAppearance), ...values };
  try {
    await api('appearance', 'POST', appearance);
    state.appearance = appearance;
    applyAppearance();
  } catch (error) {
    inform(error.message);
    applyAppearance();
  }
}

const safety = byId('safety-dialog');
const resultText = byId('safety-result');
byId('safety').addEventListener('click', () => {
  const count = state.entries.filter(entry => entry.authorId === state.user.id).length;
  byId('export-count').textContent = '共 ' + count + ' 篇，包含共享和私密日记。';
  byId('drive-status').textContent = !state.mediaEnabled ? '本地预览 · 仅检查内嵌图片'
    : state.driveConnected ? 'Google Drive 已绑定，点击检查验证授权。' : 'Google Drive 未绑定';
  resultText.textContent = '';
  byId('file-issues').replaceChildren();
  safety.showModal();
});

async function checkFiles(entries) {
  const labels = { local: '本地预览 · 仅检查内嵌图片', ok: 'Google Drive 授权正常',
    offline: 'Google Drive 暂时无法验证', disconnected: 'Google Drive 未连接或需重新授权' };
  const issues = byId('file-issues');
  issues.replaceChildren();
  let total = 0;
  function report(entry, status) {
    total++;
    if (status === 'ok') return;
    const label = status === 'missing' ? '附件缺失' : status === 'broken' ? '图片无法打开' : '暂时无法确认';
    issues.append(element('li', '', entry.date + ' · ' + entry.title + ' · ' + label));
  }
  const own = new Map(entries.map(entry => [entry.id, entry]));
  let offset = 0;
  do {
    const page = await api('health?offset=' + offset);
    byId('drive-status').textContent = labels[page.drive];
    for (const file of page.files) {
      if (own.has(file.entryId)) report(own.get(file.entryId), file.status);
    }
    resultText.textContent = '已检查 ' + total + ' 个云端附件…';
    offset = page.nextOffset;
  } while (offset !== undefined);
  for (const entry of entries) {
    for (const value of [entry.photo, entry.sticker]) {
      if (!value?.startsWith('data:image/')) continue;
      const image = new Image();
      image.src = value;
      report(entry, await image.decode().then(() => 'ok', () => 'broken'));
    }
  }
  resultText.textContent = '已检查 ' + total + ' 个附件，' + issues.childElementCount + ' 个需关注。';
}

safety.addEventListener('cancel', event => {
  if (byId('check-files').disabled) event.preventDefault();
});
async function runSafetyAction(event) {
  const exporting = event.currentTarget.id === 'export-mine';
  const buttons = safety.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  resultText.textContent = '正在读取日记…';
  try {
    const latest = await api('state');
    if (latest.user?.id !== state.user.id) throw new Error('账号已变更，请刷新页面。');
    const entries = latest.entries.filter(entry => entry.authorId === state.user.id);
    if (!exporting) await checkFiles(entries);
    else if (!entries.length) resultText.textContent = '还没有可导出的日记。';
    else {
      const omitted = await exportJournal(entries, message => resultText.textContent = message);
      resultText.textContent = '已生成 ' + entries.length + ' 篇日记的副本。' +
        (omitted ? omitted + ' 个附件未能导出，已在文件中标记。' : '');
    }
  } catch (error) {
    resultText.textContent = '操作未完成。' + error.message;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
byId('check-files').addEventListener('click', runSafetyAction);
byId('export-mine').addEventListener('click', runSafetyAction);

async function loadReceived() {
  try {
    const next = await api('state');
    if (next.user?.id !== state.user.id) return location.reload();
    state = next;
    scope = 'received';
    redraw();
  } catch (error) { inform(error.message); }
}
byId('received').addEventListener('click', loadReceived);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && byId('collection').hidden && scope === 'received' && !document.querySelector('dialog[open]')) loadReceived();
});
byId('shared').addEventListener('click', () => { scope = 'shared'; redraw(); });
byId('private').addEventListener('click', () => {
  if (!state.user) return accountDialog('login');
  scope = 'private';
  redraw();
});
byId('year').addEventListener('change', event => { year = event.target.value; redraw(); });
async function openEditor(id, date) {
  if (!state.user) return accountDialog('login');
  try {
    const latest = await api('state');
    if (latest.user?.id !== state.user.id) return location.reload();
    const entry = id && latest.entries.find(item => item.id === id && item.authorId === latest.user.id);
    if (id && !entry) return inform('这篇日记已无法编辑，请刷新页面。');
    state = latest;
    if (isLocked(entry)) return redraw();
    editEntry(entry);
    if (date) byId('entry-form').elements.date.value = date;
  } catch (error) { inform(error.message); }
}
byId('write').addEventListener('click', () => openEditor());
byId('edit').addEventListener('click', () => openEditor(selectedId));
byId('account-button').addEventListener('click', async () => {
  if (!state.user) return accountDialog('login');
  try {
    await api('logout', 'POST');
    leaveCollection();
    for (const key of Object.keys(draftStorage || {})) {
      if (key.startsWith('byours:draft:' + state.user.id + ':')) draftStorage.removeItem(key);
    }
    byId('entry-form').reset();
    editing = null;
    byId('file-issues').replaceChildren();
    scope = 'shared';
    selectedId = 'rain';
    await refresh();
  } catch (error) { inform(error.message); }
});
byId('account-mode').addEventListener('click', () => accountDialog(accountMode === 'join' ? 'login' : 'join'));
byId('account-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  formAction(form, async () => {
    await api(accountMode, 'POST', Object.fromEntries(new FormData(form)));
    form.reset();
    byId('account-dialog').close();
    leaveCollection();
    await refresh();
  });
});
byId('entry-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.currentTarget;
  formAction(form, async () => {
    const fields = Object.fromEntries(new FormData(form));
    if (byId('seal').checked) {
      const key = byId('seal-key').value;
      if (key !== byId('repeat-key').value) throw new Error('两次口令不一致。');
      if (editing && !editing.sealed && !confirm('加密后将替换原日记并撤回原有分享。已有心语将隐藏，仍以未加密形式保存。请保管好口令，继续吗？')) return;
      const sealed = await sealJournal({ ...fields, id: editing?.id, photo: editing?.photo,
        mood: editorMood, sticker: editorSticker }, fields.photo, key, state.driveConnected);
      const result = await api('entries', 'POST', sealed);
      draftStorage?.removeItem(draftKey());
      scope = 'private';
      year = sealed.date.slice(0, 4);
      selectedId = result.id;
      leaveCollection();
      byId('entry-dialog').close();
      await refresh();
      inform('已加密保存，请妥善保管本篇口令。');
      return;
    }
    const extras = Array.from(byId('more-files').files);
    const choice = byId('pick-cover').value;
    if (choice && extras.length) {
      const cover = extras.splice(Number(choice), 1)[0];
      if (fields.photo.size) extras.unshift(fields.photo);
      fields.photo = cover;
    }
    if (editing?.assets?.length && editing.scope !== fields.scope) throw new Error('请先在相册移除追加附件，再更改可见范围。');
    let photo = editing?.photo || null;
    if (fields.photo.size) photo = await attachment(fields.photo, fields.scope);
    else if (photo?.startsWith('/api/media/') && editing.scope !== fields.scope) {
      const response = await fetch(photo);
      if (!response.ok) throw new Error('读取原附件失败。');
      photo = await attachment(await response.blob(), fields.scope);
    }
    const entry = { ...fields, id: editing?.id, photo, mood: editorMood, sticker: editorSticker,
      readerIds: fields.scope === 'private' ? readerIds() : [] };
    const result = await api('entries', 'POST', entry);
    draftStorage?.removeItem(draftKey());
    scope = entry.scope;
    year = entry.date.slice(0, 4);
    selectedId = result.id;
    leaveCollection();
    byId('entry-dialog').close();
    await refresh();
    if (extras.length) {
      try { await uploadAssets({ ...entry, id: result.id }, extras); }
      catch (error) { inform('正文已保存。' + error.message); return; }
    }
    inform('日记已保存。');
  });
});
byId('delete-entry').addEventListener('click', async () => {
  if (!confirm('确定删除 ' + editing.date + ' 的《' + editing.title + '》？\n关联的纽扣和未被其他记录使用的附件也会移除，删除后无法在页面撤销。')) return;
  try {
    await api('entries/' + editing.id, 'DELETE');
    draftStorage?.removeItem(draftKey());
    byId('entry-dialog').close();
    await refresh();
  } catch (error) { byId('entry-form').querySelector('.form-error').textContent = error.message; }
});
byId('invite-button').addEventListener('click', async () => {
  try {
    const { code } = await api('invites', 'POST', {});
    byId('invite-code').textContent = code;
    byId('invite-dialog').showModal();
  } catch (error) { inform(error.message); }
});
byId('background-button').addEventListener('click', () => byId('background-file').click());
byId('background-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try { await saveAppearance({ background: await attachment(file, 'private') }); }
  catch (error) { inform(error.message); }
  event.target.value = '';
});
byId('background-fit').addEventListener('change', event => saveAppearance({ fit: event.target.value }));
byId('opacity').addEventListener('input', event => {
  stage.style.setProperty('--background-opacity', Number(event.target.value) / 100);
  byId('opacity-value').textContent = event.target.value + '%';
});
byId('opacity').addEventListener('change', event => saveAppearance({ opacity: Number(event.target.value) }));
byId('sticker-button').addEventListener('click', () => byId('sticker-file').click());
byId('sticker-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const url = state.r2Enabled ? await attachment(file, 'private') : await imageData(file, true);
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || '自定义表情';
    await api('stickers', 'POST', { name, url });
    state.stickers = (await api('state')).stickers;
    editorSticker = url;
    displayEditor();
    saveDraft();
  } catch (error) { byId('entry-form').querySelector('.form-error').textContent = error.message; }
  event.target.value = '';
});
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
stage.addEventListener('pointermove', moveDrag);
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);
byId('settings').addEventListener('click', () => byId('settings-dialog').showModal());
function syncPaging() {
  byId('scroll-back').disabled = scroller.scrollLeft < 1;
  byId('scroll-next').disabled = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1;
}
for (const [id, direction] of [['scroll-back', -1], ['scroll-next', 1]]) {
  byId(id).addEventListener('click', () => scroller.scrollBy({
    left: direction * scroller.clientWidth * .76,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  }));
}
scroller.addEventListener('scroll', () => { draw(); syncPaging(); }, { passive: true });
new ResizeObserver(arrange).observe(scroller);
window.addEventListener('resize', arrange);
document.fonts.ready.then(arrange);
const driveResult = new URLSearchParams(location.search).get('drive');
if (driveResult) {
  history.replaceState(null, '', location.pathname);
  inform(driveResult === 'connected' ? 'Google Drive 已连接。' : '授权失败，请重新连接 Google Drive。');
}
document.addEventListener('DOMContentLoaded', () => refresh().catch(error => { redraw(); inform('连接日记服务失败。' + error.message); }));
