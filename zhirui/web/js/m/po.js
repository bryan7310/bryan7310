// 手機版：採購單、詢價單、報價單（同一頁，見 KINDS）＋傳真＋存成 PDF。廠商、品項（數量×單價；報價單預設上次成交價，採購單、詢價單不帶單價）、希望交期、小計、稅、總計；
// 存成跟電腦版一樣的採購單（單號 PO＋日期＋流水號），傳真交給伺服器上現有的傳真小幫手（faxjobs，跟電腦版「自動傳真」同一條路）。
import { esc, fmt, fmtQ, today, uid, ls, qTerms, matchQ, slash, addDays } from '../core/util.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { calc, totals, lineAmt, nextNo, cdisp, cname, suppliers, customers, gname, unitFactor, lastSale, unitPrice, defWh } from '../core/calc.js';
import { queueFax, faxDial, isTaichung, faxHistory, faxDoc } from '../modules/faxes.js';
import { scanQR } from '../core/qr.js';
import { search, findByCode } from './stock.js';
import { billHit } from './bill.js';

// 三種單據共用這一頁：採購單、詢價單（給廠商，不填單價）、報價單（給客戶，預設上次成交價）
const KINDS = {
  po: { id: 'po', type: 'PO', name: '採購單', party: 'S', pl: '廠商', dk: 'deliv', dl: '希望交期', dd: 7, key: 'zr.m.po', desk: '採購進貨', msg: '敬請依採購單內容安排交貨，收到後請簽回確認，謝謝。' },
  rfq: { id: 'rfq', type: 'RFQ', name: '詢價單', party: 'S', pl: '廠商', dk: 'deliv', dl: '希望交期', dd: 7, key: 'zr.m.rfq', desk: '報價詢價', msg: '敬請回覆單價及交期，謝謝。' },
  // 進貨單（2026-11-30 加）：貨到了在手機登記，存檔就加庫存；不傳真、不存 PDF；修改、刪除牽涉庫存和應付，請到電腦版做
  pur: { id: 'pur', type: 'PUR', name: '進貨單', party: 'S', pl: '廠商', dk: '', dl: '', dd: 0, key: 'zr.m.pur', desk: '採購進貨', msg: '', nofax: true },
  quo: { id: 'quo', type: 'QUO', name: '報價單', party: 'C', pl: '客戶', dk: 'valid', dl: '有效期限', dd: 30, key: 'zr.m.quo', desk: '報價詢價', msg: '報價如附，敬請參考，謝謝。' },
};
const kindOf = type => Object.values(KINDS).find(k => k.type === type) || KINDS.po;
let K = KINDS.po;
const ST = {}; const S = () => ST[K.id] || (ST[K.id] = { cur: null, last: '', q: '' });
/** 還沒存的品項數（首頁快捷上的數字） */
export const draftLines = kind => (ls.get(KINDS[kind].key, null)?.lines || []).length;
const toast = msg => { const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2800); };
const p4 = n => (Math.round((+n || 0) * 10000) / 10000).toLocaleString('zh-TW', { maximumFractionDigits: 4 });
const blank = () => ({ cid: '', date: today(), deliv: K.dk ? addDays(today(), K.dd) : '', tax: false, note: '', attn: '', lines: [] });
const load = () => { const t = S(); if (!t.cur) { const x = ls.get(K.key, null); t.cur = x && Array.isArray(x.lines) ? { ...blank(), ...x } : blank(); } return t.cur; };
const keep = () => ls.set(K.key, S().cur);

