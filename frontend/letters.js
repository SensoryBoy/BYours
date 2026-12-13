'use strict';

function renderLetters(root, ctx) {
  const names = new Map(ctx.members.map(member => [member.id, member.name]));
  const bar = element('div', 'promise-bar');
  const compose = element('button', 'primary', '写一封信');
  bar.append(element('span', '', '北京时间零点，到期的信就可以拆开了。'));
  bar.append(compose);
  root.append(bar);

  let voice;
  compose.onclick = () => {
    compose.hidden = true;
    const form = element('form', 'promise-form letter-form');
    form.innerHTML = `
      <label>寄给<select name="recipientId" required></select></label>
      <label>拆信日期<input name="date" type="date" required></label>
      <label>信封标题<input name="title" required maxlength="100" placeholder="写给一年后的你"></label>
      <label class="letter-joint"><input type="checkbox" name="joint">共同写信，邀请对方在拆信前写下另一段话</label>
      <label>信纸<textarea name="text" rows="6" maxlength="12000" placeholder="见字如面，"></textarea></label>
      <label>附一张照片（可选）<input type="file" name="photo" accept="image/*"></label>
      <div class="voice-controls"></div>
      <small>只有寄信人和收信人能看到信封标题。封存后，双方都要等到约定日期才能读信。信件由服务器定时开放，内容未加密。</small>
      <div class="form-error" role="alert"></div>
      <div class="form-row"><button class="primary" type="submit">封存寄出</button><button type="button">取消</button></div>`;
    const fields = form.elements;
    fields.date.min = new Date(Date.parse(ctx.today) + 86400000).toISOString().slice(0, 10);
    for (const [id, name] of names) {
      fields.recipientId.add(new Option(id === ctx.user.id ? '未来的自己' : name, id));
    }
    fields.recipientId.onchange = () => {
      const self = fields.recipientId.value === ctx.user.id;
      fields.joint.parentElement.hidden = self;
      if (self) fields.joint.checked = false;
    };
    fields.recipientId.onchange();
    const send = form.querySelector('[type=submit]');
    const error = form.querySelector('.form-error');
    voice = createVoice(form.querySelector('.voice-controls'), () => { send.disabled = voice.busy(); });
    form.querySelector('.form-row [type=button]').onclick = () => {
      voice.destroy();
      voice = null;
      form.remove();
      compose.hidden = false;
      compose.focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (send.disabled || form.inert) return;
      form.inert = true;
      error.textContent = '';
      send.textContent = '封存中…';
      try {
        const file = fields.photo.files[0];
        const audio = voice.audio();
        const photo = file ? await ctx.photo(file) : '';
        if (!form.isConnected) return;
        await ctx.save('letters', {
          title: fields.title.value.trim(), date: fields.date.value, recipientId: fields.recipientId.value,
          text: fields.text.value.trim(), photo, audio, joint: fields.joint.checked
        });
      } catch (err) {
        error.textContent = err.message;
      } finally {
        form.inert = false;
        send.textContent = '封存寄出';
      }
    };
    bar.after(form);
    fields.recipientId.focus();
  };

  const grid = element('div', 'promise-grid letter-grid');
  if (!ctx.letters.length) root.append(element('p', 'promise-empty', '信箱还空着。想给明年的自己留一句什么话？'));
  root.append(grid);
  for (const letter of ctx.letters) {
    const card = element('article', 'promise-card future-letter');
    const envelope = element('div', 'letter-envelope');
    const sender = names.get(letter.authorId);
    const recipient = names.get(letter.recipientId);
    const address = letter.joint ? sender + ' 和 ' + recipient + ' 的共同信' : sender + ' → ' + recipient;
    envelope.append(element('small', '', address), element('h3', '', letter.title));
    card.append(envelope, element('small', '', letter.date + ' · 北京时间开启'));
    const actions = element('div', 'form-row');
    card.append(actions);
    if (letter.opened) {
      const read = element('button', 'primary', '拆信');
      const sheet = element('div', 'letter-sheet');
      sheet.hidden = true;
      if (letter.joint) sheet.append(element('strong', '', sender));
      if (letter.text) sheet.append(element('p', '', letter.text));
      if (letter.photo) {
        const image = element('img');
        image.alt = '随信照片';
        image.loading = 'lazy';
        image.src = letter.photo;
        sheet.append(image);
      }
      const audio = element('audio');
      if (letter.audio) {
        audio.controls = true;
        audio.preload = 'none';
        audio.src = letter.audio;
        sheet.append(audio);
      }
      if (letter.partnerText) sheet.append(element('strong', '', recipient), element('p', '', letter.partnerText));
      read.setAttribute('aria-expanded', 'false');
      read.onclick = () => {
        sheet.hidden = !sheet.hidden;
        if (sheet.hidden) audio.pause();
        read.textContent = sheet.hidden ? '拆信' : '收起';
        read.setAttribute('aria-expanded', String(!sheet.hidden));
      };
      actions.append(read);
      card.append(sheet);
    } else {
      const days = (Date.parse(letter.date) - Date.parse(ctx.today)) / 86400000;
      actions.append(element('strong', '', '封存中 · 还有 ' + days + ' 天'));
      if (ctx.user.id === letter.authorId && !letter.contributed) {
        const remove = element('button', '', '撤回');
        remove.onclick = () => ctx.remove('letters/' + letter.id);
        actions.append(remove);
      }
      if (letter.joint && !letter.contributed && ctx.user.id === letter.recipientId) {
        const response = element('details', 'letter-response');
        response.innerHTML = `
          <summary>写下我的部分</summary>
          <form class="promise-form">
            <label>给未来的我们<textarea name="text" required rows="5" maxlength="12000"></textarea></label>
            <small>只能提交一次，拆信前彼此看不到对方的文字。</small>
            <div class="form-error" role="alert"></div>
            <button type="submit" class="primary">封存我的部分</button>
          </form>`;
        const form = response.querySelector('form');
        form.onsubmit = async event => {
          event.preventDefault();
          if (form.inert) return;
          form.inert = true;
          try {
            await ctx.save('letters/' + letter.id, { text: form.elements.text.value.trim() });
          } catch (err) {
            form.querySelector('.form-error').textContent = err.message;
          } finally {
            form.inert = false;
          }
        };
        card.append(response);
      } else if (letter.joint) {
        card.append(element('small', '', letter.contributed ? '两个人都写好了' : '等待对方落笔'));
      }
    }
    grid.append(card);
  }
  return () => {
    voice?.destroy();
    for (const audio of grid.querySelectorAll('audio')) audio.pause();
  };
}
