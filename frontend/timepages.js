'use strict';

function timeRecords(ctx) {
  const people = new Map(ctx.members.map((person, index) => [person.id, { ...person, index }]));
  const linked = new Set(ctx.links.flatMap(link => [link.first, link.second]));
  const trips = ctx.trips.map(trip => ({
    trip, date: trip.start, end: trip.end, authors: trip.memberIds, files: trip.assets || [],
    title: trip.from + ' → ' + trip.to, body: trip.note, cities: [trip.from, trip.to]
  }));
  const diaries = ctx.entries.map(entry => {
    const locked = isLocked(entry);
    const files = locked ? [] : [...(entry.assets || [])];
    if (!locked && (entry.photo || entry.crop)) files.unshift({ mime: entry.photoMime || 'image/jpeg' });
    const cities = new Set();
    for (const trip of ctx.trips) {
      if (!trip.memberIds.includes(entry.authorId)) continue;
      if (trip.start === entry.date) cities.add(trip.from);
      if (trip.start <= entry.date && entry.date <= trip.end) cities.add(trip.to);
    }
    return {
      entry, locked, files, date: entry.date, end: entry.date, authors: [entry.authorId],
      title: locked ? '加密日记' : entry.title, body: locked ? '' : entry.body,
      meeting: linked.has(entry.id), cities: [...cities]
    };
  });

  function thumbnail(item) {
    if (item.locked) return null;
    const art = element('span', 'tp-thumb');
    if (item.entry?.photo || item.entry?.crop) photoArt(art, item.entry);
    else {
      const image = item.files.find(file => file.mime.startsWith('image/'));
      if (!image) return null;
      photoArt(art, { photo: image.url });
    }
    return art;
  }

  function row(item, excerpt = false) {
    const button = element('button', 'tp-row');
    const copy = element('span', 'tp-copy');
    const names = item.authors.map(id => people.get(id).name).join('、');
    const range = item.date === item.end ? item.date : item.date + ' 至 ' + item.end;
    const label = item.trip ? item.trip.mode : item.entry.scope === 'shared' ? '共享' : item.entry.authorId === ctx.user?.id ? '私人' : '分享给我';
    const meta = [range, names, label];
    if (item.meeting) meta.push('♡ 见面');
    if (item.entry && item.cities.length) meta.push(item.cities.join(' · '));
    const title = element('strong');
    if (item.entry) title.append(moodFace(item.entry));
    title.append(item.title);
    copy.append(title, element('small', '', meta.join(' · ')));
    if (excerpt && item.body) copy.append(element('span', 'tp-excerpt', item.body.slice(0, 140)));
    const image = thumbnail(item);
    if (image) button.append(image);
    button.append(copy, element('span', 'tp-chevron', '›'));
    button.addEventListener('click', () => item.trip ? ctx.openTrip(item.trip) : ctx.openEntry(item.entry));
    return button;
  }
  return { people, trips, diaries, thumbnail, row };
}