// 廠商對應（規格書）：長驥＝彈簧華司、宏悅＝鍍鎳、寓承＝防鬆／耐落
const MAP = [[/彈簧華司/, '長驥'], [/鍍鎳|黑鎳/, '宏悅'], [/防鬆|耐落/, '寓承']];
const supBy = s => suppliers(true).find(c => (c.short || c.name).includes(s) || c.name.includes(s)) || null;
/** 這個商品建議找哪家廠商：品名對應規則 → 最近一次進貨的廠商 */
export function suggestSup(gid) {
  const g = store.get('goods', gid); if (!g) return null;
  for (const [re, s] of MAP) if (re.test(g.name)) { const c = supBy(s); if (c) return c; }
  const p = (calc().purIdx[gid] || []).filter(x => x.cid).sort((a, b) => b.d - a.d)[0];
  return p ? store.get('contacts', p.cid) : null;
}
/** 預設單價：這家廠商最近的進價 → 任何廠商最近的進價 → 商品進價（每 1 個商品單位） */
function priceFor(l, cid) {
  if (K.type === 'RFQ' || K.type === 'PO') { l.price = ''; l.hint = ''; l.ap = true; return; }   // 詢價單：單價是要問廠商的，不填；採購單也不帶單價，要的時候自己填（2026-12-03）
  if (K.party === 'C') {   // 報價單：這個客戶上次成交價 → 商品售價
    const x = cid ? lastSale(cid, l.gid, load().date) : null;
    if (x) { l.price = x.price; if (x.u) l.u = x.u; else delete l.u; l.hint = `上次 ${p4(x.price)}${x.u ? '/' + x.u : ''}（${slash(x.date)}）`; }
    else { const p = unitPrice(store.get('goods', l.gid) || {}, 'SALE'); l.price = p === '' ? '' : p; delete l.u; l.hint = cid ? '這個客戶沒買過' : ''; }
    l.ap = true; return;
  }
  const g = store.get('goods', l.gid) || {}; const [, k] = unitFactor(g.unit || ''); const li = (calc().purIdx[l.gid] || []).slice().sort((a, b) => b.d - a.d);
  const x = li.find(y => y.cid === cid) || li[0];
  if (x) { l.price = Math.round(x.per * k * 10000) / 10000; l.hint = `上次進價 ${p4(l.price)}（${x.cid === cid ? '' : cdisp(store.get('contacts', x.cid)) + ' '}${slash(x.date)}）`; }
  else if (+g.purPrice > 0) { l.price = +g.purPrice; l.hint = '商品資料的進價'; }
  else { l.price = ''; l.hint = '查不到進價'; }
  l.ap = true;
}
export function addToPO(gid, qty) {
  const e = load(); if (!e.cid && K.party === 'S') { const s = suggestSup(gid); if (s) { e.cid = s.id; e.attn = s.person || ''; } }
  const l = { gid, qty: qty || '', price: '' }; priceFor(l, e.cid); e.lines.push(l); keep();
}
const docOf = e => ({ type: K.type, date: e.date, cid: e.cid, tax: !!e.tax, disc: 0, lines: e.lines.filter(l => l.gid || l.n).map(l => ({ ...(l.gid ? { gid: l.gid } : { n: l.n }), qty: +l.qty || 0, price: +l.price || 0, ...(l.u ? { u: l.u } : {}) })) });
/** 修改既有的採購單：把它載入編輯區（單號不變），存的時候改原本那張 */
function editPO(b) {
  const e = load();
  if (!e.editId && (e.lines.length || e.cid) && !window.confirm('編輯區有還沒存的' + K.name + '，要先放掉它、改這張嗎？')) return;
  S().cur = { ...blank(), cid: b.cid || '', date: b.date || today(), deliv: b[K.dk] || '', tax: !!b.tax, note: b.note || '', attn: b.attn || '', editId: b.id, editNo: b.no,
    lines: (b.lines || []).filter(l => l.gid || l.n).map(l => ({ ...(l.gid ? { gid: l.gid } : { n: l.n }), qty: l.qty ?? '', price: l.price ?? '', ...(l.u ? { u: l.u } : {}) })) };
  keep(); location.hash = '#' + K.id;
}
/** 傳真稿用：虹瑩的品名前面要加「內六角」（品名已經有「內六角」就不加） */
export function faxCopy(b) {
  const c = store.get('contacts', b.cid); if (!c || !/虹瑩/.test(c.name)) return b;
  return { ...b, lines: b.lines.map(l => { if (!l.gid) return l; const n = gname(l.gid, b.type); const { gid, ...rest } = l; return { ...rest, n: /內六角/.test(n) ? n : '內六角' + n, unit: store.get('goods', gid)?.unit || '' }; }) };
}

