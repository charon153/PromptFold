(() => {
  'use strict';
  const token = '__PROMPTFOLD_HOST__';
  const desktop = location.protocol === 'http:' && location.hostname === '127.0.0.1' &&
    /^[a-f0-9]{32,}$/i.test(token);
  let available = false, active = false, closing = false, beat;
  const connectionError = '未能连接本机程序。可先在本地生成，或重新打开 PromptFold.exe。';

  async function post(path, body = {}, signal, keepalive = false) {
    let response;
    try {
      response = await fetch('/' + path, {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        referrerPolicy: 'origin', cache: 'no-store', keepalive, signal,
        headers: { 'Content-Type': 'application/json', 'X-PromptFold': token },
        body: JSON.stringify(body)
      });
    } catch (e) {
      if (signal && signal.aborted) throw new DOMException('已取消精修。', 'AbortError');
      throw new Error(connectionError);
    }
    const data = await response.json().catch(() => null);
    if (data && typeof data.error === 'string' && data.error) throw new Error(data.error);
    if (!response.ok || !data) throw new Error(connectionError);
    return data;
  }
  async function ping() {
    const c = new AbortController();
    const stop = setTimeout(() => c.abort(), 4500);
    try {
      const data = await post('ping', {}, c.signal);
      if (!closing && available !== (data.available === true)) {
        available = data.available === true;
        window.dispatchEvent(new Event('promptbridgechange'));
      }
    } catch (_) {
      // A transient heartbeat failure should not discard an in-progress edit.
    } finally { clearTimeout(stop); }
  }

  async function enhance({text, scene, depth, context = ''}, signal) {
    if (!desktop || !available) throw new Error('未检测到本机的 Codex。可以继续使用本地生成。');
    if (active) throw new Error('正在精修上一条，请稍候。');
    if (!text || !text.trim()) throw new Error('请先输入想法。');
    if (text.length > 20000 || context.length > 4000)
      throw new Error('Codex 精修支持最多 20,000 字符的原文和 4,000 字符的补充要求。请分段或改用本地生成。');
    if (signal && signal.aborted) throw new DOMException('已取消精修。', 'AbortError');
    const cancel = () => { post('cancel', {}, undefined, true).catch(() => {}); };
    active = true;
    if (signal) signal.addEventListener('abort', cancel, {once:true});
    try {
      const data = await post('enhance', {text,scene,depth,context}, signal);
      if (typeof data.result !== 'string' || !data.result.trim()) throw new Error('未收到精修结果，可重试或改用本地生成。');
      return data.result.trim();
    } finally {
      if (signal) signal.removeEventListener('abort', cancel);
      active = false;
    }
  }
  window.PromptBridge = Object.freeze({desktop, get available(){ return available; }, enhance});
  if (desktop) {
    const start = () => { closing = false; clearInterval(beat); ping(); beat = setInterval(ping, 15000); };
    addEventListener('pagehide', () => {
      closing = true;
      clearInterval(beat);
      post('close', {}, undefined, true).catch(() => {});
    });
    addEventListener('pageshow', e => { if (e.persisted) start(); });
    start();
  }
})();
