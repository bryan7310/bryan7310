// 圖面繪製（原「螺絲圖面」）：兩個分頁
//   一句話出圖 #drawing        → screwdraw.js（主機上的螺絲繪圖程式出 DXF／PDF／PNG）
//   手動繪圖   #drawing/manual → 沿用原作業平台的圖面工具（獨立頁面，嵌在這裡；用 embed 模式不顯示它自己的選單）
// 手動繪圖工具放在 #view 旁邊一個常駐的容器裡：切到別的頁面只是藏起來、不拆掉，回來時上次還沒存的繪圖都還在
// （iframe 一旦從畫面拿掉或搬動就會重新載入，所以不能放在每次換頁都會重建的 #view 裡）。
import { drawScrew } from './screwdraw.js';

let host = null;
const head = tab => `<div class="head"><h1>圖面繪製</h1><span class="sp"></span>
  <a class="btn sm${tab === 'auto' ? ' pri' : ''}" href="#drawing">一句話出圖</a><a class="btn sm${tab === 'manual' ? ' pri' : ''}" href="#drawing/manual">手動繪圖</a></div>`;

export default {
  id: 'drawing', name: '圖面繪製', group: '業務', icon: 'drawing',
  async render(el, { sub } = {}) {
    if (sub !== 'manual') {
      if (host) host.style.display = 'none';
      el.style.display = '';
      el.innerHTML = head('auto') + '<div id="sdBox" style="display:grid;gap:12px"></div>';
      drawScrew(el.querySelector('#sdBox'));
      return;
    }
    el.style.display = 'none';
    if (host && host.isConnected) { host.style.display = 'block'; return; }
    host = document.createElement('div'); host.id = 'drawHost'; host.style.cssText = 'display:block;min-width:0';
    host.innerHTML = `<div style="padding:8px 16px 0">${head('manual')}</div><div id="drawFrame"><div class="muted" style="padding:16px">載入圖面工具…</div></div>`;
    el.after(host);
    const slot = host.querySelector('#drawFrame');
    try {
      const html = await (await fetch('legacy/drawing.html')).text();
      const doc = html.replace(/<head>/i, '<head><script>window.ZR_MODE="embed";</script><base href="legacy/">');
      slot.innerHTML = '';
      const f = document.createElement('iframe'); f.title = '手動繪圖'; f.style.cssText = 'width:100%;height:calc(100vh - 112px);height:calc(100dvh - 112px);border:0;display:block';
      f.srcdoc = doc; slot.append(f);
    } catch (e) { slot.innerHTML = `<div class="banner" style="margin:16px">載入圖面工具失敗：${e.message}</div>`; }
  },
  destroy() { const el = document.getElementById('view'); if (el) { el.style.display = ''; el.style.padding = ''; } if (host) host.style.display = 'none'; },
};