// ---------- 頁面 ----------
export function poPage(view, sub, arg, kind) {
  K = KINDS[kind] || KINDS.po;
  if (sub === 'v' && arg) return poView(view, decodeURIComponent(arg));
  if (sub === 'g' && arg) { const g = store.get('goods', decodeURIComponent(arg)); if (g) { const C = calc(); const q = Object.values(C.stock[g.id] || {}).reduce((a, b) => a + b, 0); addToPO(g.id, +g.safety > q ? Math.ceil(+g.safety - q) : ''); toast('已加入' + K.name + '：' + g.name); } history.replaceState(null, '', '#' + K.id); }
  const e = load(); const c = e.cid ? store.get('contacts', e.cid) : null;
  view.innerHTML = `<div class="hd bk"><a class="back" href="#home">‹ 首頁</a></div><div class="hd"><h1>${e.editId ? '修改' + K.name : K.name}</h1><span class="sp"></span>${e.editId ? '' : '<button class="chip" id="jrec">最近的單 ↓</button>'}</div>
    ${e.editId ? `<div class="note" style="text-align:left">正在修改 <b>${esc(e.editNo || '')}</b>，單號不變；改完按「儲存修改」。<button class="chip" id="pcancel">取消修改</button></div>` : S().last ? poCard(store.get('bills', S().last)) : ''}
    <div class="card list">
      <a href="#" id="ps"><span>${K.pl}</span><span class="go">${c ? `<b>${esc(cdisp(c))}</b>` : '<span class="muted">請選擇</span>'} ›</span></a>
      <div class="row"><span>日期</span><input type="date" id="pdt" class="inl" value="${esc(e.date)}"></div>
      ${K.nofax ? '' : `<div class="row"><span>${K.dl}</span><input type="date" id="pdv" class="inl" value="${esc(e.deliv)}"></div>
      <div class="row"><span>聯絡人</span><input id="pat" class="inl" value="${esc(e.attn)}" placeholder="${esc(c?.person || '選填')}"></div>
      <div class="row"><span>傳真號碼</span><span class="go">${c ? (c.fax ? `${esc(c.fax)}<small class="muted">　撥 ${esc(faxDial(c, c.fax))}${isTaichung(c) ? '（台中去掉 04）' : ''}</small>` : '<span class="bad">' + K.pl + '資料沒有傳真</span>') : '—'}</span></div>`}
    </div>
    <div class="sec">品項 ${e.lines.length ? `<span class="muted">${e.lines.length} 項</span>` : ''}</div>
    <div id="pl">${e.lines.map((l, i) => lineCard(l, i)).join('')}</div>
    <div class="btn2"><button class="btn ghost" id="padd">＋ 加品項</button><button class="btn ghost" id="pscan">掃 QR 碼加入</button></div>
    ${K.type === 'RFQ' ? '' : '<div class="card list" id="ptot"></div>'}
    <div class="sec">備註</div><div class="card"><textarea id="pnote" rows="2" placeholder="選填，會印在${K.name}上">${esc(e.note)}</textarea></div>
    <div id="perr" class="err"></div>
    ${K.nofax ? `<div class="note" style="text-align:left">存檔後庫存會馬上增加，電腦版「${K.desk}」看得到。要修改或刪除請到電腦版。</div><div class="acts"><button class="btn" id="psave">儲存進貨單（加庫存）</button></div>`
      : `<div class="acts"><button class="btn ghost" id="psave">${e.editId ? '儲存修改' : '儲存'}</button><button class="btn" id="pfax">${e.editId ? '儲存並重新傳真' : '存並傳真'}</button></div>
    <p><button class="btn ghost" id="ppdf">${e.editId ? '儲存並存成 PDF' : '存成 PDF'}</button></p>`}
    ${!e.editId && (e.lines.length || e.cid) ? '<p><button class="btn ghost danger" id="pclr">清除這張</button></p>' : ''}
    <div class="sec" id="recSec">最近的${K.name}</div>
    <div class="search"><input type="search" id="prq" placeholder="關鍵字：${K.pl}、單號、日期、品名" value="${esc(S().q)}" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"></div>
    <div class="card list" id="prec">${recentHtml()}</div>`;
  const $ = q => view.querySelector(q); const redraw = () => poPage(view, '', '', K.id);
  drawTot(view);
  $('#jrec')?.addEventListener('click', () => view.querySelector('#recSec')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));   // 跳到下面的最近清單
  $('#ps').onclick = ev => { ev.preventDefault(); pickSupplier(id => { e.cid = id; const s = store.get('contacts', id); e.attn = s?.person || ''; e.lines.forEach(l => { if (l.ap || l.price === '') priceFor(l, e.cid); }); keep(); redraw(); }); };
  $('#pdt').onchange = ev => { e.date = ev.target.value || today(); keep(); };
  if ($('#pdv')) $('#pdv').onchange = ev => { e.deliv = ev.target.value; keep(); };
  if ($('#pat')) $('#pat').oninput = ev => { e.attn = ev.target.value; keep(); };
  $('#pnote').oninput = ev => { e.note = ev.target.value; keep(); };
  $('#prq').oninput = ev => { S().q = ev.target.value; $('#prec').innerHTML = recentHtml(); };
  $('#padd').onclick = () => pickGoods(redraw);
  $('#pscan').onclick = () => scanQR(t => { const g = findByCode(t); if (!g) { toast('找不到料號：' + t); return; } addToPO(g.id); redraw(); }, { title: '掃商品 QR 碼' });
  const pl = $('#pl');
  pl.addEventListener('input', ev => { const i = +ev.target.closest('[data-i]')?.dataset.i; const l = e.lines[i]; if (!l) return; if (ev.target.dataset.f === 'qty') l.qty = ev.target.value; if (ev.target.dataset.f === 'price') { l.price = ev.target.value; l.ap = false; } keep(); const a = pl.querySelector(`[data-i="${i}"] .amt`); if (a) a.textContent = fmt(lineAmt(l)); drawTot(view); });
  pl.addEventListener('click', ev => { const b = ev.target.closest('[data-del]'); if (!b) return; e.lines.splice(+b.dataset.del, 1); keep(); redraw(); });
  $('#psave').onclick = () => savePO(view, false);
  if ($('#pfax')) $('#pfax').onclick = () => savePO(view, true);
  if ($('#ppdf')) $('#ppdf').onclick = () => savePO(view, false, true);
  $('#pcancel')?.addEventListener('click', () => { const id = e.editId; S().cur = blank(); keep(); location.hash = '#' + K.id + '/v/' + encodeURIComponent(id); });
  $('#pclr')?.addEventListener('click', () => { if (!window.confirm('清除這張' + K.name + '（還沒存的內容）？')) return; S().cur = blank(); keep(); redraw(); });
  bindCard(view);
}
function lineCard(l, i) {
  const g = store.get('goods', l.gid) || {};
  return `<div class="card ln" data-i="${i}"><div class="lnh"><div class="gm"><b>${esc(g.name || l.n || '（商品已刪除）')}</b><small>${esc(g.code || '')}${g.vcode ? '・廠商料號 ' + esc(g.vcode) : ''}${l.hint ? '・' + esc(l.hint) : ''}</small></div><button class="x" data-del="${i}" aria-label="刪除">×</button></div>
    <div class="lnr"><label>數量<input data-f="qty" inputmode="decimal" value="${esc(l.qty)}" placeholder="0"></label><span class="u">${esc(l.u || g.unit || '')}</span>${K.type === 'RFQ' ? `<span class="amt muted">單價請${K.pl}報</span>` : `<label>單價<input data-f="price" inputmode="decimal" value="${esc(l.price)}" placeholder="0"></label><span class="amt">${fmt(lineAmt(l))}</span>`}</div></div>`;
}
function drawTot(view) {
  const e = load(); const box = view.querySelector('#ptot'); if (!box) return; const t = totals(docOf(e));
  box.innerHTML = `<div class="row"><span>小計</span><span class="go">${fmt(t.net)}</span></div>
    <label class="row"><span>加 5% 營業稅</span><span class="go"><input type="checkbox" id="ptx" ${e.tax ? 'checked' : ''}> ${e.tax ? fmt(t.tax) : ''}</span></label>
    <div class="row"><b>總計</b><span class="go"><b>${fmt(t.total)}</b></span></div>`;
  box.querySelector('#ptx').onchange = ev => { e.tax = ev.target.checked; keep(); drawTot(view); };
}
async function savePO(view, fax, pdf) {
  const e = load(); const err = view.querySelector('#perr'); const c = e.cid ? store.get('contacts', e.cid) : null;
  const ls2 = e.lines.filter(l => l.gid || l.n);
  const msg = !c ? '請選擇' + K.pl : !ls2.length ? '請至少加一項商品' : ls2.some(l => !(+l.qty > 0)) ? '每一項的數量都要大於 0' : fax && !c.fax ? '這家' + K.pl + '的資料沒有傳真號碼，請先到電腦版' + K.pl + '資料補上' : '';
  if (msg) { err.textContent = msg; toast(msg); return; }
  if (e.editId) return saveEdit(view, e, c, fax, pdf);
  // 澤發的新採購單／進貨單：先選「大陳」或「小陳」，寫進備註最前面（跟電腦版 _bills.js 的 WHO_ASK 一樣；備註已經有寫就不問）
  if (['PO', 'PUR'].includes(K.type) && (c.name || '').includes('澤發') && !['大陳', '小陳'].some(o => String(e.note || '').includes(o))) {
    const who = await new Promise(res => { const { el, close } = sheet('澤發：這張' + K.name + '是哪一位的？', '<p class="note" style="margin:10px 4px">選了會寫在備註最前面。</p><div class="acts"><button class="btn" data-who="大陳">大陳</button><button class="btn" data-who="小陳">小陳</button></div>');
      el.querySelector('[data-x]').onclick = () => { close(); res(''); }; el.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { close(); res(b.dataset.who); }); });
    if (!who) return;
    e.note = who + (String(e.note || '').trim() ? '　' + String(e.note).trim() : ''); keep(); const nt = view.querySelector('#pnote'); if (nt) nt.value = e.note;
  }
  if (fax && !window.confirm(`確定要傳真給 ${cname(c.id)}？\n傳真號碼：${faxDial(c, c.fax)}\n傳出去就收不回來。`)) return;
  if (K.type === 'PUR') {
    const t0 = totals(docOf(e)); const noP = ls2.filter(l => !(+l.price > 0)).length;
    if (!window.confirm(`確定存成進貨單？\n${cname(c.id)}・${ls2.length} 項・${fmt(t0.total)} 元${e.tax ? '（含稅）' : ''}\n存檔後庫存會馬上增加。${noP ? `\n\n注意：有 ${noP} 項沒有填單價。` : ''}`)) return;
  }
  err.textContent = ''; view.querySelectorAll('.acts button, #ppdf').forEach(b => b.disabled = true);
  const d = docOf(e); const no = nextNo(K.type, e.date); const id = uid('b');
  const doc = { type: K.type, no, date: e.date, note: e.note || '', createdAt: Date.now(), updatedAt: Date.now(), cid: e.cid, lines: d.lines, disc: 0, tax: !!e.tax, createdBy: store.user.id };
  if (e.attn) doc.attn = e.attn; if (e.deliv && K.dk) doc[K.dk] = e.deliv;
  if (K.type === 'PUR') { doc.wid = defWh()?.id || ''; doc.paid = 0; doc.aid = store.list('accounts')[0]?.id || ''; }   // 跟電腦版、拍照辨識建的進貨單一樣：進預設倉庫、還沒付款
  try { await store.save('bills', id, doc); } catch (x) { toast('存檔失敗：' + x.message); view.querySelectorAll('.acts button, #ppdf').forEach(b => b.disabled = false); return; }
  store.log('新增', `${K.name} ${no}｜${cname(doc.cid)}｜${fmt(totals(doc).total)} 元（手機）`);
  S().last = id; S().cur = blank(); keep();
  if (fax) await sendFax({ ...doc, id }).catch(x => toast('排入傳真失敗：' + x.message));
  if (pdf) savePdf({ ...doc, id });
  toast(`${K.name} ${no} 已存${fax ? '，已排入傳真' : ''}`); poPage(view, '', '', K.id); window.scrollTo(0, 0);
}
async function saveEdit(view, e, c, fax, pdf) {
  const err = view.querySelector('#perr'); const old = store.get('bills', e.editId);
  if (!old) { err.textContent = '找不到原本的' + K.name + '（可能被刪除了）'; return; }
  if (fax && !window.confirm(`確定要把修改後的${K.name} ${old.no} 重新傳真給 ${cname(c.id)}？\n傳真號碼：${faxDial(c, c.fax)}\n傳出去就收不回來。`)) return;
  err.textContent = ''; view.querySelectorAll('.acts button, #ppdf').forEach(b => b.disabled = true);
  const { id: _, ...rest } = old; const d = docOf(e);
  const doc = { ...rest, date: e.date, cid: e.cid, lines: d.lines, tax: !!e.tax, note: e.note || '', updatedAt: Date.now(), updatedBy: store.user.id };
  if (e.attn) doc.attn = e.attn; else delete doc.attn; if (e.deliv) doc[K.dk] = e.deliv; else delete doc[K.dk];
  try { await store.save('bills', e.editId, doc); } catch (x) { toast('存檔失敗：' + x.message); view.querySelectorAll('.acts button, #ppdf').forEach(b => b.disabled = false); return; }
  store.log('修改', `${K.name} ${old.no}｜${cname(doc.cid)}｜${fmt(totals(old).total)} → ${fmt(totals(doc).total)} 元（手機）`);
  const id = e.editId; S().cur = blank(); keep();
  if (fax) await sendFax({ ...doc, id }).catch(x => toast('排入傳真失敗：' + x.message));
  if (pdf) savePdf({ ...doc, id });
  toast(`${K.name} ${old.no} 已修改${fax ? '，已排入傳真' : ''}`); location.hash = '#' + K.id + '/v/' + encodeURIComponent(id);
}
export async function sendFax(b) {
  const k = kindOf(b.type);
  const c = store.get('contacts', b.cid); const to = faxDial(c, c.fax);
  await queueFax(faxCopy(b), c, { to, attn: b.attn || c.person || '', subj: `${k.name} ${b.no}`, msg: k.msg, cover: false, big: true });
}
/** 存成 PDF：跟傳真稿同一份版面，交給伺服器轉成 PDF，再讓手機分享（LINE、郵件）或存到「檔案」 */
export async function savePdf(b) {
  const k = kindOf(b.type); const c = store.get('contacts', b.cid) || {};
  toast('正在產生 PDF…');
  try {
    const fd = faxDoc(faxCopy(b), c, { to: '', attn: b.attn || c.person || '', subj: '', msg: '', cover: false, big: true });
    const r = await fetch('/api/pdf', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: fd.html }) });
    if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch (x) {} throw new Error(r.status === 404 ? '伺服器要先重新啟動才有這個功能（電腦版 設定備份 › 備份 › 重新啟動伺服器）' : m || '伺服器回應 ' + r.status); }
    const blob = await r.blob(); const name = `${k.name}_${b.no}_${String(cdisp(c) || '').replace(/[^0-9A-Za-z一-鿿]+/g, '')}.pdf`;
    const file = new File([blob], name, { type: 'application/pdf' }); const url = URL.createObjectURL(blob);
    const can = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    const { el, close } = sheet('PDF 好了', `<div class="card ph"><b>${esc(name)}</b><span class="muted">${Math.ceil(blob.size / 1024)} KB</span></div>
      ${can ? '<p><button class="btn" id="pdfShare">分享／存到檔案</button></p>' : ''}
      <p><a class="btn ${can ? 'ghost' : ''}" id="pdfDl" href="${url}" download="${esc(name)}">下載 PDF</a></p>
      <p><a class="btn ghost" href="${url}" target="_blank" rel="noopener">打開看看</a></p>`, 1);
    el.querySelector('[data-x]').onclick = () => { close(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
    el.querySelector('#pdfShare')?.addEventListener('click', async () => { try { await navigator.share({ files: [file], title: name }); } catch (x) { if (x.name !== 'AbortError') toast('分享失敗：' + (x.message || x)); } });
  } catch (x) { toast('存成 PDF 失敗：' + (x.message || x)); }
}
// 傳真狀態：最新一筆傳真工作
const lastJob = b => { const f = faxHistory(b).filter(x => x.job && store.get('faxjobs', x.job)).slice(-1)[0]; return f ? store.get('faxjobs', f.job) : null; };
const hm = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const recentHtml = () => store.list('bills').filter(b => b.type === K.type && !b.hist && billHit(b, S().q)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, S().q.trim() ? 50 : 8).map(b => `<a href="#${K.id}/v/${encodeURIComponent(b.id)}"><div class="gm"><b>${esc(cname(b.cid))}</b><small>${esc(b.no)}・${esc(slash(b.date))}・${fmt(totals(b).total)} 元</small></div><span class="go">${faxTag(b)} ›</span></a>`).join('') || `<div class="row muted">${S().q.trim() ? '找不到符合的' + K.name : '還沒有' + K.name}</div>`;
function faxTag(b) {
  if (K.nofax) return '';
  const j = lastJob(b); if (!j) return faxHistory(b).length ? '<small class="muted">已手動傳真</small>' : '<small class="muted">未傳真</small>';
  return j.status === 'sent' ? `<small class="good">已傳真 ${hm(j.doneAt || j.at)}</small>` : j.status === 'failed' ? '<small class="bad">傳真失敗</small>' : '<small class="warn">傳真中…</small>';
}
function poCard(b) {
  if (!b) return '';
  if (K.nofax) return `<div class="card sent" data-po="${b.id}"><b>${K.name} ${esc(b.no)}</b><small>${esc(cname(b.cid))}・${fmt(totals(b).total)} 元・電腦版「${K.desk}」看得到</small><div class="pst done">已存，庫存已增加</div></div>`;
  const j = lastJob(b);
  const st = !j ? '<div class="pst">還沒傳真</div>' : j.status === 'sent' ? `<div class="pst done">已傳真 ${hm(j.doneAt || j.at)}<small>${esc(j.msg || '')}</small></div>` : j.status === 'failed' ? `<div class="pst failed">失敗<small>${esc(j.msg || '')}</small></div>` : `<div class="pst queued">${j.status === 'sending' ? '傳送中…' : '排隊中，等傳真小幫手'}</div>`;
  return `<div class="card sent" data-po="${b.id}"><b>${K.name} ${esc(b.no)}</b><small>${esc(cname(b.cid))}・${fmt(totals(b).total)} 元・電腦版「${K.desk}」看得到</small>${st}
    ${!j || j.status === 'failed' ? `<button class="btn ghost" data-refax="${b.id}">${j ? '重試傳真' : '傳真這張'}</button>` : ''}<button class="btn ghost" data-pdf="${b.id}">存成 PDF</button><div class="note" data-fh></div></div>`;
}
function bindCard(view) {
  view.querySelectorAll('[data-pdf]').forEach(btn => btn.onclick = async () => { const b = store.get('bills', btn.dataset.pdf); if (!b) return; btn.disabled = true; await savePdf(b); btn.disabled = false; });
  view.querySelectorAll('[data-refax]').forEach(btn => btn.onclick = async () => {
    const b = store.get('bills', btn.dataset.refax); const c = store.get('contacts', b?.cid); if (!b || !c) return;
    if (!c.fax) { toast('這家' + K.pl + '的資料沒有傳真號碼'); return; }
    if (!window.confirm(`確定要傳真${K.name} ${b.no} 給 ${cname(c.id)}（${faxDial(c, c.fax)}）？`)) return;
    btn.disabled = true; try { await sendFax(b); toast('已排入傳真'); } catch (x) { toast('排入傳真失敗：' + x.message); btn.disabled = false; }
  });
  const fh = view.querySelector('[data-fh]'); if (fh) api.get('/api/fax/helper').then(r => { if (fh.isConnected) fh.textContent = r.online ? (r.busy ? `傳真小幫手正在送 ${r.busy}` : '傳真小幫手在線上') : '⚠ 傳真小幫手沒有在執行，傳真會排隊'; }).catch(() => {});
}
export function onPOChange(view, ch) {
  if (!(ch.has('faxjobs') || ch.has('bills'))) return;
  const rc = view.querySelector('#prec'); if (rc) rc.innerHTML = recentHtml();
  view.querySelectorAll('[data-po]').forEach(old => { const t = document.createElement('div'); t.innerHTML = poCard(store.get('bills', old.dataset.po)); if (t.firstElementChild) old.replaceWith(t.firstElementChild); });
  bindCard(view);
}
function poView(view, id) {
  const b = store.get('bills', id); if (!b) { view.innerHTML = '<div class="hd"><a class="back" href="#' + K.id + '">‹ ' + K.name + '</a></div><div class="card ph"><b>找不到這張' + K.name + '</b></div>'; return; }
  const t = totals(b);
  view.innerHTML = `<div class="hd"><a class="back" href="#${K.id}">‹ ${K.name}</a><span class="sp"></span>${K.nofax ? '' : '<button class="chip" id="pedit">修改</button>'}</div>${poCard(b)}
    <div class="card list"><div class="row"><span>日期</span><span class="go">${esc(slash(b.date))}</span></div>${b[K.dk] ? `<div class="row"><span>${K.dl}</span><span class="go">${esc(slash(b[K.dk]))}</span></div>` : ''}${b.attn ? `<div class="row"><span>聯絡人</span><span class="go">${esc(b.attn)}</span></div>` : ''}</div>
    <div class="sec">品項</div><div class="card list">${(b.lines || []).filter(l => l.gid || l.n).map(l => `<div class="row"><div class="gm"><b>${esc(l.gid ? gname(l.gid, b.type) : l.n)}</b><small>${fmtQ(l.qty)} ${esc(l.u || store.get('goods', l.gid)?.unit || '')} × ${p4(l.price)}</small></div><span class="go">${fmt(lineAmt(l))}</span></div>`).join('')}
      <div class="row"><span>小計</span><span class="go">${fmt(t.net)}</span></div>${b.tax ? `<div class="row"><span>稅</span><span class="go">${fmt(t.tax)}</span></div>` : ''}<div class="row"><b>總計</b><span class="go"><b>${fmt(t.total)}</b></span></div></div>
    ${b.note ? `<div class="sec">備註</div><div class="card"><div class="row">${esc(b.note)}</div></div>` : ''}
    ${K.nofax ? '<div class="note" style="text-align:left">要修改或刪除這張進貨單，請到電腦版「採購進貨」（會動到庫存和應付帳款）。</div>' : ''}<div ${K.nofax ? 'hidden' : ''}><div class="sec">傳真紀錄</div><div class="card list">${faxHistory(b).reverse().map(f => { const j = f.job ? store.get('faxjobs', f.job) : null; return `<div class="row"><span>${esc(hm(f.at))}　${esc(f.to)}</span><span class="go">${j ? (j.status === 'sent' ? '<small class="good">已傳真</small>' : j.status === 'failed' ? `<small class="bad">失敗：${esc(j.msg || '')}</small>` : '<small class="warn">傳送中</small>') : '<small class="muted">手動</small>'}</span></div>`; }).join('') || '<div class="row muted">還沒傳真</div>'}</div>
    <p><button class="btn ghost" id="pedit2">修改這張${K.name}</button></p>
    <p><button class="btn ghost danger" id="pdel">刪除這張${K.name}</button></p></div>`;
  bindCard(view);
  view.querySelectorAll('#pedit, #pedit2').forEach(x => x.onclick = () => editPO(b));
  view.querySelector('#pdel').onclick = async () => {
    const used = store.list('bills').filter(x => (K.type === 'QUO' ? x.fromQuote : K.type === 'PO' ? x.fromPO : null) === b.id).map(x => x.no);
    const faxed = faxHistory(b).length;
    const warn = [used.length ? `已經轉成${K.type === 'QUO' ? '銷貨單' : '進貨單'} ${used.join('、')}（那張不會跟著刪）` : '', faxed ? '已經傳真給' + K.pl + '，刪掉不會通知' + K.pl : ''].filter(Boolean);
    if (!window.confirm(`確定刪除${K.name} ${b.no}（${cname(b.cid)}・${fmt(totals(b).total)} 元）？${warn.length ? '\n\n注意：\n・' + warn.join('\n・') : ''}`)) return;
    try { await store.remove('bills', b.id); } catch (x) { toast('刪除失敗：' + x.message); return; }
    store.log('刪除', `${K.name} ${b.no}｜${cname(b.cid)}｜${fmt(totals(b).total)} 元（手機）`);
    const e = load(); if (e.editId === b.id) { S().cur = blank(); keep(); }
    if (S().last === b.id) S().last = '';
    toast(`已刪除${K.name} ${b.no}`); location.hash = '#' + K.id;
  };
}