function renderCalendar(root, ctx) {
  const { people, trips, diaries, thumbnail, row } = timeRecords(ctx);
  const today = currentDate();
  let selected = ctx.date || (!ctx.user && diaries.find(item => item.meeting)?.date) || today;
  const page = element('section', 'tp-page tp-calendar');
  const main = element('div', 'tp-sheet');
  const side = element('aside', 'tp-daybook');
  const bar = element('div', 'tp-toolbar');
  const month = element('input');
  month.type = 'month';
  month.setAttribute('aria-label', '选择月份');
  const grid = element('div', 'tp-grid');
  const legend = element('div', 'tp-legend');
  const summary = element('div', 'tp-summary');
  const home = element('button', 'tp-today', '今天');
  const prev = element('button', 'tp-turn', '‹');
  const next = element('button', 'tp-turn', '›');
  prev.setAttribute('aria-label', '上个月');
  next.setAttribute('aria-label', '下个月');
  bar.append(prev, month, next, home);
  main.append(bar, legend, grid, summary);
  page.append(main, side);
  root.replaceChildren(page);
  for (const person of people.values()) {
    const name = element('span', 'tp-person', person.name);
    name.dataset.ink = person.index % 4;
    legend.append(name);
  }
  legend.append(element('span', '', '♡ 见面'), element('span', '', '✈ 行程'));

  function showDay() {
    for (const cell of grid.querySelectorAll('button')) {
      cell.setAttribute('aria-pressed', String(cell.dataset.date === selected));
    }
    const records = [...diaries, ...trips].filter(item => item.date <= selected && item.end >= selected);
    side.replaceChildren(element('small', '', '这一天'), element('h3', '', selected.replaceAll('-', ' · ')));
    if (!records.length) side.append(element('p', 'hint', '这一天还没有记录。'));
    for (const item of records) side.append(row(item));
    const write = element('button', 'primary', selected < today ? '补写这天的日记' : '写这天的日记');
    write.addEventListener('click', () => ctx.write(selected));
    side.append(write);
  }

  function draw() {
    const ym = selected.slice(0, 7);
    month.value = ym;
    const first = new Date(ym + '-01T00:00:00Z');
    const last = new Date(first);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    const pages = diaries.filter(item => item.date.startsWith(ym));
    const totals = new Map();
    const days = new Map();
    for (const item of pages) {
      if (!days.has(item.date)) days.set(item.date, []);
      days.get(item.date).push(item);
      if (item.locked) continue;
      const mood = item.entry.sticker ? '表情包' : item.entry.mood;
      totals.set(mood, (totals.get(mood) || 0) + 1);
    }
    grid.replaceChildren();
    for (const day of '一二三四五六日') grid.append(element('span', 'tp-week', day));
    for (let i = 0; i < (first.getUTCDay() + 6) % 7; i++) grid.append(element('span', 'tp-spacer'));
    for (let n = 1; n <= last.getUTCDate(); n++) {
      const date = ym + '-' + String(n).padStart(2, '0');
      const entries = days.get(date) || [];
      const visits = trips.filter(item => item.date <= date && item.end >= date);
      const meeting = entries.some(item => item.meeting);
      const cell = element('button', 'tp-date');
      cell.dataset.date = date;
      if (date === today) cell.setAttribute('aria-current', 'date');
      const line = element('span', 'tp-number');
      line.append(element('b', '', n), element('span', '', (meeting ? '♡' : '') + (visits.length ? '✈' : '')));
      const faces = element('span', 'tp-faces');
      const shown = new Map(entries.map(item => [item.entry.authorId, item.entry]));
      const labels = [date, entries.length + ' 篇日记', ...visits.map(item => item.title)];
      if (meeting) labels.push('见面');
      for (const entry of [...shown.values()].slice(0, 2)) {
        const author = people.get(entry.authorId);
        const face = element('span', 'tp-face');
        face.dataset.ink = author.index % 4;
        face.title = author.name + ' · ' + (entry.sticker ? '表情包' : entry.mood);
        labels.push(face.title);
        face.append(moodFace(entry));
        faces.append(face);
      }
      if (entries.length > faces.childElementCount) faces.append(element('small', '', '+' + (entries.length - faces.childElementCount)));
      cell.setAttribute('aria-label', labels.join('，'));
      cell.append(line, faces);
      const cover = [...entries, ...visits].find(item => !item.locked && (item.entry?.crop || item.files.some(file => file.mime.startsWith('image/'))));
      if (cover) cell.append(thumbnail(cover));
      cell.addEventListener('click', () => {
        selected = date;
        showDay();
        if (matchMedia('(max-width: 800px)').matches) side.scrollIntoView({ block: 'nearest' });
      });
      grid.append(cell);
    }
    summary.replaceChildren(element('strong', '', '本月写了 ' + days.size + ' 天 · ' + pages.length + ' 篇'));
    for (const [mood, count] of [...totals].sort((a, b) => b[1] - a[1])) {
      summary.append(element('span', '', (moods.get(mood) || '') + ' ' + mood + ' ' + count));
    }
    showDay();
  }
  for (const [button, direction] of [[prev, -1], [next, 1]]) {
    button.addEventListener('click', () => {
      const cursor = new Date(selected.slice(0, 7) + '-01T00:00:00Z');
      cursor.setUTCMonth(cursor.getUTCMonth() + direction);
      if (cursor.getUTCFullYear() < 1 || cursor.getUTCFullYear() > 9999) return;
      selected = cursor.toISOString().slice(0, 10);
      draw();
    });
  }
  month.addEventListener('change', () => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value) && !month.value.startsWith('0000')) selected = month.value + '-01';
    draw();
  });
  home.addEventListener('click', () => { selected = today; draw(); });
  draw();
}

