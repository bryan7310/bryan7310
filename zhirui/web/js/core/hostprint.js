// 主機直接列印的共用視窗：選印表機 → 交給伺服器電腦上的「列印小幫手」（printjobs）印出，紙張照 @page 的大小
//   用法：hostPrintDialog({ title, css, body, printers: [{ name, printer }], def, onSave(printer), browser() })
import { esc, uid } from './util.js';
import { store } from './store.js';
import { toast, modal } from './ui.js';

/** 送一張列印工作給主機；印完或失敗時提醒 */
export async function sendHostJob(title, css, body, printer, extra = {}) {
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>${body}</body></html>`;
  const id = uid('pj');
  await store.save('printjobs', id, { status: 'queued', no: title, what: title, printer, html, by: store.user.name, at: new Date().toISOString(), ...extra });
  toast(`${title} 已交給主機列印（約 10 秒後出紙）`);
  const t0 = Date.now(); const chk = () => { const j = store.get('printjobs', id); if (j?.status === 'done') return toast(`${title} 已印出`); if (j?.status === 'failed') return toast(`${title} 列印失敗：${j.msg || ''}`); if (Date.now() - t0 < 90000) setTimeout(chk, 3000); else toast('主機列印還沒完成：請確認伺服器電腦上的列印小幫手有在執行'); };
  setTimeout(chk, 3000);
  return id;
}
export function hostPrintDialog(o) {
  const pg = /@page\s*\{\s*size:\s*([\d.]+)(mm|in)\s+([\d.]+)(mm|in)/.exec(o.css);
  const mm = (v, u) => Math.round(+v * (u === 'in' ? 25.4 : 1) * 10) / 10;
  const paper = pg ? `${pg[2] === 'in' ? `${+pg[1]} × ${+pg[3]} 吋（${mm(pg[1], pg[2])} × ${mm(pg[3], pg[4])} mm）` : `${+pg[1]} × ${+pg[3]} mm`}` : '照版面大小';
  const ps = o.printers || []; const def = ps.find(x => x.printer === o.def) || ps[0];
  const m = modal({
    title: o.dialogTitle || '列印', width: 500,
    body: `<p style="margin:0 0 10px"><b>${esc(o.title)}</b>${o.count ? `　共 ${o.count} 張` : ''}</p>
      <div class="f"><label for="hp-p">印表機（伺服器電腦上的名稱）</label><input id="hp-p" list="hp-l" value="${esc(def?.printer || '')}" autocomplete="off"><datalist id="hp-l">${ps.map(x => `<option value="${esc(x.printer)}">${esc(x.name)}</option>`).join('')}</datalist></div>
      <p style="margin:10px 0 0">紙張：<b>${esc(paper)}</b>，邊界 0，縮放 100%</p>
      ${o.note ? `<p class="muted small" style="margin:6px 0 0">${o.note}</p>` : ''}
      <p class="muted small" style="margin:6px 0 0">「主機直接列印」交給伺服器電腦上的列印小幫手印，不用再按 Ctrl+P 選印表機和紙張。</p>`,
    footer: `${o.browser ? '<button class="btn ghost" id="hp-br">用瀏覽器列印</button>' : ''}<span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="hp-go">主機直接列印</button>`,
  });
  m.el.querySelector('#hp-br')?.addEventListener('click', () => { m.close(); o.browser(); });
  m.el.querySelector('#hp-go').onclick = async ev => {
    const printer = m.el.querySelector('#hp-p').value.trim(); if (!printer) return toast('先填印表機');
    ev.target.disabled = true;
    try { await sendHostJob(o.title, o.css, o.body, printer, o.extra); } catch (e) { ev.target.disabled = false; return toast('送出失敗：' + (e.message || e)); }
    if (printer !== o.def && o.onSave) Promise.resolve(o.onSave(printer)).catch(() => {});
    if (o.log) store.log('列印', `${o.log}（電腦版，主機直接列印到 ${printer}）`);
    m.close();
  };
}
