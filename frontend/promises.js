'use strict';

const promiseTabs = byId('promise-tabs');
let disposeLetters;
let promisePage = 'days';

function closePromises() {
  disposeLetters?.();
  disposeLetters = null;
  promiseTabs.hidden = true;
  byId('collection-tabs').hidden = false;
  byId('promises').removeAttribute('aria-current');
}

byId('promises').onclick = () => {
  if (!state.user) return accountDialog('login');
  showConversation(null);
  clearInterval(playback);
  journalLayout.hidden = true;
  collection.hidden = false;
  byId(scope).removeAttribute('aria-current');
  byId('discover').removeAttribute('aria-current');
  byId('promises').setAttribute('aria-current','page');
  byId('collection-tabs').hidden = true;
  promiseTabs.hidden = false;
  openPromises(promisePage);
};
for (const tab of promiseTabs.children) tab.onclick = () => openPromises(tab.dataset.page);

async function openPromises(page) {
  disposeLetters?.();
  disposeLetters = null;
  promisePage = page;
  for (const tab of promiseTabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.page === page));
  const root = element('div','promise-page','正在打开约定…');
  panelBody.replaceChildren(root);
  try {
    const [fresh,data] = await Promise.all([api('state'),api('promises')]);
    if (!root.isConnected) return;
    if (fresh.user?.id !== state.user.id) return location.reload();
    state = fresh;
    const ctx = {
      ...viewContext(), ...data,
      photo: file => file?.size ? imageData(file,false,720) : '',
      async save(path,body) {
        await api('promises/' + path,'POST',body);
        if (root.isConnected) openPromises(page);
      },
      async remove(path) {
        if (!confirm(path.startsWith('letters/') ? '撤回这封信？信件内容也会删除。' : '删除这条记录？关联的日记和行程会保留。')) return;
        try {
          await api('promises/' + path,'DELETE');
          if (root.isConnected) openPromises(page);
        } catch (error) { alert(error.message); }
      }
    };
    root.replaceChildren();
    if (page === 'letters') disposeLetters = renderLetters(root,ctx);
    else renderPlans(root,ctx,page);
  } catch (error) {
    root.textContent = error.message;
  }
}

function planForm(root,ctx,page,wish) {
  const day = page === 'days';
  const form = element('form','promise-form');
  const field = (label,name,type,required = false) => {
    const wrap = element('label','',label);
    const input = element(['textarea','select'].includes(type) ? type : 'input');
    if (input.tagName === 'INPUT') input.type = type;
    input.name = name;
    input.required = required;
    wrap.append(input);
    form.append(wrap);
    return input;
  };
  form.append(element('h3','',wish ? '完成了 · ' + wish.title : day ? '记下一个日子' : '许下一个愿望'));
  if (!wish) {
    const title = field('名称','title','text',true);
    title.maxLength = 100;
    title.placeholder = day ? '例如，第一次牵手' : '例如，一起去看海';
    if (day) {
      const kind = field('类型','kind','select');
      for (const [value,label] of Object.entries({love:'在一起的第一天',annual:'每年纪念 · 生日或周年',meet:'下次见面',once:'特别的一天'})) {
        kind.add(new Option(label,value));
      }
    }
    field(day ? '日期' : '希望完成的日期（可选）','date','date',day);
  } else {
    field('此刻的感想','note','textarea').maxLength = 2000;
  }
  if (day || wish) field('照片（可选）','photo','file').accept = 'image/jpeg,image/png,image/webp,image/gif';
  if (!day) {
    const diary = field('关联共享日记','entryId','select');
    diary.add(new Option('暂不关联',''));
    for (const e of ctx.entries.filter(e=>e.scope === 'shared')) diary.add(new Option(e.date+' · '+e.title,e.id));
    const trip = field('关联足迹','tripId','select');
    trip.add(new Option('暂不关联',''));
    for (const t of ctx.trips) trip.add(new Option(t.start+' · '+t.from+' → '+t.to,t.id));
    if (wish) {
      diary.value = wish.entryId || '';
      trip.value = wish.tripId || '';
    }
  }
  const status = element('div','form-error');
  status.setAttribute('role','alert');
  const submit = element('button','primary',wish ? '记录完成' : '保存');
  submit.type = 'submit';
  const cancel = element('button','','取消');
  cancel.onclick = () => form.remove();
  const actions = element('div','plan-actions');
  actions.append(submit,cancel);
  form.append(status,actions);
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    const values = Object.fromEntries(new FormData(form));
    try {
      if (values.photo) values.photo = await ctx.photo(values.photo);
      if (wish) values.done = true;
      await ctx.save(wish ? 'wishes/'+wish.id : page,values);
    } catch (error) {
      status.textContent = error.message;
      submit.disabled = false;
    }
  };
  root.querySelector('.promise-form')?.remove();
  root.querySelector('.promise-bar').after(form);
  form.querySelector('input,textarea').focus();
}