function renderSearch(root, ctx) {
  const { people, trips, diaries, row } = timeRecords(ctx);
  const records = [...diaries, ...trips].sort((a, b) => b.date.localeCompare(a.date));
  const page = element('section', 'tp-page tp-search');
  const form = element('form', 'tp-filters');
  const results = element('div', 'tp-results');
  const count = element('p', 'tp-count');
  count.setAttribute('role', 'status');
  const query = element('input', 'tp-query');
  query.type = 'search';
  query.placeholder = '搜索日记标题、正文、地点或行程';
  query.setAttribute('aria-label', '搜索关键词');
  form.append(query);
  function field(label, type, options) {
    const wrap = element('label', '', label);
    const input = element(options ? 'select' : 'input');
    if (options) {
      input.add(new Option('全部', ''));
      for (const [key, name] of options) input.add(new Option(name, key));
    } else input.type = type;
    wrap.append(input);
    form.append(wrap);
    return input;
  }
  const from = field('开始日期', 'date');
  const to = field('结束日期', 'date');
  const author = field('成员', '', [...people].map(([id, person]) => [id, person.name]));
  const feeling = field('心情', '', [...[...moods].map(([name, face]) => [name, face + ' ' + name]), ['sticker', '自定义表情']]);
  const city = field('城市', '', [...new Set(trips.flatMap(trip => trip.cities))].map(name => [name, name]));
  const media = field('附件', '', [['image', '有照片'], ['video', '有视频'], ['none', '无附件']]);
  const meeting = field('见面纽扣', '', [['yes', '已扣在一起'], ['no', '未配对']]);
  const kind = field('记录范围', '', [['shared', '共享日记'], ['mine', '私人日记'], ['received', '分享给我'], ['trip', '旅行行程']]);
  const reset = element('button', 'tp-reset', '清空筛选');
  form.append(reset);
  page.append(form, count, results);
  root.replaceChildren(page);

  function search() {
    results.replaceChildren();
    if (from.value && to.value && from.value > to.value) {
      count.textContent = '结束日期应在开始日期之后或同一天。';
      return;
    }
    const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = records.filter(item => {
      const e = item.entry;
      if (from.value && item.end < from.value || to.value && item.date > to.value) return false;
      if (author.value && !item.authors.includes(author.value)) return false;
      if (city.value && !item.cities.includes(city.value)) return false;
      if (kind.value) {
        const type = item.trip ? 'trip' : e.scope === 'shared' ? 'shared' : e.authorId === ctx.user?.id ? 'mine' : 'received';
        if (type !== kind.value) return false;
      }
      if (meeting.value && (!e || item.meeting !== (meeting.value === 'yes'))) return false;
      if (feeling.value && (!e || item.locked || (e.sticker ? 'sticker' : e.mood) !== feeling.value)) return false;
      if (media.value && (item.locked || (media.value === 'none' ? item.files.length : !item.files.some(file => file.mime.startsWith(media.value + '/'))))) return false;
      if (!words.length) return true;
      const text = [item.title, item.body, ...item.cities, item.trip?.mode, ...item.authors.map(id => people.get(id).name)].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    });
    count.textContent = matches.length ? '找到 ' + matches.length + ' 条记录，按日期从近到远排列' : '没有符合条件的记录，试试放宽筛选范围。';
    if (diaries.some(item => item.locked)) count.textContent += ' · 加密内容不参与搜索';
    let month = '';
    for (const item of matches) {
      if (month !== item.date.slice(0, 7)) {
        month = item.date.slice(0, 7);
        results.append(element('h3', '', month.replace('-', ' 年 ') + ' 月'));
      }
      results.append(row(item, true));
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); search(); });
  form.addEventListener('input', search);
  reset.addEventListener('click', () => { form.reset(); search(); query.focus(); });
  search();
}
