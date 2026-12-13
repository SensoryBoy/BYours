'use strict';

let thread;
function showConversation(entry) {
  const section = byId('conversation');
  const userId = state.user?.id;
  if (entry && userId && entry.id === thread?.entryId && userId === thread.userId) return;
  thread?.voice.destroy();
  thread = null;
  const form = byId('reply-form');
  const input = form.querySelector('textarea');
  const send = form.querySelector('button[type=submit]');
  const controls = form.querySelector('.voice-controls');
  const refreshButton = byId('reply-refresh');
  const status = byId('reply-status');
  const replies = byId('replies');
  const reactions = byId('reactions');
  function replaceReplies(...items) {
    for (const audio of replies.querySelectorAll('audio')) audio.pause();
    replies.replaceChildren(...items);
  }
  section.hidden = !entry || !userId;
  replaceReplies();
  reactions.replaceChildren();
  controls.replaceChildren();
  input.value = status.textContent = byId('reply-count').textContent = '';
  if (section.hidden) return;

  const path = 'entries/' + entry.id;
  const current = thread = { entryId: entry.id, userId };
  let pending = false;
  let revision = 0;
  let voice = current.voice = window.createVoice(controls, update);
  function update() {
    if (thread !== current) return;
    send.disabled = pending || voice.busy() || !(input.value.trim() || voice.audio());
    input.disabled = pending;
    controls.inert = pending;
  }
  input.oninput = update;
  update();

  async function load() {
    const request = ++revision;
    status.textContent = '正在读心语…';
    try {
      const data = await api(path + '/interactions');
      if (thread !== current || request !== revision) return;
      status.textContent = '';
      byId('reply-count').textContent = data.comments.length ? data.comments.length + ' 条' : '';
      reactions.replaceChildren();
      for (const [emoji,label] of [['❤️','喜欢'],['🫂','抱抱'],['😄','开心'],['🥹','感动'],['👍','赞']]) {
        const people = data.reactions.filter(r => r.emoji === emoji);
        const mine = people.some(r => r.userId === userId);
        const button = element('button', '', emoji);
        if (people.length) button.append(element('small','',people.length));
        button.title = label;
        button.setAttribute('aria-label', label + ' ' + people.length);
        button.setAttribute('aria-pressed', String(mine));
        button.onclick = () => change(button, '/reaction', 'POST', { emoji: mine ? '' : emoji });
        reactions.append(button);
      }
      replaceReplies(...data.comments.map(renderReply));
    } catch (error) {
      if (thread !== current || request !== revision) return;
      replaceReplies();
      reactions.replaceChildren();
      byId('reply-count').textContent = '';
      status.textContent = error.message;
    }
  }

  async function change(button, url, method, body) {
    button.disabled = true;
    try {
      await api(path + url, method, body);
      if (thread === current) await load();
    } catch (error) {
      if (thread === current) status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  function renderReply(reply) {
    const item = element('article');
    const header = element('header');
    const date = new Date(reply.createdAt);
    header.append(element('strong','',reply.name), element('small','',date.toLocaleString('zh-CN', {
      month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'
    })));
    if (reply.userId === userId) {
      const remove = element('button','','删除');
      remove.onclick = () => {
        if (confirm('删除这条心语？')) change(remove, '/comments/' + reply.id, 'DELETE');
      };
      header.append(remove);
    }
    item.append(header);
    if (reply.text) item.append(element('p','',reply.text));
    if (reply.audioUrl) {
      const audio = element('audio');
      audio.controls = true;
      audio.preload = 'none';
      audio.src = reply.audioUrl;
      audio.onerror = () => audio.replaceWith(element('small','','语音暂时无法播放'));
      item.append(audio);
    }
    return item;
  }

  refreshButton.onclick = load;
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    pending = true;
    update();
    status.textContent = '发送中…';
    try {
      await api(path + '/comments', 'POST', { text: input.value.trim(), audio: voice.audio() });
      if (thread !== current) return;
      input.value = '';
      voice.destroy();
      controls.replaceChildren();
      voice = current.voice = window.createVoice(controls, update);
      await load();
    } catch (error) {
      if (thread === current) status.textContent = error.message;
    } finally {
      pending = false;
      update();
    }
  };
  load();
}