function dayInfo(item,today) {
  const diff = date => Math.round((Date.parse(date)-Date.parse(today))/86400000);
  const delta = diff(item.date);
  const annual = item.kind === 'annual' || item.kind === 'love';
  let next = item.date;
  if (annual && delta < 0) {
    let y = Number(today.slice(0,4));
    do {
      next = y++ + item.date.slice(4);
      if (new Date(next).getUTCMonth() !== Number(item.date.slice(5,7))-1) next = next.slice(0,8)+'28';
    } while (next < today);
  }
  const left = diff(next);
  const text = left === 0 ? '就是今天' : left < 0 ? '已过去 '+(-left)+' 天' : '还有 '+left+' 天';
  return { left, text, together:item.kind === 'love' && delta <= 0 ? 1-delta : 0, next };
}

function renderPlans(root,ctx,page) {
  const day = page === 'days';
  const items = ctx[page];
  const bar = element('div','promise-bar');
  const heading = element('div');
  heading.append(element('h2','',day ? '我们的纪念日' : '一起完成的愿望'),
    element('small','',day ? '所有成员可见 · 按北京时间计算' : '所有成员可见 · 已完成 '+items.filter(w=>w.done).length+' / '+items.length));
  const add = element('button','primary',day ? '＋ 添加纪念日' : '＋ 许个愿');
  add.onclick = () => planForm(root,ctx,page);
  bar.append(heading,add);
  root.append(bar);
  if (!items.length) {
    const empty = element('div','promise-empty');
    empty.append(element('h3','',day ? '我们是哪一天在一起的？' : '下一件想一起做的事是什么？'),
      element('p','',day ? '记下第一天，以后每次打开都能看到相爱的天数。' : '许下愿望，等实现时再放进照片和感想。'));
    root.append(empty);
    return;
  }
  const grid = element('div','promise-grid');
  root.append(grid);
  const order = item => {
    if (!day) return Number(item.done);
    const info = dayInfo(item,ctx.today);
    return info.together ? -1 : info.left < 0 ? 10000000-info.left : info.left;
  };
  items.sort((a,b)=>order(a)-order(b));
  for (const item of items) {
    const card = element('article','promise-card plan-card');
    const actions = element('div','plan-actions');
    const action = (label,fn) => {
      const btn = element('button','',label);
      btn.onclick = fn;
      actions.append(btn);
    };
    if (item.photo) {
      const image = element('img','plan-photo');
      image.loading = 'lazy';
      image.alt = item.title;
      image.src = item.photo;
      card.append(image);
    }
    if (day) {
      const info = dayInfo(item,ctx.today);
      card.dataset.kind = item.kind;
      card.append(element('small','',({love:'在一起',annual:'每年纪念',once:'特别的一天',meet:'见面'})[item.kind]+' · '+item.date),
        element('h3','',item.title),element('strong','day-count',info.together ? '第 '+info.together+' 天' : info.text));
      if (info.together || info.next !== item.date) card.append(element('p','',info.next+' · '+(info.together ? '纪念日'+info.text : '下一次纪念日')));
      for (const e of ctx.entries.filter(e=>e.scope === 'shared' && e.date === item.date)) action('阅读 · '+e.title,()=>ctx.openEntry(e));
      if (item.date <= ctx.today) action('写当天的日记',()=>ctx.write(item.date));
    } else {
      card.append(element('small','',(item.done ? '✓ 已实现' : '待完成')+(item.date ? ' · 目标 '+item.date : '')),element('h3','',item.title));
      if (item.note) card.append(element('p','',item.note));
      const entry = ctx.entries.find(e=>e.scope === 'shared' && e.id === item.entryId);
      const trip = ctx.trips.find(t=>t.id === item.tripId);
      if (entry) action('日记 · '+entry.title,()=>ctx.openEntry(entry));
      if (trip) action('足迹 · '+trip.to,()=>ctx.openTrip(trip));
      if (!item.done) action('完成愿望',()=>planForm(root,ctx,page,item));
      else action('重新开启',async()=>{
        if (!confirm('重新开启会移除完成照片和感想，继续吗？')) return;
        try { await ctx.save('wishes/'+item.id,{done:false}); } catch (error) { alert(error.message); }
      });
    }
    if (item.authorId === ctx.user.id) action('删除',()=>ctx.remove(page+'/'+item.id));
    card.append(actions);
    grid.append(card);
  }
}