// ---------- 選廠商、加品項 ----------
function sheet(title, body, right = '') {
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>${right ? '完成' : '取消'}</button><b>${title}</b><span style="width:40px"></span></div>${body}`;
  document.body.append(el); document.body.classList.add('noscroll');
  return { el, close: () => { el.remove(); document.body.classList.remove('noscroll'); } };
}
function pickSupplier(onPick) {
  const { el, close } = sheet('選' + K.pl, '<div class="search"><input type="search" id="sq" placeholder="' + K.pl + '名稱、代號" autocomplete="off"></div><div class="card list" id="sl"></div>');
  const all = (K.party === 'C' ? customers() : suppliers()).map(c => ({ c, t: [c.code, c.name, c.short, ...(c.aliases || [])].filter(Boolean).join(' ') }));
  const draw = v => { el.querySelector('#sl').innerHTML = all.filter(x => matchQ(x.t, qTerms(v))).slice(0, 60).map(x => `<a href="#" data-id="${x.c.id}"><span class="mono muted">${esc(x.c.code)}</span>${esc(cdisp(x.c))}<span class="go">${x.c.fax ? '' : '<small class="muted">無傳真</small>'}</span></a>`).join('') || '<div class="row muted">找不到</div>'; };
  el.querySelector('#sq').addEventListener('input', ev => draw(ev.target.value)); draw('');
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('#sl').addEventListener('click', ev => { const a = ev.target.closest('[data-id]'); if (!a) return; ev.preventDefault(); close(); onPick(a.dataset.id); });
  setTimeout(() => el.querySelector('#sq').focus(), 50);
}
function pickGoods(done) {
  const { el, close } = sheet('加品項', '<div class="search"><input type="search" id="gq" placeholder="規格或品名" autocomplete="off" autocorrect="off" autocapitalize="off"></div><div class="card list" id="gl"></div>', 1);
  const C = calc();
  const draw = v => { el.querySelector('#gl').innerHTML = search(v, '').slice(0, 50).map(g => `<a href="#" data-id="${g.id}"><div class="gm"><b>${esc(g.name)}</b><small>${esc(g.code)}・庫存 ${C.stock[g.id] ? fmtQ(Object.values(C.stock[g.id]).reduce((a, b) => a + b, 0)) : '—'}</small></div><span class="go">＋</span></a>`).join('') || `<div class="row muted">${v.trim() ? '找不到' : '輸入規格或品名'}</div>`; };
  let tm = 0; el.querySelector('#gq').addEventListener('input', ev => { clearTimeout(tm); tm = setTimeout(() => draw(ev.target.value), 150); }); draw('');
  el.querySelector('[data-x]').onclick = () => { close(); done(); };
  el.querySelector('#gl').addEventListener('click', ev => { const a = ev.target.closest('[data-id]'); if (!a) return; ev.preventDefault(); addToPO(a.dataset.id); a.querySelector('.go').textContent = '✓'; });
  setTimeout(() => el.querySelector('#gq').focus(), 50);
}
