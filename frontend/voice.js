'use strict';

window.createVoice = (container, onChange) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '录语音';
  const preview = document.createElement('audio');
  preview.controls = true;
  preview.hidden = true;
  const error = document.createElement('span');
  error.className = 'voice-error';
  error.setAttribute('role', 'status');
  container.classList.add('voice-controls');
  container.append(preview, button, error);

  const mimeType = window.MediaRecorder && navigator.mediaDevices?.getUserMedia &&
    ['audio/webm', 'audio/mp4', 'audio/ogg'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) {
    button.disabled = true;
    error.textContent = '当前环境无法录音，请使用支持录音的浏览器和安全连接。';
  }
  let recorder, timer, limit;
  let busy = false;
  let audio = '';
  let destroyed = false;

  function release() {
    clearInterval(timer);
    clearTimeout(limit);
    recorder?.stream.getTracks().forEach(track => track.stop());
    recorder = null;
  }

  function finish(message = '', data = '') {
    if (destroyed) return;
    busy = false;
    audio = data;
    button.disabled = false;
    button.textContent = audio ? '移除语音' : '录语音';
    error.textContent = message;
    preview.hidden = !audio;
    if (audio) preview.src = audio;
    else {
      preview.pause();
      preview.removeAttribute('src');
    }
    onChange();
  }

  function stop() {
    if (recorder?.state !== 'recording') return;
    button.disabled = true;
    recorder.stop();
    release();
  }

  button.onclick = async () => {
    if (audio) return finish();
    if (recorder) return stop();
    busy = true;
    error.textContent = '';
    button.disabled = true;
    button.textContent = '等待麦克风授权';
    onChange();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (destroyed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
      const chunks = [];
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onerror = event => {
        event.target.onstop = null;
        release();
        finish('录音中断，请重新录制。');
      };
      recorder.onstop = () => {
        if (destroyed) return;
        release();
        const blob = new Blob(chunks, { type: mimeType });
        if (!blob.size) return finish('未录到声音，请重新录制。');
        if (blob.size > 1250000) return finish('语音过大，请录制短一点的留言。');
        const reader = new FileReader();
        reader.onload = () => finish('', reader.result);
        reader.onerror = () => finish('读取录音失败，请重新录制。');
        reader.readAsDataURL(blob);
      };
      recorder.start();
      button.disabled = false;
      const start = Date.now();
      const update = () => {
        button.textContent = '停止录音 · ' + Math.floor((Date.now() - start) / 1000) + '/60 秒';
      };
      update();
      timer = setInterval(update, 1000);
      limit = setTimeout(stop, 60000);
    } catch (err) {
      stream?.getTracks().forEach(track => track.stop());
      recorder = null;
      finish(err.name === 'NotAllowedError' ? '请允许使用麦克风后重试。' : '无法录音，请检查麦克风。');
    }
  };

  return {
    busy: () => busy,
    audio: () => audio,
    destroy() {
      destroyed = true;
      release();
      preview.pause();
      preview.removeAttribute('src');
      audio = '';
      container.replaceChildren();
    }
  };
};
