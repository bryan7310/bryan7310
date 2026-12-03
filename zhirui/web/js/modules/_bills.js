// 單據共用：清單、編輯器、列印（銷貨、進貨、報價、採購、出入庫、調撥、收付款）
import { $, $$, esc, fmt, fmtQ, fp4, today, uid, matchQ, qTerms, roc, slash, thisMonth, money, isoOf, downloadText, ls, dayN, lineSeq, shiftMonth, range25, month25 } from '../core/util.js';
import { store } from '../core/store.js';
import { toast, modal, confirm, combo, pager, tabs, printHTML, keepWhile, reserveWin, dropWin, onSearch } from '../core/ui.js';
import { TYPES, totals, lineAmt, calc, nextNo, cname, cshort, cdisp, wname, gname, goodsLabel, customers, suppliers, defWh, qtyAt, bqty, uRate, lastSale, unitPrice, unitFactor, setHistPur, setHistSale, histSaleReady, costOf, lineUnit, lineKg, qtyHist, goodsWt, lineRate, wtSrc } from '../core/calc.js';
import { api } from '../core/api.js';
import { printName } from '../core/names.js';
import { labelPicker } from './labels.js';
import { faxDialog, billPdf } from './faxes.js';
import { openMaster } from './master.js';
import { openAsm, asmContent } from './assembly.js';
import { stockBtn, bindStockBtns } from './stockadj.js';
import { printShip, shipFormat, shipImportLines, shipTemplateXlsx, stockAdjust, specView, billKg, kgText, songquanParse, songquanLines, printSongquan, ruyangRead, ruyangLines, ruyangTpl, hostPrint, printPrc, fengminTpl } from './ship.js';

export const billText = b => { const C = calc(); const c = C.ct[b.cid]; return [b.no, c?.code, c?.name, c?.short, b.cn, b.note, ...(b.lines || []).flatMap(l => { const g = C.g[l.gid]; return [g?.code, g?.name, g?.spec, l.n, l.memo]; })].filter(Boolean).join(' '); };
export const partyLabel = b => { const C = calc(); const c = C.ct[b.cid]; return c ? cdisp(c) : (b.cn || '—'); };

/**
 * 單據清單頁。opts: {key, title, types:[...], tabList:[[k,label]], newTypes:[type...], extraHead(html), extraRow(b)->html, actions(b)->html}
 * state 由呼叫端保存（ui 物件），以便切換頁面後保留。
 */
// ---------- 期間快捷鍵（全部、本月、上月、上月 25 結帳）與日期區間 ----------
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return isoOf(new Date(y, m, 0)); };
// 月份一律 25 結（上月 26 日～本月 25 日）
function quickPeriods() {
  const cur = month25(), prev = shiftMonth(cur, -1); const [f1, t1] = range25(cur), [f2, t2] = range25(prev);
  return [
    { label: '全部', from: '', to: '' },
    { label: `${+cur.slice(5)}月`, from: f1, to: t1, title: `25 結：${f1.slice(5).replace('-', '/')}～${t1.slice(5).replace('-', '/')}` },
    { label: `${+prev.slice(5)}月`, from: f2, to: t2, title: `25 結：${f2.slice(5).replace('-', '/')}～${t2.slice(5).replace('-', '/')}` },
  ];
}
const inPeriod = (b, f, t) => (!f || (b.date || '') >= f) && (!t || (b.date || '') <= t);
/** 期間列：快捷鍵（附張數）、其他月份、日期區間 */
function periodBar(ui, count) {
  const ps = quickPeriods();
  return `<div class="tools" style="margin-top:8px;align-items:center"><span class="muted small">期間</span>${ps.map(p => `<button type="button" class="btn sm ${p.from === ui.from && p.to === ui.to ? 'pri' : ''}" data-per="${p.from}|${p.to}"${p.title ? ` title="${p.title}"` : ''}>${p.label}${count ? `（${count(p)}）` : ''}</button>`).join('')}<input type="month" id="bmon" title="其他月份" aria-label="其他月份"><span class="muted small">日期區間</span><input type="date" id="bfrom" value="${esc(ui.from)}"><span class="muted">～</span><input type="date" id="bto" value="${esc(ui.to)}"></div>`;
}
function bindPeriod(el, ui, redraw) {
  el.querySelectorAll('[data-per]').forEach(b => b.addEventListener('click', () => { [ui.from, ui.to] = b.dataset.per.split('|'); ui.page = 0; redraw(); }));
  $('#bmon', el)?.addEventListener('change', e2 => { if (!e2.target.value) return; [ui.from, ui.to] = range25(e2.target.value); ui.page = 0; redraw(); });
  $('#bfrom', el)?.addEventListener('change', e2 => { ui.from = e2.target.value; ui.page = 0; redraw(); });
  $('#bto', el)?.addEventListener('change', e2 => { ui.to = e2.target.value; ui.page = 0; redraw(); });
}
/** 搜尋框：中文輸入法組字中不重畫（否則打不出中文），組字完成或一般輸入才重畫 */
function bindSearch(el, ui, redraw, delay = 0) {
  const inp = $('#bq', el); if (!inp) return;
  if (inp._zrBind) { inp._zrBind.redraw = redraw; return; }   // 重畫後保留下來的同一個搜尋框：不重複綁
  const box = inp._zrBind = { redraw }; let timer = null;
  const go = () => { ui.q = inp.value; ui.page = 0; clearTimeout(timer); timer = setTimeout(() => { if (!el.isConnected) return; keepWhile(inp, () => box.redraw()); const i = $('#bq', el); if (i && document.activeElement !== i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, delay); };
  inp.addEventListener('input', e2 => { if (e2.isComposing) return; go(); });
  inp.addEventListener('compositionend', go);
}
const csvOf = (name, head, rows) => downloadText(name + '.csv', '﻿' + [head, ...rows].map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n'), 'text/csv');
function billsCsv(title, list, C) {
  const rows = list.map(b => { const T = TYPES[b.type] || {}; const t = C ? (C.tot[b.id] || totals(b)) : totals(b); const ls = (b.lines || []).filter(l => l.txt === undefined); return [slash(b.date), T.name || b.type, b.no, partyLabel(b), ls.map(l => `${l.gid ? gname(l.gid, b.type) : l.n || ''} ×${fmtQ(l.qty)}`).join('；'), b.hist && b.oamt != null ? Math.round(b.oamt) : (T.lines ? Math.round(t.total) : +b.amount || 0), T.lines && T.party && !T.doc && !b.hist ? +b.paid || 0 : '', b.note || '']; });
  csvOf(`${title}_${today()}`, ['日期', '類型', '單號', '對象', '內容', '金額', '已收付', '備註'], rows);
}
export function billList(el, opts, ui) {
  ui.tab ??= 'all'; ui.q ??= ''; ui.from ??= ''; ui.to ??= ''; ui.page ??= 0;
  const C = calc();
  const types = opts.types;
  const typeOk = b => ui.tab === 'all' ? types.includes(b.type) : ui.tab.split(',').includes(b.type);
  const q = qTerms(ui.q);
  // 舊系統搬來的歷史單據（伺服器另一表）第一次用到時整批載入，之後和新平台的單一起列、一起搜尋
  let histNote = '', hist = [];
  if (opts.histTypes) {
    const cached = histCache.get(opts.histTypes.join(','));
    if (cached) hist = cached;
    else { histNote = '<span class="muted small">載入舊系統的單據…</span>'; histFetch(opts.histTypes).then(() => { if (el.isConnected) billList(el, opts, ui); }).catch(e2 => toast('歷史單據載入失敗：' + (e2.message || e2))); }
  }
  const base = [...C.bills, ...hist].filter(b => typeOk(b) && (!q.length || matchQ(billText(b), q)));
  let list = base.filter(b => inPeriod(b, ui.from, ui.to));
  list = list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.no).localeCompare(String(a.no)));
  const [s, e, pg] = pager(opts.key, list.length, ui.page);
  const sumT = list.reduce((a, b) => a + (TYPES[b.type].ps || 1) * (b.hist ? totals(b).total : (C.tot[b.id]?.total || 0)), 0);
  const byId = new Map(list.map(b => [b.id, b]));
  const csvBtn = `<button class="btn" id="bcsv" ${list.length ? '' : 'disabled'}>匯出 Excel (CSV)</button>`;
  el.innerHTML = `
    <div class="head"><h1>${esc(opts.title)}</h1><span class="sp"></span>${(opts.newTypes || []).map(t => `<button class="btn ${t === (opts.priType || opts.newTypes[0]) ? 'pri' : ''}" data-new="${t}">＋ ${TYPES[t].name}</button>`).join('')}${opts.extraHead || ''}${csvBtn}</div>
    <div class="panel">
      <div class="tools">${opts.tabList ? tabs('t', opts.tabList, ui.tab) : ''}<input type="search" id="bq" placeholder="搜尋單號、客戶／廠商、商品、備註" value="${esc(ui.q)}"><span class="muted small">${list.length} 張・合計 ${fmt(sumT)}</span>${histNote}</div>
      ${periodBar(ui, p => base.filter(b => inPeriod(b, p.from, p.to)).length)}
      <div class="tw" style="margin-top:10px"><table><thead><tr><th>日期</th><th>單號</th><th>${types.some(t => TYPES[t].party === 'S') ? '廠商' : types.some(t => TYPES[t].party === 'C') ? '客戶' : '倉庫'}</th><th>內容</th>${opts.cols ? opts.cols.map(c => `<th class="${c.cls || ''}">${c.label}</th>`).join('') : ''}<th class="n">金額</th><th>狀態</th><th></th></tr></thead>
      <tbody>${list.length ? list.slice(s, e).map(b => billRow(b, opts, C)).join('') : `<tr><td colspan="9"><div class="empty"><b>沒有單據</b>${histNote ? '舊系統的單據載入中…' : ui.q || ui.from || ui.to ? '試試清除搜尋或期間' : '按右上角的按鈕新增'}</div></td></tr>`}</tbody></table></div>${pg}
    </div>`;
  const redraw = () => billList(el, opts, ui);
  bindSearch(el, ui, redraw);
  bindPeriod(el, ui, redraw);
  $('#bcsv', el).addEventListener('click', () => billsCsv(opts.title, list, C));
  el.addEventListener('tab', e2 => { ui.tab = e2.detail.val; ui.page = 0; redraw(); }, { once: true });
  el.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => { ui.page = +b.dataset.to; redraw(); }));
  el.querySelectorAll('[data-new]').forEach(b => b.addEventListener('click', () => openBill(b.dataset.new, null, opts.onSaved)));
  el.querySelectorAll('tr.row').forEach(tr => tr.addEventListener('click', e2 => { if (e2.target.closest('button,a')) return; if (tr.dataset.hist) return histView(byId.get(tr.dataset.id), () => { if (el.isConnected) billList(el, opts, ui); }); openBill(null, tr.dataset.id, opts.onSaved); }));
  el.querySelectorAll('[data-hprint]').forEach(b => b.addEventListener('click', () => printBill(byId.get(b.dataset.hprint))));
  el.querySelectorAll('[data-hfax]').forEach(b => b.addEventListener('click', () => faxDialog(byId.get(b.dataset.hfax), () => { if (el.isConnected) billList(el, opts, ui); })));
  opts.bind && opts.bind(el);
}
function billRow(b, opts, C) {
  const T = TYPES[b.type]; const t = C.tot[b.id] || totals(b);
  const lines = (b.lines || []).filter(l => l.txt === undefined);
  const content = b.type === 'ASM' ? asmContent(b) : T.lines ? `${lines.slice(0, 2).map(l => esc(l.gid ? gname(l.gid, b.type) : l.n || '')).join('、')}${lines.length > 2 ? `…等 ${lines.length} 項` : ''}` : esc(b.note || b.cat || '');
  let status = '';
  if (T.lines && T.party && !T.doc) { const due = t.total - (+b.paid || 0); status = due <= 0 ? '<span class="pill ok">已結清</span>' : +b.paid > 0 ? `<span class="pill warn">尚欠 ${fmt(due)}</span>` : '<span class="pill">未收付</span>'; }
  if (b.type === 'SALE' && b.invNo) status += ` <span class="pill blue">發票 ${esc(b.invNo)}</span>`;
  if (b.type === 'QUO' && b.toBill) status += ' <span class="pill ok">已轉銷貨</span>';
  if (b.type === 'PO' && b.received) status += ' <span class="pill ok">已進貨</span>';
  if (b.type === 'PUR' && !b.hist) {   // 進貨單：有單價高於上次進價的行就標出來
    const ws = lines.map(l => { const w = purWarn(b, l, C.g[l.gid], C); return w ? `${gname(l.gid, b.type)} ${fp4(+l.price)}：${w}` : ''; }).filter(Boolean);
    if (ws.length) status += ` <span class="pill bad" title="${esc(ws.join('\n'))}">單價偏高 ${ws.length} 項</span>`;
  }
  if (opts.status) status += opts.status(b);
  if (b.hist) status = '';
  if (b.arYm) status += ` <span class="pill" title="這張算在指定月份的應收">應收 ${+b.arYm.slice(5)} 月</span>`;
  return `<tr class="row" data-id="${b.id}" ${b.hist ? 'data-hist="1"' : ''}><td class="nowrap">${esc(slash(b.date))}</td><td class="mono nowrap">${esc(b.no)}${opts.tabList && opts.tabList.length > 2 ? `<span class="sub">${T.name}</span>` : ''}</td><td class="nowrap">${esc(T.party ? partyLabel(b) : T.transfer ? wname(b.wid) + ' → ' + wname(b.toWid) : wname(b.wid))}</td><td class="muted">${content}</td>${opts.cols ? opts.cols.map(c => `<td class="${c.cls || ''}">${c.cell(b)}</td>`).join('') : ''}<td class="n">${fmt(b.hist ? totals(b).total : T.lines ? t.total : b.amount)}</td><td>${status}</td><td class="r nowrap">${b.hist ? (b.type === 'PO' && b.cid ? `<button class="btn xs" data-hfax="${b.id}">傳真</button>` : `<button class="btn xs" data-hprint="${b.id}">列印</button>`) : opts.actions ? opts.actions(b) : ''}</td></tr>`;
}

// ---------- 舊系統歷史單據（唯讀，存在伺服器另一個表，向伺服器查） ----------
const histCache = new Map(), histPending = new Map();
/** 舊系統歷史單據改過（例如合併客戶／供應商）後清掉記憶體快取，下次用新版本重抓 */
// 舊系統每種單據、每個客戶／廠商各幾張（開單下拉排序用）：第一次開單時抓一次；伺服器還沒重新啟動（沒有這個 API）就只算新平台的
let histCnt = null, histCntBusy = false;
function ensureHistCnt() { if (histCnt || histCntBusy) return; histCntBusy = true; api.get('/api/hist/counts').then(r => { histCnt = r.counts || {}; }).catch(() => { histCnt = {}; }).finally(() => { histCntBusy = false; }); }
export function resetHistCache(stamp) { histCnt = null; histCache.clear(); histPending.clear(); if (stamp) store.histVer = stamp; }
/** 整批載入這幾種單據的歷史資料：先看這台瀏覽器的快取（版本相同就直接用），否則向伺服器一次抓 10000 張；載過留在記憶體與快取 */
function histFetch(types) {
  const key = types.join(',');
  if (histCache.has(key)) return Promise.resolve(histCache.get(key));
  if (histPending.has(key)) return histPending.get(key);
  const p = (async () => {
    const stamp = store.histVer || ''; let out = null;
    const c = await store.cacheGet('hist:' + key);
    if (c && c.stamp === stamp && Array.isArray(c.rows)) out = c.rows;
    if (!out) {
      out = [];
      // 伺服器一次只能處理一個查詢，所以逐批依序抓
      for (const type of types) {
        let offset = 0;
        for (;;) { const r = await api.get(`/api/hist/all?type=${encodeURIComponent(type)}&limit=10000&offset=${offset}`); out.push(...r.rows); offset += r.rows.length; if (!r.rows.length || offset >= r.total) break; }
      }
      store.cachePut('hist:' + key, { stamp, rows: out });
    }
    for (const b of out) b.hist = true;
    histCache.set(key, out); histPending.delete(key);
    if (types.includes('PUR')) setHistPur(out.filter(b => b.type === 'PUR'));   // 成本推算也用舊系統進貨單
    if (types.includes('SALE')) setHistSale(out.filter(b => b.type === 'SALE'));   // 上次單價也查舊系統銷貨單
    return out;
  })();
  histPending.set(key, p);
  p.catch(() => histPending.delete(key));
  return p;
}
/** 登入後在背景先把各種歷史單據載好，打開清單時就不用等 */
export const loadHistPur = () => histFetch(['PUR', 'PUR_RET', 'PO']);
export async function preloadHist() {
  for (const types of [['PUR', 'PUR_RET', 'PO'], ['SALE', 'SALE_RET'], ['QUO', 'RFQ']]) {
    try { await histFetch(types); } catch (e) { break; }
    await new Promise(r => setTimeout(r, 300));
  }
}
/** 歷史單據檢視；按「修改」用單據編輯器改，存回舊系統歷史資料（onSaved：存好後通知清單重畫） */
export function histView(b, onSaved) {
  const C = calc(); const T = TYPES[b.type] || {}; const c = C.ct[b.cid]; const lines = b.lines || [];
  const body = `<div class="banner">舊系統搬來的歷史單據，不計入現在的庫存與應付；銷貨單會接在舊系統應收資料之後計入應收帳款。按「修改」可以更正內容。</div>
    <div class="grid" style="margin-bottom:10px"><div><span class="muted small">${T.party === 'S' ? '廠商' : '客戶'}</span><div>${esc(c ? c.name : b.cn || '—')}</div></div><div><span class="muted small">日期</span><div>${esc(slash(b.date))}</div></div><div><span class="muted small">單號</span><div class="mono">${esc(b.no)}</div></div>${b.valid ? `<div><span class="muted small">有效期限</span><div>${esc(slash(b.valid))}</div></div>` : ''}${b.deliv ? `<div><span class="muted small">交期</span><div>${esc(slash(b.deliv))}</div></div>` : ''}</div>
    <div class="tw"><table><thead><tr><th>#</th><th>品名規格</th><th class="n">數量</th><th>單位</th><th class="n">單價</th><th class="n">金額</th></tr></thead><tbody>
    ${(seq => lines.map((l, i) => l.txt !== undefined ? `<tr><td></td><td colspan="5" class="muted">${esc(l.txt)}</td></tr>` : `<tr><td class="muted">${seq[i]}</td><td>${esc(l.gid ? gname(l.gid, b.type) : l.n || '')}${l.memo ? `<span class="sub">${esc(l.memo)}</span>` : ''}</td><td class="n">${fmtQ(l.qty)}</td><td class="muted">${esc(l.u || C.g[l.gid]?.unit || '')}</td><td class="n">${fp4(l.price)}</td><td class="n">${fmt(lineAmt(l))}</td></tr>`).join(''))(lineSeq(lines)) || '<tr><td colspan="6" class="muted">沒有明細</td></tr>'}</tbody>
    <tfoot><tr><td colspan="5" class="n">總計</td><td class="n"><b>${fmt(b.oamt != null ? b.oamt : totals(b).total)}</b></td></tr></tfoot></table></div>${b.note ? `<p class="muted small">備註：${esc(b.note)}</p>` : ''}`;
  modal({ title: `${T.name || b.type} ${b.no}`, width: 760, body, footer: '<button class="btn" data-print>列印</button><span class="sp"></span><button class="btn" data-close>關閉</button><button class="btn pri" data-hedit>修改</button>', onOpen(m, close) { m.querySelector('[data-print]').onclick = () => printBill(b); m.querySelector('[data-hedit]').onclick = () => { close(); openHistBill(b, onSaved); }; } });
}

// ---------- 編輯器 ----------
let edit = null, dlg = null, onSavedCb = null;
/** 用單據編輯器修改舊系統歷史單據：存檔寫回伺服器的歷史資料（不變成一般單據，不計庫存帳款） */
export function openHistBill(b, onSaved) {
  onSavedCb = onSaved;
  edit = JSON.parse(JSON.stringify(b)); edit.lines = edit.lines || []; edit.hist = true;
  edit._orig = JSON.parse(JSON.stringify(b)); edit._o0 = b.oamt != null ? +b.oamt : null; edit._s0 = totals({ ...b, hist: false }).total;
  delete edit.oamt;   // 編輯時總額依明細計算；存檔時再換算回舊系統總額
  edit._err = '';
  drawBill();
}
/** 歷史單據改過：更新記憶體與瀏覽器快取，不必整批重抓 */
function histPatch(b, stamp) {
  for (const [key, arr] of histCache) {
    const i = arr.findIndex(x => x.id === b.id); if (i < 0) continue;
    arr[i] = b;
    if (stamp) store.cachePut('hist:' + key, { stamp, rows: arr });
    if (key.split(',').includes('PUR')) setHistPur(arr.filter(x => x.type === 'PUR'));
    if (key.split(',').includes('SALE')) setHistSale(arr.filter(x => x.type === 'SALE'));
  }
  if (stamp) store.histVer = stamp;
}
export function openBill(type, id, onSaved, preset) {
  if (type === 'ASM' || (id && store.get('bills', id)?.type === 'ASM')) return openAsm(id);   // 組包單有自己的畫面
  onSavedCb = onSaved;
  const C = calc();
  if (id) { const b = store.get('bills', id); if (!b) return toast('找不到這張單據'); edit = JSON.parse(JSON.stringify(b)); edit.lines = edit.lines || []; type = edit.type; }
  else {
    const T = TYPES[type]; const d = today();
    edit = { type, date: d, no: nextNo(type, d), cid: '', wid: defWh()?.id || '', toWid: store.list('warehouses').find(w => w.id !== defWh()?.id)?.id || '', aid: store.list('accounts')[0]?.id || '', lines: T.lines ? [{ gid: '', qty: '', price: '' }] : [], disc: 0, tax: false, paid: 0, amount: '', note: '', ...(preset || {}) };
    if (T.lines && preset?.lines?.length) edit.lines = preset.lines;
  }
  edit._err = '';
  drawBill();
  // 舊系統歷史銷貨單還沒載入時先載，載好後幫還沒有單價的明細補上「上次單價」
  if (['SALE', 'SALE_RET', 'QUO', 'SO'].includes(edit.type) && !histSaleReady()) {
    const cur = edit;
    histFetch(['SALE', 'SALE_RET']).then(() => {
      if (edit !== cur || !dlg) return; const C = calc(); let n = 0;
      cur.lines.forEach(l => { if (l.gid && !(+l.price) && C.g[l.gid] && applyLast(l, C.g[l.gid])) n++; });
      if (n) redrawLines(dlg.el);
    }).catch(() => {});
  }
}
function drawBill() {
  const e = edit, T = TYPES[e.type], C = calc();
  const ship = e.type === 'SALE' || e.type === 'SALE_RET';
  const priced = !T.transfer && e.type !== 'OUT';
  const showCost = ['SALE', 'SALE_RET', 'QUO', 'SO'].includes(e.type);
  const whs = store.list('warehouses'), accts = store.list('accounts');
  const balHint = T.party && e.cid && C.bal[e.cid] != null && !T.doc ? `<div class="hint muted small">目前${T.party === 'C' ? '應收' : '應付'} ${fmt(C.bal[e.cid])} 元</div>` : '';
  const body = `
    ${e.hist ? '<div class="banner">修改舊系統搬來的歷史單據：存檔只更正這張歷史單據，不計入現在的庫存與應付；銷貨單的金額會反映到應收帳款。</div>' : ''}
    <div class="grid bhead" style="align-items:start">
      <div class="f"><label for="b-date">單據日期</label><input type="date" id="b-date" value="${esc(e.date)}"></div>
      <div class="f"><label for="b-no">單號</label><input id="b-no" value="${esc(e.no)}" class="mono"></div>
      ${T.party ? `<div class="f" style="grid-column:span 2"><label for="b-cid">${T.party === 'C' ? '客戶' : '供應商'}</label><div class="combo"><input id="b-cid" placeholder="打代號、名稱或簡稱的任何字" value="${esc(partyLabel(e) === '—' ? '' : partyLabel(e))}"></div>${balHint}</div>` : ''}
      ${T.lines && !T.doc && !(ship && whs.length <= 1) ? `<div class="f"><label for="b-wid">${T.transfer ? '調出倉庫' : '倉庫'}</label><select id="b-wid">${whs.map(w => `<option value="${w.id}" ${w.id === e.wid ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>` : ''}
      ${T.transfer ? `<div class="f"><label for="b-toWid">調入倉庫</label><select id="b-toWid">${whs.map(w => `<option value="${w.id}" ${w.id === e.toWid ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>` : ''}
      ${T.money && !T.lines ? `<div class="f"><label for="b-amount">金額</label><input id="b-amount" class="num" inputmode="decimal" value="${esc(e.amount)}"></div><div class="f"><label for="b-aid">結算帳戶</label><select id="b-aid">${accts.map(a => `<option value="${a.id}" ${a.id === e.aid ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>` : ''}
      ${!T.lines && !T.party ? `<div class="f"><label for="b-cat">項目</label><input id="b-cat" value="${esc(e.cat || '')}" placeholder="例如：運費、水電"></div>` : ''}
      ${e.type === 'SALE' || e.type === 'SALE_RET' ? `<div class="f"><label for="b-arym">應收月份</label><input type="month" id="b-arym" value="${esc(e.arYm || '')}" title="空白＝依日期（25 結）；這張要算到別的月份應收才填"></div>` : ''}
      ${e.type === 'PRC' ? `<div class="f" style="grid-column:span 2"><label for="b-proc">加工內容（印在加工單上）</label><input id="b-proc" list="procList" value="${esc(e.proc || '')}" placeholder="例如：電鍍鎳、三價鍍鋅＋除氫、熱處理、耐落（全周）"><datalist id="procList">${PROC_OPTS.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>` : ''}
      ${T.doc ? `<div class="f"><label for="b-valid">${e.type === 'PO' || e.type === 'SO' ? '交期' : e.type === 'PRC' ? '預計回廠日' : '有效期限'}</label><input type="date" id="b-valid" value="${esc(e.valid || e.deliv || '')}"></div>${e.type === 'SO' ? `<div class="f"><label for="b-cpo">客戶單號</label><input id="b-cpo" value="${esc(e.cpo || '')}"></div>` : ''}<div class="f"><label for="b-attn">聯絡人</label><input id="b-attn" value="${esc(e.attn || '')}"></div>` : ''}
    </div>
    ${T.lines ? `<div class="tw"><table class="lines" id="lines"><thead><tr><th style="width:44px" class="c">項次</th><th style="min-width:260px">商品</th><th style="width:100px" class="r">數量</th><th style="width:96px">單位</th>${priced ? '<th style="width:100px" class="r">單價</th><th style="width:90px" class="r">小計</th>' : ''}<th style="width:170px">${ship ? '備註（印在出貨單最後一欄）' : '備註'}</th>${showCost ? '<th style="width:90px" class="r">成本單價</th><th style="width:170px">成本來源</th>' : ''}${WT_TYPES.includes(e.type) ? '<th style="width:86px" class="r" title="每支幾公克；預設帶這個商品上次的單重，可以改">單重 g</th>' : ''}<th style="width:30px"></th></tr></thead><tbody>${e.lines.map((l, i) => lineRow(l, i)).join('')}</tbody></table></div>
      <div class="tools"><button class="btn sm" id="addLine">＋ 加一行</button><button class="btn sm" id="addTxt">＋ 加備註</button><button class="btn sm" id="newGoods">＋ 新增商品</button>${T.party && !e.hist ? `<button class="btn sm" id="custHist" title="這個${T.party === 'C' ? '客戶' : '廠商'}以前${T.party === 'C' ? '買' : '進'}過的每一項（新平台＋舊系統），可以用品名篩選、直接加到這張單">${T.party === 'C' ? '客戶' : '廠商'}歷史交易</button>` : ''}${ship ? '<button class="btn sm" id="xlLines" title="Excel 欄位：客料號、數量、採購單號、單重、出貨後庫存。單重有填：商品資料的單重改成這個數字；出貨後庫存有填：儲存時把即時庫存調成這個數字">匯入豐餘 Excel</button><button class="btn sm" id="xlTpl">下載匯入範本</button><span class="muted small">Excel 欄位：客料號、數量、採購單號、單重、出貨後庫存（後兩個可不填）</span>' : ''}${ship && e.type === 'SALE' ? '<button class="btn sm" id="sqPdf" title="匯入崧泉 ERP 的「訂單出貨憑證」PDF：明細加進這張單，出貨單號、日期等資訊一起記下">匯入崧泉出貨單 PDF</button><button class="btn sm" id="ryPo" title="匯入如陽科技的「採購憑單」（PDF 或照片）：用 AI 讀出採購單號和明細，依產品編號（客料號）對到商品；劃線取消的行會跳過">匯入如陽採購單</button>' : ''}</div>
      ${ship ? `<div class="sumbox"><div><span>總重（約）</span><b id="t-wt" title="依商品單重計算；沒填單重的用規格估算"></b></div><div><span>商品小計</span><b id="t-sub"></b></div><div><label class="check"><input type="checkbox" id="b-tax" ${e.tax ? 'checked' : ''}> 加 5% 營業稅</label><b id="t-tax"></b></div><div class="big"><span>合計</span><b id="t-total"></b></div>${e.hist ? '' : `<span class="sp" style="flex:1"></span><div><label for="b-paid" title="這張單當場${e.type === 'SALE' ? '收' : '退'}的現金；存檔後應收帳款會顯示已收">${e.type === 'SALE' ? '收現金' : '退現金'}</label><input id="b-paid" class="num" inputmode="decimal" placeholder="0" style="width:130px;border:1px solid var(--line-strong, var(--line));border-radius:7px;padding:6px 10px;text-align:right;background:var(--surface);font-size:16px" value="${+e.paid ? esc(e.paid) : ''}"></div><div><span>${e.type === 'SALE' ? '尚欠' : '尚未退'}</span><b id="t-due"></b></div>`}</div>`
      : T.party ? `<div class="tools" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="b-tax" ${e.tax ? 'checked' : ''}> 加 5% 營業稅</label><div class="f" style="width:120px"><input id="b-disc" class="num" placeholder="折讓" value="${e.disc || ''}" title="整單折讓金額"></div></div>
        <div class="totals"><div><span>總重（約）</span> <b id="t-wt"></b></div><div><span>小計</span> <b id="t-sub"></b></div><div><span>稅額</span> <b id="t-tax"></b></div><div class="big"><span>總額</span> <b id="t-total"></b></div>${!T.doc ? `<div><span>${T.party === 'C' ? '已收' : '已付'}</span> <input id="b-paid" class="num" style="width:110px;border:1px solid var(--line);border-radius:6px;padding:5px 8px;text-align:right" value="${e.paid || ''}"></div><div><span>結算帳戶</span> <select id="b-aid" style="border:1px solid var(--line);border-radius:6px;padding:5px 8px">${accts.map(a => `<option value="${a.id}" ${a.id === e.aid ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div><div><span>尚欠</span> <b id="t-due"></b></div>` : ''}</div>` : ''}` : ''}
    <div class="f"><label for="b-note">${ship ? '整張單備註（各行都沒填備註時，印在出貨單第一行最後一欄）' : '備註'}</label><textarea id="b-note" style="min-height:44px">${esc(e.note || '')}</textarea></div>
    ${e._err ? `<div class="err">${esc(e._err)}</div>` : ''}`;
  let footer = ship
    ? `<div class="dd" id="prDD"><button class="btn" id="prMenu" aria-haspopup="true" aria-expanded="false">列印 ▾</button><div class="dd-menu" hidden><button class="btn" id="printHost" title="交給伺服器電腦直接印到 LQ-310 中一刀，不用選紙張">主機直接列印（中一刀）</button><button class="btn" id="printHostNa" title="主機直接列印，不印單價、金額">主機列印（不含金額）</button><button class="btn" id="printShip">列印出貨單</button><button class="btn" id="printShipPn" title="品名前加印客料號">料號列印</button><button class="btn" id="printShipNa">列印（不含金額）</button><button class="btn" id="printShipPnNa" title="品名前加印客料號，不印單價、金額">豐餘列印</button><button class="btn" id="printFm" title="客料號＋品名、數量、單價、金額、採購單號（放大）；品名太長拿掉材質和表面處理">豐民列印</button><button class="btn" id="printRy" title="照如陽舊系統的出貨單：客料號＋品名、單價、金額、採購單號">如陽列印</button>${e.type === 'SALE' ? '<button class="btn" id="printSq" title="照崧泉「訂單出貨憑證」的欄位重印">崧泉列印</button>' : ''}</div></div><button class="btn sm" id="shipFmt" title="調整出貨單格式">格式</button><button class="btn" id="lblBill" ${e.id ? '' : 'title="會先儲存這張單"'}>標籤</button>${e.type === 'SALE' ? `<button class="btn" id="stkAdj" title="明細多一欄「盤點後庫存」：填出貨後實際點到的數量，儲存這張單時庫存就改成那個數字">調整即時庫存</button><button class="btn" id="kerryBill" title="加進「嘉里託運」清單，到那裡確認後再送出">${e.kerry ? '嘉里 ' + esc(e.kerry.no || '已送') : e.kerryQ ? '已加入嘉里託運' : '嘉里託運'}</button>` : ''}${e.type === 'SALE' ? '<button class="btn" id="toPO" title="用這張銷貨單的商品、數量開一張新採購單（廠商、單價空白，之後再填）">導入採購單</button>' : ''}<button class="btn danger" id="delBill" ${e.id ? '' : 'disabled title="還沒儲存的單據不用刪除"'}>刪除單據</button><span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="saveBill">儲存</button>`
    : `${e.id ? `<button class="btn danger" id="delBill">刪除</button>` : ''}${e.id && T.doc ? `<button class="btn" id="faxBill">傳真</button><button class="btn" id="pdfBill" title="跟傳真同一份版面，存成 PDF 檔（下載到這台電腦）；有改過要先按儲存">輸出 PDF</button>` : ''}${e.id && (e.type === 'QUO' || e.type === 'PO' || e.type === 'PUR' || e.type === 'PRC') ? `<button class="btn" id="printBill">列印</button>` : ''}${e.id && e.type === 'QUO' && !e.toBill ? `<button class="btn" id="toSale">轉成銷貨單</button>` : ''}${e.src ? `<a class="btn" href="${esc(srcUrl(e.src))}" target="_blank" rel="noopener">看原始單</a>` : ''}${e.id && e.type === 'SO' ? `<button class="btn" id="soClose">${e.closed ? '重新打開' : '結案'}</button>${!e.closed && soLeft(e).length ? '<button class="btn pri" id="soShip">出貨（轉銷貨單）</button>' : ''}` : ''}${e.id && e.type === 'PO' && !e.received ? `<button class="btn" id="toPur">轉成進貨單</button>` : ''}<span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="saveBill">儲存</button>`;
  const nav = navList(e.type); const pos = e.id ? nav.findIndex(b => b.id === e.id) : nav.length;
  let headExtra = T.lines ? `<button class="btn sm" id="navPrev" ${pos > 0 ? '' : 'disabled'} title="Alt+←">◀ 上一張</button><button class="btn sm" id="navNext" ${e.id && pos < nav.length - 1 ? '' : 'disabled'} title="Alt+→">下一張 ▶</button><button class="btn sm pri" id="saveBill2" title="Ctrl+S">儲存</button><button class="btn sm" id="dlgMax">${ls.get('zr.billMax', false) ? '還原' : '放大'}</button>` : '';
  if (dlg) dlg.close();
  if (e.hist) footer = footer.replace(/<button[^>]*id="(delBill|stkAdj|faxBill|pdfBill|toSale|toPur|toPO)"[^>]*>[^<]*<\/button>/g, '');   // 歷史單據：不能刪除、調庫存、轉單
  if (e.hist) headExtra = headExtra.replace(/<button[^>]*id="nav(Prev|Next)"[^>]*>[^<]*<\/button>/g, '');
  dlg = modal({ title: `${e.id ? '' : '新增'}${T.name}${e.id ? ' ' + e.no : ''}${e.hist ? '（舊系統）' : ''}`, width: T.lines ? 1240 : 760, body, footer, headExtra, closeOnBg: false, onOpen: bindBill, onClose: () => { dlg = null; } });
  if (T.lines && ls.get('zr.billMax', false)) dlg.el.classList.add('max');
}
function navList(type) { return store.list('bills').filter(b => b.type === type && !b.hist).sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.no).localeCompare(String(b.no))); }
function lineRow(l, i) {
  const C = calc(); const g = C.g[l.gid]; const T = TYPES[edit.type];
  const priced = !T.transfer && edit.type !== 'OUT'; const showCost = ['SALE', 'SALE_RET', 'QUO', 'SO'].includes(edit.type);
  const showWt = WT_TYPES.includes(edit.type);
  const span = 3 + (edit._cnt ? 1 : 0) + (priced ? 2 : 0) + 1 + (showCost ? 2 : 0) + (showWt ? 1 : 0);
  const del = `<td class="c-del"><button class="icon-btn" data-del="${i}" aria-label="刪除這行"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></td>`;
  if (l.txt !== undefined) return `<tr data-i="${i}" class="noteln"><td class="c-no"></td><td colspan="${span}"><div style="display:flex;align-items:center;gap:6px"><span class="pill" style="flex:none">備註</span><input data-f="txt" value="${esc(l.txt)}" placeholder="這一行備註，會印在單據上（例如：以上請分兩包裝、急件）"></div></td>${del}</tr>`;
  const have = lineHave(l);
  const units = g ? [[g.unit || 'PCS', g.unit || 'PCS'], ...(g.aunit ? [['a', `${g.aunit}（${fmtQ(g.arate || 1)}）`]] : []), ['H', 'H（百支）'], ['K', 'K（千支）'], ['KG', 'KG'], ['盒', '盒'], ['箱', '箱'], ['件', '件'], ['SET', 'SET']].filter((x, k, a) => a.findIndex(y => y[0] === x[0]) === k) : [];
  let cost = '';
  if (showCost) {
    const r = l.gid ? costOf(l, edit.date) : null; const base = !l.u && l.unit !== 'a';
const auto = l.gid && +l.cost > 0 ? costOf({ ...l, cost: 0 }, edit.date) : null;   // 這行自己填了成本時，系統原本算的（給使用者對照）
    cost = `<td class="n small c-c">${l.gid ? `<input class="num" data-lcost="${i}" inputmode="decimal" value="${r ? Math.round(r.c * 10000) / 10000 : ''}" placeholder="填成本" style="${r?.line ? 'font-weight:700' : ''}" title="可以直接改：改了只算這張單這一行（利潤、報表照這個）；清空就回到系統自動算的。查不到成本時填的，也會存到商品資料的手動成本">` : ''}</td><td class="muted small csrc c-src" title="${r ? esc(r.src) : '查無成本'}${auto ? esc('；系統自動算的是 ' + fp4(auto.c) + '（' + auto.src + '）') : ''}">${r ? esc(r.src) + (auto ? `<br>自動 ${fp4(auto.c)}` : '') : l.gid ? '—' : ''}</td>`;
  }
  const no = lineSeq(edit.lines)[i];
  return `<tr data-i="${i}"><td class="c-no">${no}</td><td class="c-g"><div class="combo"><input data-f="gid" value="${esc(g ? goodsLabel(g, edit.type) : l.n || '')}" placeholder="打料號、品名、客料號搜尋"></div>${have != null ? `<div class="have ${(T.stock === -1 || T.transfer) && bqty(l, g) > have ? 'bad' : ''}">${esc(wname(edit.wid))}庫存 ${fmtQ(have)} ${esc(g?.unit || '')}</div>` : ''}<div class="have" id="lcv-${i}">${convHtml(l, g)}</div>${l._lp ? `<div class="lp">${esc(l._lp)}</div>` : ''}${edit.type === 'PRC' && g ? prcStockHtml(l, g, i, C) : ''}${edit.type === 'PRC' && g && +l.qty && !prcIsKg(l) && prcKg(l, g) ? `<div class="have">約 ${esc(kgText({ kg: prcKg(l, g), miss: 0 }))}（電鍍按重量計價的話，單位選 KG、數量填重量）</div>` : ''}${g ? `<div class="glinks"><a href="#" data-spec="${i}">規格・圖面${g.dwg ? '（附客戶圖）' : ''}</a><a href="#" data-gedit="${i}">修改商品</a>${edit.cid ? `<a href="#" data-ghist="${i}" title="這個${T.party === 'S' ? '廠商' : '客戶'}、這個商品的歷史交易">歷史明細</a>` : ''}</div>` : ''}</td>
    <td class="c-q"><input data-f="qty" class="num" inputmode="decimal" value="${esc(l.qty)}"></td>
    <td class="c-u">${g ? `<select data-f="unit">${units.map(([v, lb]) => `<option value="${v}" ${(l.unit === 'a' ? 'a' : l.u || g.unit || 'PCS') === v ? 'selected' : ''}>${esc(lb)}</option>`).join('')}</select>` : `<input data-f="nu" value="${esc(l.unit || '')}" placeholder="單位">`}</td>
    ${edit._cnt ? `<td class="c-k">${g ? `<input data-f="cnt" class="num" inputmode="decimal" value="${esc(l.cnt ?? '')}" placeholder="不動" title="這張單扣完以後，實際點到的數量（${esc(g.unit || 'PCS')}）；儲存後庫存就是這個數字"><div class="have" data-cnth="${esc(g.id)}">${esc(cntHint(g.id))}</div>` : ''}</td>` : ''}
    ${priced ? `<td class="c-p"><input data-f="price" class="num" inputmode="decimal" value="${esc(l.price)}">${(w => w ? `<div class="pwarn">${esc(w)}</div>` : '')(priceWarn(l, g))}</td><td class="n c-s" id="ls-${i}">${fmt(lineAmt(l))}</td>` : ''}
    <td class="c-m"><input data-f="memo" value="${esc(l.memo || '')}" placeholder="${edit.type === 'SALE' || edit.type === 'SALE_RET' ? '例如採購單號' : ''}"></td>
    ${cost}${showWt ? `<td class="c-wt">${g && unitFactor(g.unit || 'PCS')[0] === 'p' ? `<input data-f="wt" class="num" inputmode="decimal" value="${esc(l.wt ?? '')}" placeholder="${(w => w ? fp4(w) : '')(goodsWt(g))}" title="每支幾公克">` : ''}</td>` : ''}${del}</tr>`;
}
/** 歷史明細：某客戶／廠商與某商品的全部交易（新平台單據＋舊系統歷史單據） */
/** 商品的歷史銷貨（kind='S'）或進貨（kind='P'）明細：所有客戶／廠商，新平台＋舊系統 */
export async function goodsHistory(gid, kind) {
  const C = calc(); const g = C.g[gid]; if (!g) return;
  const sale = kind === 'S'; const types = sale ? ['SALE', 'SALE_RET'] : ['PUR', 'PUR_RET'];
  const unitOf = l => l.unit === 'a' ? (g.aunit || '') : (l.u || g.unit || '');
  const live = store.list('bills').filter(b => types.includes(b.type)).flatMap(b => (b.lines || []).filter(l => l.gid === gid).map(l => ({ date: b.date || '', type: b.type, no: b.no, id: b.id, cid: b.cid, qty: +l.qty || 0, unit: unitOf(l), price: +l.price || 0, amt: lineAmt(l) })));
  const m = modal({ title: `歷史${sale ? '銷貨' : '進貨'}明細｜${g.name}`, width: 860, body: '<div class="muted">載入中…</div>', footer: '<span class="muted small" id="ghSum"></span><span class="sp"></span><button class="btn" data-close>關閉</button>' });
  let hist = [];
  try { const r = await api.histPrices(gid, 2000); hist = (r.rows || []).filter(x => types.includes(x.type)).map(x => ({ date: x.date || '', type: x.type, no: x.no, hist: true, cid: x.cid, qty: +x.qty || 0, unit: x.u || g.unit || '', price: +x.price || 0, amt: lineAmt({ qty: x.qty, price: x.price, u: x.u }) })); } catch (e) { /* 舊單據載入失敗就只顯示新平台的 */ }
  const all = [...live, ...hist].sort((a, b) => b.date.localeCompare(a.date) || String(b.no).localeCompare(String(a.no)));
  const mb = m.el.querySelector('.mb'); const who = sale ? '客戶' : '廠商';
  mb.innerHTML = all.length ? `<div class="tw"><table><thead><tr><th>日期</th><th>單據</th><th>單號</th><th>${who}</th><th class="n">數量</th><th>單位</th><th class="n">單價</th><th class="n">金額</th></tr></thead><tbody>${all.map(x => `<tr ${x.id ? `class="row" data-open="${x.id}"` : ''}><td class="nowrap">${esc(slash(x.date))}</td><td class="nowrap">${esc(TYPES[x.type]?.name || x.type)}${x.hist ? '<span class="muted small">（舊）</span>' : ''}</td><td class="mono">${esc(x.no || '')}</td><td>${esc(cdisp(C.ct[x.cid]) || '')}</td><td class="n">${fmtQ(x.qty)}</td><td>${esc(x.unit)}</td><td class="n">${fp4(x.price)}</td><td class="n">${fmt(x.amt)}</td></tr>`).join('')}</tbody></table></div><p class="muted small" style="margin:8px 0 0">點新平台的單據可以打開；（舊）是舊系統搬來的，單價 0 的明細不列。</p>`
    : `<div class="empty"><b>沒有${sale ? '銷貨' : '進貨'}紀錄</b>新平台和舊系統都查不到這個商品的${sale ? '銷貨' : '進貨'}單</div>`;
  const tq = all.reduce((s, x) => s + (x.type.endsWith('_RET') ? -x.qty : x.qty), 0); const last = all.find(x => x.price > 0);
  m.el.querySelector('#ghSum').textContent = all.length ? `共 ${all.length} 筆・${new Set(all.map(x => x.cid).filter(Boolean)).size} 家${who}・數量合計 ${fmtQ(tq)}${last ? `・最近單價 ${fp4(last.price)}（${slash(last.date)}）` : ''}` : '';
  mb.querySelectorAll('[data-open]').forEach(tr => tr.addEventListener('click', () => { const b = store.get('bills', tr.dataset.open); if (b) { m.close(); openBill(b.type, b.id); } }));
}
/** 客戶／廠商歷史交易（2026-12-02 使用者要的，照舊系統「客戶貨品歷史交易明細」）：這個客戶買過（廠商進過）的每一項，新平台＋舊系統；上面可以用品名篩選，onAdd 有給就能直接加到正在開的單 */
export async function partyHistory(cid, onAdd) {
  const C = calc(); const c = C.ct[cid]; if (!c) return; const sale = c.kind === 'C'; const types = sale ? ['SALE', 'SALE_RET'] : ['PUR', 'PUR_RET'];
  const rowsOf = b => (b.lines || []).filter(l => l.txt === undefined && (l.gid || l.n)).map(l => { const g = C.g[l.gid];
    return { date: b.date || '', type: b.type, no: b.no, id: b.hist ? '' : b.id, hist: !!b.hist, gid: g ? l.gid : '', code: g?.code || '', name: g?.name || l.n || '', qty: +l.qty || 0, unit: l.unit === 'a' ? (g?.aunit || '') : (l.u || g?.unit || ''), u: l.u || '', lu: l.unit || '', price: +l.price || 0,
      text: g ? [g.code, g.name, g.spec, g.spec2, g.custName, g.alias, g.vcode].filter(Boolean).join(' ') : (l.n || '') }; });
  let all = store.list('bills').filter(b => b.cid === cid && types.includes(b.type) && !b.hist).flatMap(rowsOf); let loading = true, q = '', sort = 'date'; const MAX = 300;
  const m = modal({ title: `${sale ? '客戶' : '廠商'}歷史交易｜${cdisp(c)}`, width: 980,
    body: `<div class="tools" style="margin-bottom:8px"><input type="search" id="phQ" placeholder="品名、料號、規格篩選（空白隔開多個字）" style="flex:1;min-width:16em"><select id="phS"><option value="date">最近的在前</option><option value="code">照料號</option></select></div><div id="phB"></div>`,
    footer: '<span class="muted small" id="phSum"></span><span class="sp"></span><button class="btn" data-close>關閉</button>' });
  const box = m.el.querySelector('#phB');
  const draw = () => {
    const T2 = qTerms(q); let list = T2.length ? all.filter(x => matchQ(x.text + ' ' + x.no, T2)) : all.slice();
    list.sort(sort === 'code' ? (a, b) => String(a.code || '~' + a.name).localeCompare(String(b.code || '~' + b.name)) || b.date.localeCompare(a.date) : (a, b) => b.date.localeCompare(a.date) || String(b.no).localeCompare(String(a.no)));
    box.innerHTML = list.length ? `<div class="tw" style="max-height:60vh;overflow:auto"><table><thead><tr><th>料號</th><th>品名</th><th class="n">數量</th><th>單位</th><th class="n">單價</th><th>交易日期</th><th>交易單號</th>${onAdd ? '<th></th>' : ''}</tr></thead><tbody>${list.slice(0, MAX).map((x, i) => `<tr><td class="mono small">${esc(x.code)}</td><td>${esc(x.name)}</td><td class="n"${x.type.endsWith('_RET') ? ' style="color:var(--bad)"' : ''}>${x.type.endsWith('_RET') ? '−' : ''}${fmtQ(x.qty)}</td><td>${esc(x.unit)}</td><td class="n">${x.price ? fp4(x.price) : ''}</td><td class="nowrap">${esc(slash(x.date))}</td><td class="mono nowrap">${esc(x.no)}${x.type.endsWith('_RET') ? '<span class="sub">退回</span>' : ''}${x.hist ? '<span class="sub">舊系統</span>' : ''}</td>${onAdd ? `<td>${x.gid ? `<button class="btn xs" data-add="${i}" title="把這個商品和單價加到這張單（數量自己填）">加入</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : `<div class="empty"><b>${loading ? '載入中…' : q ? '沒有符合的交易' : '沒有交易紀錄'}</b></div>`;
    m.el.querySelector('#phSum').textContent = `${loading ? '舊系統資料載入中…　' : ''}共 ${list.length} 筆${list.length > MAX ? `（先顯示 ${MAX} 筆，打品名可以縮小範圍）` : ''}・${new Set(list.map(x => x.gid || x.name)).size} 種商品`;
    box.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { const x = list[+b.dataset.add]; onAdd({ gid: x.gid, price: x.price, u: x.u, unit: x.lu }); b.textContent = '已加入'; b.disabled = true; toast(`已加入：${x.name}（單價 ${x.price ? fp4(x.price) : '未填'}）`); });
  };
  onSearch(m.el.querySelector('#phQ'), v => { q = v; draw(); }); m.el.querySelector('#phS').onchange = ev => { sort = ev.target.value; draw(); };
  draw();
  try { for (const type of types) { let offset = 0; for (;;) { const r = await api.hist({ cid, type, limit: 1000, offset }); if (!m.el.isConnected) return; all = all.concat((r.rows || []).flatMap(b => rowsOf({ ...b, hist: true }))); offset += (r.rows || []).length; draw(); if (!(r.rows || []).length || offset >= r.total) break; } } } catch (e) { /* 舊系統查不到就只顯示新平台的 */ }
  loading = false; if (m.el.isConnected) draw();
}
export async function lineHistory(gid, cid) {
  const C = calc(); const g = C.g[gid]; const c = C.ct[cid]; if (!g || !c) return;
  const sale = c.kind === 'C';
  const types = sale ? ['SALE', 'SALE_RET', 'QUO'] : ['PUR', 'PUR_RET', 'PO', 'RFQ'];
  const unitOf = (l, gg) => l.unit === 'a' ? (gg?.aunit || '') : (l.u || gg?.unit || '');
  const live = store.list('bills').filter(b => b.cid === cid && types.includes(b.type)).flatMap(b => (b.lines || []).filter(l => l.gid === gid).map(l => ({ date: b.date || '', type: b.type, no: b.no, id: b.id, qty: +l.qty || 0, unit: unitOf(l, g), price: +l.price || 0, amt: lineAmt(l) })));
  const m = modal({ title: `歷史明細｜${cdisp(c)}・${g.name}`, width: 760, body: '<div class="muted">載入中…</div>', footer: '<span class="muted small" id="lhSum"></span><span class="sp"></span><button class="btn" data-close>關閉</button>' });
  let hist = [];
  try { const r = await api.histPrices(gid, 200, cid); hist = (r.rows || []).filter(x => x.cid === cid).map(x => ({ date: x.date || '', type: x.type, no: x.no, hist: true, qty: +x.qty || 0, unit: x.u || g.unit || '', price: +x.price || 0, amt: Math.round((+x.qty || 0) * (+x.price || 0)) })); } catch (e) { /* 舊單據載入失敗就只顯示新平台的 */ }
  const all = [...live, ...hist].sort((a, b) => b.date.localeCompare(a.date) || String(b.no).localeCompare(String(a.no)));
  const mb = m.el.querySelector('.mb');
  mb.innerHTML = all.length ? `<div class="tw"><table><thead><tr><th>日期</th><th>單據</th><th>單號</th><th class="n">數量</th><th>單位</th><th class="n">單價</th><th class="n">金額</th></tr></thead><tbody>${all.map(x => `<tr ${x.id ? `class="row" data-open="${x.id}"` : ''}><td class="nowrap">${esc(slash(x.date))}</td><td>${esc(TYPES[x.type]?.name || x.type)}${x.hist ? '<span class="muted small">（舊）</span>' : ''}</td><td class="mono">${esc(x.no || '')}</td><td class="n">${fmtQ(x.qty)}</td><td>${esc(x.unit)}</td><td class="n">${fp4(x.price)}</td><td class="n">${fmt(x.amt)}</td></tr>`).join('')}</tbody></table></div><p class="muted small" style="margin:8px 0 0">點新平台的單據可直接打開；「舊」是舊系統匯入的歷史單據。</p>` : '<div class="empty"><b>沒有交易紀錄</b>這個商品還沒跟這個對象交易過</div>';
  const tq = all.reduce((s, x) => s + x.qty, 0); const last = all.find(x => x.price > 0);
  m.el.querySelector('#lhSum').textContent = all.length ? `共 ${all.length} 筆・數量合計 ${fmtQ(tq)}${last ? `・最近單價 ${fp4(last.price)}（${slash(last.date)}）` : ''}` : '';
  mb.querySelectorAll('[data-open]').forEach(tr => tr.addEventListener('click', () => { const b = store.get('bills', tr.dataset.open); if (b) { m.close(); openBill(b.type, b.id); } }));
}
/** 加工單這一行已經入庫多少（其他入庫單記了 prcId＝這張加工單） */
function prcInOf(gid) {
  if (!edit?.id) return { qty: 0, list: [] };
  const list = store.list('bills').filter(b => b.type === 'IN' && (b.prcId === edit.id || b.prc === edit.id)).flatMap(b => (b.lines || []).filter(x => x.gid === gid).map(x => ({ no: b.no, date: b.date, qty: +x.qty || 0 })));
  return { qty: list.reduce((a, x) => a + x.qty, 0), list };
}
function prcStockHtml(l, g, i, C) {
  const tot = Object.values(C.stock[g.id] || {}).reduce((a, b) => a + b, 0); const q = bqty(l, g); const done = prcInOf(g.id);
  return `<div class="have prcstk" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;white-space:normal">庫存 ${stockBtn(g.id, tot, tot < 0 ? 'bad' : '', '目前所有倉庫合計；點一下調整庫存')} ${esc(g.unit || '')}
    ${done.qty ? `<span class="pill ok" title="${esc(done.list.map(x => `${x.no}　${slash(x.date)}　${fmtQ(x.qty)}`).join('\n'))}">已入庫 ${fmtQ(done.qty)}</span>` : ''}
    ${+l.qty > 0 ? `<button type="button" class="btn xs" data-prcin="${i}" title="加工回來了：把這一行的數量加進庫存（開一張其他入庫單）">${done.qty ? '再入庫' : `數量 ${fmtQ(q)} 入庫`}</button>` : ''}</div>`;
}
/** 加工回廠入庫：數量預設這一行的數量（換成商品單位），可以改；開一張其他入庫單 */
function prcInDialog(el, i) {
  const l = edit.lines[i]; const g = store.get('goods', l.gid); if (!g) return;
  if (!edit.id || !store.get('bills', edit.id)) return toast('這張加工單還沒儲存，先按「儲存」再入庫');
  const whs = store.list('warehouses'); const done = prcInOf(g.id); const q0 = bqty(l, g); const conv = !!(l.u || l.unit === 'a') && q0 !== (+l.qty || 0);
  const lu = l.unit === 'a' ? g.aunit : l.u || g.unit || '';
  modal({
    title: '加工回廠入庫', width: 520,
    body: `<p style="margin:0 0 4px"><b>${esc(g.name)}</b></p><p class="muted small mono" style="margin:0 0 10px">${esc(g.code || '')}・加工單 ${esc(edit.no || '')}</p>
      ${done.qty ? `<div class="banner info" style="margin-bottom:10px">這一項已經入庫過 ${fmtQ(done.qty)} ${esc(g.unit || '')}：${done.list.map(x => `${esc(x.no)}（${esc(slash(x.date))}，${fmtQ(x.qty)}）`).join('、')}。再入庫會再加一次。</div>` : ''}
      <div class="grid"><div class="f"><label for="pi-q">入庫數量（${esc(g.unit || 'PCS')}）</label><input id="pi-q" class="num" inputmode="decimal" value="${esc(q0)}"></div>
        <div class="f"><label for="pi-w">入哪個倉庫</label><select id="pi-w">${whs.map(w => `<option value="${esc(w.id)}" ${w.id === defWh() ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></div>
        <div class="f"><label for="pi-d">入庫日期</label><input type="date" id="pi-d" value="${today()}"></div></div>
      <p class="muted small" style="margin:8px 0 0">加工單這一行是 ${fmtQ(+l.qty || 0)} ${esc(lu)}${conv ? `，換算成 ${fmtQ(q0)} ${esc(g.unit || '')}` : ''}${lu && lu !== (g.unit || 'PCS') && !conv ? `；單位「${esc(lu)}」換不成 ${esc(g.unit || 'PCS')}，<b>請自己改成實際的${esc(g.unit || 'PCS')}數</b>` : ''}。會開一張其他入庫單，「庫存數量 › 出入庫」查得到。</p><div class="err" id="pi-e"></div>`,
    footer: '<span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="pi-ok">確認入庫</button>',
    onOpen(m, close) {
      const qi = m.querySelector('#pi-q'); qi.addEventListener('focus', () => qi.select()); qi.addEventListener('mouseup', ev => { if (qi.selectionStart === qi.selectionEnd) { ev.preventDefault(); qi.select(); } }); setTimeout(() => { qi.focus(); qi.select(); }, 50);   // 點進去整個選起來，直接打數字就蓋掉
      qi.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); m.querySelector('#pi-ok').click(); } });
      m.querySelector('#pi-ok').onclick = async ev => {
        const q = parseFloat(m.querySelector('#pi-q').value.replace(/,/g, '')); const d = m.querySelector('#pi-d').value || today(); const wid = m.querySelector('#pi-w').value;
        if (!(q > 0)) { m.querySelector('#pi-e').textContent = '請填入庫數量'; return; }
        const no = nextNo('IN', d, store.list('bills')); ev.target.disabled = true;
        try { await store.save('bills', uid('b'), { type: 'IN', no, date: d, wid, prcId: edit.id, lines: [{ gid: g.id, qty: q, price: 0 }], note: `加工回廠入庫（加工單 ${edit.no}${edit.cid ? '・' + cshort(edit.cid) : ''}）`, createdAt: Date.now(), updatedAt: Date.now(), createdBy: store.user.id }); }
        catch (e) { m.querySelector('#pi-e').textContent = '儲存失敗：' + e.message; ev.target.disabled = false; return; }
        store.log('新增', `其他入庫 ${no}（+${fmtQ(q)}）｜${g.name} 加工回廠入庫（加工單 ${edit.no}）`);
        close(); toast(`已入庫 ${fmtQ(q)} ${g.unit || ''}（${no}）`); redrawLines(el);
      };
    },
  });
}
function lineHave(l) { if (!l.gid || !edit || !edit.wid || TYPES[edit.type].doc) return null; return qtyAt(l.gid, edit.wid); }
function bindBill(el, close) {
  const e = edit, T = TYPES[e.type], C = calc();
  const v = (id, f) => { const x = el.querySelector('#' + id); if (x) x.addEventListener('input', () => { f(x.value); e._dirty = true; updateTotals(el); }); };
  v('b-date', x => e.date = x); v('b-no', x => e.no = x); v('b-note', x => e.note = x); v('b-amount', x => e.amount = x); v('b-cat', x => e.cat = x); v('b-paid', x => e.paid = x); v('b-disc', x => e.disc = x); v('b-cpo', x => e.cpo = x); v('b-arym', x => e.arYm = x); v('b-valid', x => { if (e.type === 'PO' || e.type === 'PRC' || e.type === 'SO') e.deliv = x; else e.valid = x; }); v('b-proc', x => e.proc = x); v('b-attn', x => e.attn = x);
  ['b-wid', 'b-toWid', 'b-aid'].forEach(id => { const x = el.querySelector('#' + id); if (x) x.addEventListener('change', () => { e[id.slice(2)] = x.value; if (id === 'b-wid') redrawLines(el); }); });
  const tax = el.querySelector('#b-tax'); if (tax) tax.addEventListener('change', () => { e.tax = tax.checked; updateTotals(el); });
  const cid = el.querySelector('#b-cid');
  // 客戶／供應商下拉的順序（2026-12-02 使用者要的）：這種單據開過最多張的排最前面（新平台＋舊系統）；一樣多的看全部單據的張數，再照代號
  ensureHistCnt();
  const partyRank = () => { const n = { ...(histCnt?.[e.type] || {}) }, all = {}; for (const t in histCnt || {}) for (const c in histCnt[t]) all[c] = (all[c] || 0) + histCnt[t][c]; for (const b of store.list('bills')) { if (!b.cid) continue; all[b.cid] = (all[b.cid] || 0) + 1; if (b.type === e.type) n[b.cid] = (n[b.cid] || 0) + 1; } return (x, y) => (n[y.id] || 0) - (n[x.id] || 0) || (all[y.id] || 0) - (all[x.id] || 0); };
  if (cid) combo(cid, { items: () => (T.party === 'C' ? customers() : suppliers()).sort(partyRank()).map(c => ({ id: c.id, label: c.short || c.name, sub: [c.code, c.short ? c.name : ''].filter(Boolean).join(' '), text: [c.code, c.name, c.short, ...(c.aliases || [])].join(' ') })), onPick: it => { e.cid = it.id; e._dirty = true; e.lines.forEach((l, i) => { if (l.gid && !l.price && C.g[l.gid]) applyLast(l, C.g[l.gid]); }); redrawLines(el); const h = el.querySelector('#b-cid').closest('.f').querySelector('.hint'); const bal = calc().bal[e.cid]; if (!T.doc && bal != null) { const t = `目前${T.party === 'C' ? '應收' : '應付'} ${fmt(bal)} 元`; if (h) h.textContent = t; else el.querySelector('#b-cid').closest('.f').insertAdjacentHTML('beforeend', `<div class="hint muted small">${esc(t)}</div>`); } }, onClear: () => { e.cid = ''; } });
  bindLines(el);
  el.querySelector('#custHist')?.addEventListener('click', () => { if (!e.cid) return toast('請先選' + (T.party === 'C' ? '客戶' : '供應商')); partyHistory(e.cid, (x) => {
    const nl = { gid: x.gid, qty: '', price: x.price || '' }; if (x.u) nl.u = x.u; if (x.unit === 'a') nl.unit = 'a';
    const last = e.lines[e.lines.length - 1]; if (last && last.txt === undefined && !last.gid && !last.n && !+last.qty) e.lines[e.lines.length - 1] = nl; else e.lines.push(nl);
    e._dirty = true; redrawLines(el);
  }); });
  el.querySelector('#addLine')?.addEventListener('click', () => { e.lines.push({ gid: '', qty: '', price: '' }); redrawLines(el); setTimeout(() => el.querySelector(`tr[data-i="${e.lines.length - 1}"] input`)?.focus(), 0); });
  el.querySelector('#addTxt')?.addEventListener('click', () => { e.lines.push({ txt: '' }); redrawLines(el); setTimeout(() => el.querySelector(`tr[data-i="${e.lines.length - 1}"] input`)?.focus(), 0); });
  el.querySelector('#newGoods')?.addEventListener('click', () => openMaster('goods', null, null, gid => {
    // 新商品放到最後一個空白行，沒有就加一行
    let l = e.lines.find(x => x.txt === undefined && !x.gid && !x.n && !+x.qty); if (!l) { l = { gid: '', qty: '', price: '' }; e.lines.push(l); }
    const g = calc().g[gid]; l.gid = gid; if (g) { const p = unitPrice(g, e.type); if (p !== '') l.price = p; } redrawLines(el);
  }));
  const xf = document.createElement('input'); xf.type = 'file'; xf.accept = '.xlsx,.xls,.csv';
  xf.onchange = async () => {
    const f = xf.files[0]; xf.value = ''; if (!f) return;
    try {
      const r = await shipImportLines(f, e);
      e.lines = e.lines.filter(l => l.gid || +l.qty || (l.txt !== undefined && String(l.txt).trim())).concat(r.add); e.lines.push({ gid: '', qty: '', price: '' });
      const nW = r.add.filter(l => l.setWt).length, nC = r.add.filter(l => l.cnt != null).length;
      if (nC && !e._cnt) { e._cnt = true; cntHead(el); }   // 有填出貨後庫存：自動打開「盤點後庫存」欄，儲存時調整
      redrawLines(el);
      toast(`已加入 ${r.add.length} 項${nW ? `；${nW} 項有單重（儲存時改商品單重）` : ''}${nC ? `；${nC} 項有出貨後庫存（儲存時調整庫存）` : ''}${r.miss.length ? `；找不到 ${r.miss.length} 個客料號：${r.miss.slice(0, 5).join('、')}${r.miss.length > 5 ? '…' : ''}` : ''}${r.multi.length ? `；${r.multi.length} 個客料號對到多個商品，已選上次賣過的` : ''}`);
    } catch (err) { toast('匯入失敗：' + (err.message || err)); }
  };
  el.querySelector('#xlLines')?.addEventListener('click', () => { if (!e.cid) toast('建議先選客戶，才能帶入上次單價'); xf.click(); });
  el.querySelector('#xlTpl')?.addEventListener('click', () => shipTemplateXlsx().catch(err => toast('下載失敗：' + (err.message || err))));
  el.querySelector('#saveBill').addEventListener('click', () => saveBill(close));
  el.querySelector('#saveBill2')?.addEventListener('click', () => saveBill(close));
  el.querySelector('#delBill')?.addEventListener('click', async () => { if (await confirm(`確定刪除 ${T.name} ${e.no}？`, { danger: true, ok: '刪除' })) { await store.remove('bills', e.id); store.log('刪除', `${T.name} ${e.no}`); close(); toast('已刪除'); onSavedCb && onSavedCb(); } });
  // 標籤、調整即時庫存：還沒儲存的單要先儲存
  const hasLines = () => e.lines.some(l => l.txt === undefined && (l.gid || l.n) && +l.qty > 0) || (toast('請先輸入商品和數量'), false);
  const afterSave = fn => () => e.id ? fn(e) : saveBill(close, fn);
  // 列印：一律先儲存（新單、改過的單都存），存好再印；win＝要開瀏覽器列印視窗（主機直接列印不用）
  const savePrint = (fn, win = true) => async () => {
    if (!hasLines()) return;
    if (e.hist) return fn(e);
    // 列印視窗等檢查都過了、真的要儲存時才開（先開的話，「儲存前請確認」會被新分頁蓋住，只看到一頁「儲存中」）
    let done = false;
    await saveBill(close, b => { done = true; fn(b); }, false, win ? reserveWin : null);
    setTimeout(() => { if (!done && win) dropWin(); }, 1500);
  };
  el.querySelector('#printBill')?.addEventListener('click', savePrint(b => printBill(b)));
  el.querySelector('#printHost')?.addEventListener('click', savePrint(b => hostPrint(b), false));
  el.querySelector('#printHostNa')?.addEventListener('click', savePrint(b => hostPrint(b, { noAmt: true }), false));
  el.querySelector('#printShip')?.addEventListener('click', savePrint(b => printShip(b)));
  el.querySelector('#printShipPn')?.addEventListener('click', savePrint(b => printShip(b, { pn: true })));
  el.querySelector('#printShipNa')?.addEventListener('click', savePrint(b => printShip(b, { noAmt: true })));
  el.querySelector('#printShipPnNa')?.addEventListener('click', savePrint(b => printShip(b, { pn: true, noAmt: true })));
  el.querySelector('#printFm')?.addEventListener('click', savePrint(b => printShip(b, { pn: true, label: '豐民列印', tpl: fengminTpl() })));
  el.querySelector('#printRy')?.addEventListener('click', savePrint(b => printShip(b, { pn: true, label: '如陽列印', tpl: ruyangTpl() })));
  el.querySelector('#printSq')?.addEventListener('click', savePrint(b => printSongquan(b)));
  // 列印下拉選單
  const prDD = el.querySelector('#prDD');
  if (prDD) {
    const menu = prDD.querySelector('.dd-menu'), btn = prDD.querySelector('#prMenu');
    const show = v => { menu.hidden = !v; btn.setAttribute('aria-expanded', String(v)); };
    btn.addEventListener('click', ev => { ev.stopPropagation(); show(menu.hidden); });
    menu.addEventListener('click', () => show(false));
    el.addEventListener('click', ev => { if (!prDD.contains(ev.target)) show(false); });
  }
  // 匯入崧泉 ERP 出貨單 PDF
  const sqf = document.createElement('input'); sqf.type = 'file'; sqf.accept = '.pdf,application/pdf';
  sqf.onchange = async () => {
    const f = sqf.files[0]; sqf.value = ''; if (!f) return;
    try {
      const P = await songquanParse(f);
      if ((e.sq || []).some(s => s.sn === P.head.sn) && !await confirm(`崧泉出貨單 ${P.head.sn} 已經匯入過這張單，還要再匯入一次嗎？`, { ok: '再匯入' })) return;
      if (!e.cid) { const cs = customers(); const c = cs.find(x => /崧泉/.test(x.name) && !/分公司/.test(x.name)) || cs.find(x => /崧泉/.test(x.name)); if (c) e.cid = c.id; }
      else if (!/崧泉/.test(store.get('contacts', e.cid)?.name || '')) toast('提醒：這張單的客戶不是崧泉');
      const fresh = !e.id && !e.lines.some(l => l.gid || l.n || (l.txt !== undefined && String(l.txt).trim()));
      if (fresh && /^\d{4}\/\d{1,2}\/\d{1,2}$/.test(P.head.date)) { const [y, m, d] = P.head.date.split('/'); e.date = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; }
      const r = songquanLines(P, e);
      e.sq = [...(e.sq || []).filter(s => s.sn !== P.head.sn), P.head];
      const tag = `崧泉出貨單 ${P.head.sn}（出貨日 ${P.head.date}${P.head.inv ? `、發票 ${P.head.inv}` : ''}）`;
      if (!String(e.note || '').includes(P.head.sn)) e.note = [String(e.note || '').trim(), tag].filter(Boolean).join('\n');
      e.lines = e.lines.filter(l => l.gid || l.n || +l.qty || (l.txt !== undefined && String(l.txt).trim())).concat(r.add); e.lines.push({ gid: '', qty: '', price: '' });
      drawBill();
      toast(`已匯入崧泉出貨單 ${P.head.sn}：${r.add.length} 項${r.miss.length ? `；${r.miss.length} 項找不到商品（已用品名先填，請從清單選商品）：${r.miss.slice(0, 4).join('、')}` : ''}${r.multi.length ? `；${r.multi.length} 個品號對到多個商品，已選上次賣過的` : ''}`);
    } catch (err) { toast('匯入失敗：' + (err.message || err)); }
  };
  el.querySelector('#sqPdf')?.addEventListener('click', () => sqf.click());
  // 匯入如陽採購單（採購憑單 PDF 或照片，用 Claude 讀）
  const ryf = document.createElement('input'); ryf.type = 'file'; ryf.accept = '.pdf,application/pdf,image/*'; ryf.multiple = true;
  ryf.onchange = async () => {
    const files = [...ryf.files]; ryf.value = ''; if (!files.length) return;
    const btn = el.querySelector('#ryPo'); if (btn) btn.disabled = true;
    const done = [], fail = [], warn = [];
    for (const [k, f] of files.entries()) {
      const b1 = el.querySelector('#ryPo'); if (b1) b1.textContent = `AI 讀取中 ${k + 1}/${files.length}…`;
      try {
        const P = await ruyangRead(f);
        const po = String(P.po_no || '').trim();
        if (po && e.lines.some(l => l.memo === po) && !await confirm(`如陽採購單 ${po} 已經匯入過這張單，還要再匯入一次嗎？`, { ok: '再匯入' })) continue;
        if (!e.cid) { const c = customers().find(x => /如陽/.test(x.name)); if (c) e.cid = c.id; }
        else if (!/如陽/.test(store.get('contacts', e.cid)?.name || '') && !warn.includes('客戶')) { warn.push('客戶'); toast('提醒：這張單的客戶不是如陽'); }
        const r = ruyangLines(P, e);
        const dues = [...new Set(P.lines.filter(x => !x.cancelled && x.due).map(x => x.due))];
        const tag = `如陽採購單 ${po}（採購日 ${P.po_date || '?'}${dues.length ? `，預進貨日 ${dues.join('、')}` : ''}）`;
        if (po && !String(e.note || '').includes(po)) e.note = [String(e.note || '').trim(), tag].filter(Boolean).join('\n');
        e.lines = e.lines.filter(l => l.gid || l.n || +l.qty || (l.txt !== undefined && String(l.txt).trim())).concat(r.add);
        done.push(`${po || f.name}：${r.add.length} 項${r.cancelled.length ? `（${r.cancelled.length} 項劃線取消沒匯入：${r.cancelled.join('、')}）` : ''}${r.miss.length ? `（${r.miss.length} 項找不到商品，已用品名先填：${r.miss.slice(0, 3).join('、')}）` : ''}${P.doubts ? `（AI 提醒：${P.doubts}）` : ''}`);
      } catch (err) { fail.push(`${f.name}：${err.message || err}`); }
    }
    e.lines.push({ gid: '', qty: '', price: '' });
    drawBill();
    const b2 = el.isConnected ? el.querySelector('#ryPo') : null; if (b2) { b2.disabled = false; b2.textContent = '匯入如陽採購單'; }
    if (done.length || fail.length) modal({ title: `匯入如陽採購單（${done.length} 張成功${fail.length ? `、${fail.length} 張失敗` : ''}）`, width: 640, body: `${done.length ? `<ul>${done.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${fail.length ? `<div class="banner">${fail.map(esc).join('<br>')}</div>` : ''}<p class="muted small">請核對數量和單價後再儲存；單價用採購單上的價格。</p>`, footer: '<span class="sp"></span><button class="btn pri" data-close>知道了</button>' });
  };
  el.querySelector('#ryPo')?.addEventListener('click', () => ryf.click());
  el.querySelector('#shipFmt')?.addEventListener('click', () => shipFormat(e));
  if (edit._cnt) cntHead(el); else colResize(el);   // 整個編輯器重畫（例如存檔被擋下來）以後，表頭的欄位要補回來
  el.querySelector('#stkAdj')?.addEventListener('click', () => {   // 明細多一欄「盤點後庫存」；再按一次收起來（填的數字留著，收起來就不會寫入）
    edit._cnt = !edit._cnt; cntHead(el); redrawLines(el);
    if (edit._cnt) { toast('已加「盤點後庫存」欄：填出貨後實際點到的數量，按儲存就會把庫存改成那個數字'); setTimeout(() => el.querySelector('#lines [data-f="cnt"]')?.focus(), 50); }
  });
  el.querySelector('#lblBill')?.addEventListener('click', afterSave(b => labelPicker(b)));
  el.querySelector('#faxBill')?.addEventListener('click', () => faxDialog(e, () => drawBill()));
  el.querySelector('#pdfBill')?.addEventListener('click', async ev => { const bt = ev.currentTarget; bt.disabled = true; await billPdf(e); bt.disabled = false; });
  el.querySelector('#toSale')?.addEventListener('click', () => convertBill(e, 'SALE', close));
  el.querySelector('#soShip')?.addEventListener('click', () => soToSale(e, close));
  el.querySelector('#kerryBill')?.addEventListener('click', afterSave(async b => { const K = await import('./kerry.js'); const cur = store.get('bills', b.id) || b;
    if (!cur.kerry) { if (cur.kerryQ) { close(); location.hash = '#kerry'; return; } const nb = await K.kerryQueue(cur); if (nb && edit && edit.id === nb.id) { edit.kerryQ = true; const btn = el.querySelector('#kerryBill'); if (btn) btn.textContent = '已加入嘉里託運'; } return; }
    K.kerryShip(cur, nb => { if (!nb || !edit || edit.id !== nb.id) return; if (nb.kerry) edit.kerry = nb.kerry; else delete edit.kerry; const btn = el.querySelector('#kerryBill'); if (btn) btn.textContent = nb.kerry ? '嘉里 ' + (nb.kerry.no || '已送') : '送嘉里'; }); }));
  el.querySelector('#soClose')?.addEventListener('click', async () => { const b = store.get('bills', e.id); if (!b) return; const { closed, ...rest } = b; await store.save('bills', e.id, e.closed ? rest : { ...b, closed: today() }); toast(e.closed ? '已重新打開' : '已結案'); close(); });
  el.querySelector('#toPur')?.addEventListener('click', () => convertBill(e, 'PUR', close));
  el.querySelector('#toPO')?.addEventListener('click', () => { if (hasLines()) saveBill(close, saleToPO, false, null); });
  // 上一張／下一張、放大
  const go = async d => {
    if (e.hist) return;
    const nav = navList(e.type); const i = e.id ? nav.findIndex(b => b.id === e.id) : nav.length; const j = i + d;
    if (j < 0 || j >= nav.length) return toast(d < 0 ? '已經是第一張' : '已經是最後一張');
    if (e._dirty && !await confirm('這張單有修改還沒儲存，要放棄修改嗎？', { ok: '放棄修改' })) return;
    openBill(null, nav[j].id, onSavedCb);
  };
  el.querySelector('#navPrev')?.addEventListener('click', () => go(-1));
  el.querySelector('#navNext')?.addEventListener('click', () => go(1));
  el.querySelector('#dlgMax')?.addEventListener('click', ev => { const on = el.classList.toggle('max'); ev.target.textContent = on ? '還原' : '放大'; ls.set('zr.billMax', on); });
  el.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && ev.ctrlKey) saveBill(close);
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 's' || ev.key === 'S')) { ev.preventDefault(); document.activeElement?.blur?.(); setTimeout(() => saveBill(close), 0); }
    if (ev.altKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); go(ev.key === 'ArrowLeft' ? -1 : 1); }
  });
  updateTotals(el);
}
/** 這張單存檔以後，系統算出來這個商品在這個倉庫應該剩多少（目前庫存，加回這張單原本存過的，再算上現在畫面上的數量） */
function cntExpect(gid) {
  const C = calc(); const T = TYPES[edit.type]; const g = C.g[gid]; if (!g || !edit.wid) return null;
  let v = qtyAt(gid, edit.wid); const orig = edit.id ? store.get('bills', edit.id) : null; const sg = T.stock || 0;
  if (orig && orig.wid === edit.wid) for (const l of orig.lines || []) if (l.gid === gid) v -= sg * bqty(l, g);
  for (const l of edit.lines) if (l.gid === gid && l.txt === undefined) v += sg * bqty(l, g);
  return +v.toPrecision(12);
}
const cntHint = gid => { const v = cntExpect(gid); return v == null ? '' : `${TYPES[edit.type].stock > 0 ? '加完' : '扣完'}應剩 ${fmtQ(v)}`; };
/** 明細表頭的「盤點後庫存」欄（按「調整即時庫存」才出現，排在單位後面） */
function cntHead(el) {
  const tr = el.querySelector('#lines thead tr'); if (!tr) return; const th = tr.querySelector('.c-kh');
  if (!edit._cnt) { th?.remove(); } else if (!th) tr.children[3].insertAdjacentHTML('afterend', `<th class="r c-kh" style="width:120px" title="出貨後實際點到的數量（商品的基本單位）。儲存這張單時，${esc(wname(edit.wid))}的庫存就改成這個數字，差異自動開其他入庫／出庫單；沒填的不動">盤點後庫存</th>`);
  el.querySelector('#stkAdj')?.classList.toggle('pri', !!edit._cnt); colResize(el);
}
// 明細每一欄都可以拖曳表頭右邊調整寬度（2026-12-01 使用者要的）：寬度照欄位名稱記在這台電腦（zr.billColW），各種單據共用；點兩下回到預設
function colResize(el) {
  const tb = el.querySelector('#lines'); if (!tb) return; const W = ls.get('zr.billColW', {}) || {};
  const key = th => th.textContent.trim().replace(/[（(].*/, '').trim();
  const put = (th, w) => { if (th.dataset.w0 == null) th.dataset.w0 = th.getAttribute('style') || ''; if (w > 0) { th.style.width = th.style.minWidth = w + 'px'; } else th.setAttribute('style', th.dataset.w0); if (key(th) === '成本來源') { if (w > 0) tb.style.setProperty('--csrcw', w + 'px'); else tb.style.removeProperty('--csrcw'); } };
  for (const th of tb.querySelectorAll('thead th')) {
    const k = key(th); if (!k || th.querySelector('.colrz')) continue;
    if (+W[k] > 0) put(th, +W[k]);
    const h = document.createElement('span'); h.className = 'colrz'; h.title = '拖曳調整「' + k + '」欄的寬度；點兩下回到預設'; th.appendChild(h);
    h.addEventListener('pointerdown', ev => {
      ev.preventDefault(); ev.stopPropagation(); const x0 = ev.clientX, w0 = th.getBoundingClientRect().width; let w = 0; try { h.setPointerCapture(ev.pointerId); } catch (e) {}
      h.classList.add('on');
      const mv = e2 => { w = Math.max(k === '項次' ? 36 : 80, Math.round(w0 + e2.clientX - x0)); put(th, w); };   // 最窄 80：再窄數字會被切掉（15000 看起來像 150）
      const up = () => { h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); h.classList.remove('on'); if (w > 0) { w = Math.max(w, Math.round(th.getBoundingClientRect().width)); put(th, w);   // 縮不到那麼窄（欄名、內容撐著）就記實際的寬度
        const o = ls.get('zr.billColW', {}) || {}; o[k] = w; ls.set('zr.billColW', o); } };
      h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
    });
    h.addEventListener('dblclick', ev => { ev.preventDefault(); ev.stopPropagation(); const o = ls.get('zr.billColW', {}) || {}; delete o[k]; ls.set('zr.billColW', o); put(th, 0); });
    h.addEventListener('click', ev => ev.stopPropagation());
  }
}
/** 存檔後：把填了「盤點後庫存」的商品，庫存改成那個數字（跟系統的差異開其他入庫／出庫單補平，記盤點日）。回傳給使用者看的文字 */
async function applyCounts(e, doc, id) {
  const cnt = new Map(); for (const l of e.lines) { if (!l.gid || l.txt !== undefined || String(l.cnt ?? '').trim() === '') continue; const v = parseFloat(String(l.cnt).replace(/,/g, '')); if (!isNaN(v)) cnt.set(l.gid, v); }
  if (!cnt.size) return '';
  const wid = doc.wid || defWh()?.id; const d = today(); const ins = [], outs = []; const ops = []; const txt = [];
  for (const [gid, v] of cnt) {
    const g0 = store.get('goods', gid); if (!g0) continue; const diff = Math.round((v - qtyAt(gid, wid)) * 1000) / 1000;
    if (diff > 0) ins.push({ gid, qty: diff, price: 0 }); else if (diff < 0) outs.push({ gid, qty: -diff, price: 0 });
    const { id: _i, _by, ...r } = g0; ops.push({ col: 'goods', id: gid, data: { ...r, cntAt: d, updatedAt: Date.now() } });
    txt.push(`${g0.code || g0.name} → ${fmtQ(v)}${diff ? `（${diff > 0 ? '+' : ''}${fmtQ(diff)}）` : '（相符）'}`);
  }
  const made = []; const used = store.list('bills');
  for (const [type, lines] of [['IN', ins], ['OUT', outs]]) {
    if (!lines.length) continue; const no = nextNo(type, d, [...used, ...ops.filter(o => o.col === 'bills').map(o => o.data)]);
    ops.push({ col: 'bills', id: uid('b'), data: { type, no, date: d, wid, lines, ref: id, note: `盤點調整（${TYPES[doc.type].name} ${doc.no}）`, createdAt: Date.now(), updatedAt: Date.now(), createdBy: store.user.id } });
    made.push(`${TYPES[type].name} ${no}`);
  }
  await store.batch(ops);
  store.log(made.length ? '新增' : '修改', `${made.length ? made.join('、') + '｜' : ''}盤點調整（${TYPES[doc.type].name} ${doc.no}）：${txt.join('、')}`);
  return `庫存已改成盤點數：${txt.join('、')}`;
}
function redrawLines(el) { const tb = el.querySelector('#lines tbody'); if (!tb) return; tb.innerHTML = edit.lines.map((l, i) => lineRow(l, i)).join(''); bindLines(el); updateTotals(el); }
function applyLast(l, g) {
  if (edit.type === 'PRC') return applyLastPrc(l, g);
  if (!['SALE', 'SALE_RET', 'QUO', 'SO'].includes(edit.type)) return false;
  const x = lastSale(edit.cid, g.id, edit.date, edit.id); if (!x) return false;
  if (x.unit === 'a' && g.aunit && +g.arate > 1) { l.unit = 'a'; l.rate = +g.arate; l.price = x.price; }
  else if (x.u) { const [c1, f1] = unitFactor(x.u); const [c2, f2] = unitFactor(g.unit || ''); l.unit = ''; l.u = x.u; l.price = x.price; }
  else { l.unit = ''; l.rate = 1; l.price = x.price; }
  l._lp = `上次 ${slash(x.date)} 單價 ${fp4(x.price)}${x.u ? ' / ' + x.u : x.unit === 'a' ? ' / ' + g.aunit : ''}（${x.no}）`; return true;
}
/** 加工單每行約重：單位是 KG 就是數量本身，其他用商品單重估算 */
const prcKg = (l, g) => { const u = l.u || (l.unit !== 'a' ? l.unit : '') || ''; if (/kg/i.test(u)) return +l.qty || 0; const k = g ? lineKg(l, g) : 0; return isFinite(k) ? k : 0; };
const prcIsKg = l => /kg/i.test(l.u || (l.unit !== 'a' ? l.unit : '') || '');
const PROC_OPTS = ['電鍍鋅（三價鉻）', '電鍍鋅（三價鉻）＋除氫', '三價錏黑', '電鍍鎳', '電鍍鎳（銅底）', '染黑', '五彩', '電鍍鉻', '鍍青銅', '熱處理', '熱處理＋整直', '耐落（全周）', '耐落（單點）', '防鬆加工', '酸洗', '振動拋光', '外觀烤漆', '滾花', '搓牙'];
function applyLastPrc(l, g) {
  if (!edit.cid) return false;
  const prev = store.list('bills').filter(b => b.type === 'PRC' && b.cid === edit.cid && b.id !== edit.id && (b.date || '') <= (edit.date || '9')).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no)));
  for (const b of prev) { const x = (b.lines || []).find(y => y.gid === g.id && +y.price > 0); if (!x) continue; l.price = +x.price; if (x.u) { l.u = x.u; l.unit = ''; } l._lp = `上次加工 ${slash(b.date)} 單價 ${fp4(x.price)}${x.u ? ' / ' + x.u : ''}（${b.no}）`; return true; }
  return false;
}
/** 單價提醒：進貨單高於上次進價（優先同一廠商）；出貨單低於同客戶上次單價或低於成本 */
/** 進貨單某一行的單價是否高於上次進價（同廠商優先）；回傳提醒文字或空字串。編輯畫面與進貨單列表共用 */
function purWarn(b, l, g, C) {
  if (!g || !l.gid) return ''; const p = +l.price; if (!(p > 0)) return '';
  const [cls, f] = lineUnit(l, g);
  const d0 = dayN(b.date || today());
  const li = (C.purIdx[g.id] || []).filter(x => x.cls === cls && x.d <= d0 && x.no !== b.no).sort((a, c) => c.d - a.d);
  const x = li.find(y => y.cid && y.cid === b.cid) || li[0]; if (!x) return '';
  const last = x.per * f;
  // 高出 0.5% 以上才算（上次進價常只記到小數 3 位，0.2223 對 0.222 這種是四捨五入差，不提醒）
  return p > last * 1.005 ? `高於上次進價 ${fp4(last)}（${slash(x.date)} ${x.no}${x.cid && x.cid !== b.cid ? '・' + cdisp(C.ct[x.cid]) : ''}）` : '';
}
function priceWarn(l, g) {
  if (!g || !l.gid) return ''; const p = +l.price; if (!(p > 0)) return '';
  const C = calc(); const [cls, f] = lineUnit(l, g);
  if (edit.type === 'PUR') return purWarn(edit, l, g, C);
  if (edit.type === 'SALE') {
    const out = [];
    const x = lastSale(edit.cid, g.id, edit.date, edit.id);
    if (x) {
      let c2, perBase;
      if (x.u) { const [c, f2] = unitFactor(x.u); c2 = c; perBase = x.price / f2; }
      else if (x.unit === 'a' && g.aunit) { c2 = unitFactor(g.unit || '')[0]; perBase = x.price / (+x.rate || +g.arate || 1); }
      else { c2 = unitFactor(g.unit || '')[0]; perBase = x.price; }
      if (c2 === cls) { const last = perBase * f; if (p < last * 0.9999) out.push(`低於上次單價 ${fp4(last)}（${slash(x.date)}）`); }
    }
    const r = costOf(l, edit.date) || costOf(l, edit.date, null, null, null, true);
    if (r && p < r.c * 0.9999) out.push(`低於成本 ${fp4(r.c)}`);
    return out.join('；');
  }
  return '';
}
function showWarn(tr, l) {
  const td = tr.querySelector('[data-f="price"]')?.closest('td'); if (!td) return;
  const w = priceWarn(l, calc().g[l.gid]); let d = td.querySelector('.pwarn');
  if (!w) { d?.remove(); return; }
  if (!d) { d = document.createElement('div'); d.className = 'pwarn'; td.appendChild(d); }
  d.textContent = w;
}
function bindLines(el) {
  const C = calc();
  if (edit.type === 'PRC') { const tb = el.querySelector('#lines tbody'); bindStockBtns(tb, () => redrawLines(el)); tb.querySelectorAll('[data-prcin]').forEach(b => b.addEventListener('click', () => prcInDialog(el, +b.dataset.prcin))); }
  el.querySelectorAll('#lines tbody tr').forEach(tr => {
    const i = +tr.dataset.i, l = edit.lines[i];
    tr.querySelectorAll('[data-f]').forEach(inp => {
      const f = inp.dataset.f;
      if (f === 'gid') {
        combo(inp, {
          items: () => store.list('goods').map(g => ({ id: g.id, label: goodsLabel(g, edit.type), sub: g.unit || '', text: goodsLabel(g) + ' ' + (g.vcode || '') + ' ' + (g.alias || '') + ' ' + (g.custName || '') + ' ' + (g.spec2 || '') })), allowFree: TYPES[edit.type].doc, inline: true,
          onPick: it => { const g = C.g[it.id]; l.gid = it.id; delete l.n; l.u = ''; l.unit = ''; delete l.rate; if (WT_TYPES.includes(edit.type)) { const w = lastWt(it.id, edit.id); if (w) l.wt = w; else delete l.wt; } if (!applyLast(l, g)) { const p = unitPrice(g, edit.type); if (p !== '') l.price = p; } if (!l.qty) l.qty = ''; redrawLines(el); setTimeout(() => el.querySelector(`tr[data-i="${i}"] [data-f="qty"]`)?.focus(), 0); },
          onBlur: val => { if (!l.gid && TYPES[edit.type].doc) { l.n = val; } },
        });
      } else if (f === 'unit') inp.addEventListener('change', () => { const g = C.g[l.gid]; if (inp.value === 'a') { l.unit = 'a'; l.rate = +g.arate || 1; l.u = ''; } else { l.unit = ''; delete l.rate; l.u = inp.value === (g.unit || 'PCS') ? '' : inp.value; } redrawLines(el); });
      else inp.addEventListener('input', () => { edit._dirty = true; l[f === 'nu' ? 'unit' : f] = inp.value; if (f === 'qty' || f === 'price') { delete l._lp; showWarn(tr, l); } if (f === 'qty' && edit._cnt) el.querySelectorAll('[data-cnth]').forEach(d => { d.textContent = cntHint(d.dataset.cnth); }); updateTotals(el); });
    });
    tr.querySelector('[data-spec]')?.addEventListener('click', ev => { ev.preventDefault(); const g = calc().g[l.gid]; if (g) specView(g); });
    tr.querySelector('[data-gedit]')?.addEventListener('click', ev => { ev.preventDefault(); const g = store.get('goods', l.gid); if (g) openMaster('goods', g, null, (id, info) => { if (info?.created) { l.gid = id; edit._dirty = true; } redrawLines(el); }, null, { fromBill: true }); });
    tr.querySelector('[data-ghist]')?.addEventListener('click', ev => { ev.preventDefault(); if (l.gid && edit.cid) lineHistory(l.gid, edit.cid); });
    tr.querySelector('[data-lcost]')?.addEventListener('change', async ev => {   // 成本單價可以直接改：記在這一行（l.cost）；清空＝回到自動。原本查不到成本的，順手存到商品的手動成本
      const raw = String(ev.target.value).replace(/,/g, '').trim(); const v = +raw; edit._dirty = true;
      if (raw === '') { delete l.cost; toast('已改回系統自動算的成本'); return redrawLines(el); }
      if (!(v > 0)) { toast('成本要填大於 0 的數字；清空＝用系統自動算的'); return redrawLines(el); }
      const auto = costOf({ ...l, cost: 0 }, edit.date); const base = !l.u && l.unit !== 'a'; const g = store.get('goods', l.gid);
      if (auto && !auto.manual && Math.abs(auto.c - v) < 1e-9) { delete l.cost; return redrawLines(el); }
      l.cost = v;
      if (g && base && (!auto || auto.manual)) { const { id, ...rest } = g; try { await store.save('goods', id, { ...rest, cost: v }); toast(`這一行成本改成 ${v}，也存到商品「${g.name}」的手動成本`); } catch (e5) { toast('這一行成本已改（商品資料沒存成功）'); } }
      else toast(`這一行成本改成 ${v}（只算這張單；按儲存才會記下來）`);
      redrawLines(el);
    });
    tr.querySelector('[data-del]')?.addEventListener('click', () => { edit.lines.splice(i, 1); if (!edit.lines.length) edit.lines.push({ gid: '', qty: '', price: '' }); redrawLines(el); });
    tr.querySelectorAll('input').forEach(inp => inp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' && !ev.ctrlKey && !ev.isComposing && inp.dataset.f !== 'gid') { ev.preventDefault(); if (i === edit.lines.length - 1 && inp.dataset.f === 'price') { el.querySelector('#addLine').click(); } else { const next = tr.nextElementSibling?.querySelector('input'); next?.focus(); } }
    }));
  });
}
function updateTotals(el) {
  const e = edit, T = TYPES[e.type]; if (!T.lines) return;
  e.lines.forEach((l, i) => { const s = el.querySelector('#ls-' + i); if (s) s.textContent = fmt(lineAmt(l)); const cv = el.querySelector('#lcv-' + i); if (cv) cv.innerHTML = convHtml(l, calc().g[l.gid]); });
  if (!T.party) return;
  const t = totals(e); const st = (id, v) => { const x = el.querySelector(id); if (x) x.textContent = v; };
  st('#t-wt', kgText(billKg(e)));
  st('#t-sub', fmt(t.sub)); st('#t-tax', e.tax ? fmt(t.tax) : '—'); st('#t-total', fmt(t.total)); st('#t-due', fmt(t.total - (+e.paid || 0)));
}
// ---------- 開單防呆：儲存前檢查容易打錯的地方（只提醒，可以照樣儲存） ----------
const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
const times = (a, b) => { const r = a / b; return r >= 10 ? Math.round(r) + ' 倍' : (Math.round(r * 10) / 10) + ' 倍'; };
export function billChecks(e) {
  const T = TYPES[e.type]; if (!T || !T.lines || e.hist) return [];
  const C = calc(); const out = []; const sale = ['SALE', 'QUO', 'SO'].includes(e.type), pur = ['PUR', 'PO'].includes(e.type);
  const seq = lineSeq(e.lines); const name = (l, i) => `第 ${seq[i]} 行 ${C.g[l.gid]?.name || l.n || ''}`;
  // 日期：新單或改過日期，離今天太遠
  const orig = e.id ? store.get('bills', e.id) : null;
  if (e.date && (!orig || orig.date !== e.date)) { const dd = dayN(e.date) - dayN(today()); if (dd > 7) out.push(`單據日期 ${slash(e.date)} 是 ${dd} 天後`); else if (dd < -60) out.push(`單據日期 ${slash(e.date)} 是 ${-dd} 天前`); }
  const seen = new Map(); const need = new Map();
  e.lines.forEach((l, i) => {
    if (l.txt !== undefined || !l.gid) return; const g = C.g[l.gid]; if (!g) return;
    if (seen.has(l.gid)) out.push(`第 ${seq[seen.get(l.gid)]} 行和第 ${seq[i]} 行是同一個商品「${g.name}」`); else seen.set(l.gid, i);
    const q = +l.qty || 0, p = +l.price || 0;
    { const cv = convInfo(l, g); if (cv?.bad) out.push(`${name(l, i)}：單位 ${l.u} 換不成商品單位 ${g.unit || 'PCS'}（沒有單重），這樣存庫存和成本會算錯，請先填單重`); }
    if ((sale || pur || e.type === 'SALE_RET') && q > 0 && !(p > 0)) out.push(`${name(l, i)}：單價是 0`);
    // 單價和上次差太多（多打或少打一個 0）
    if (p > 0 && (sale || pur)) {
      const [cls, f] = lineUnit(l, g); let last = 0, when = '';
      if (sale) { const x = lastSale(e.cid, g.id, e.date, e.id); if (x) { let c2, per; if (x.u) { const [c, f2] = unitFactor(x.u); c2 = c; per = x.price / f2; } else if (x.unit === 'a' && g.aunit) { c2 = unitFactor(g.unit || '')[0]; per = x.price / (+x.rate || +g.arate || 1); } else { c2 = unitFactor(g.unit || '')[0]; per = x.price; } if (c2 === cls) { last = per * f; when = slash(x.date); } } }
      else { const d0 = dayN(e.date || today()); const li = (C.purIdx[g.id] || []).filter(x => x.cls === cls && x.d <= d0 && x.no !== e.no).sort((a, c) => c.d - a.d); const x = li.find(y => y.cid && y.cid === e.cid) || li[0]; if (x) { last = x.per * f; when = slash(x.date); } }
      if (last > 0 && p >= last * 2.5) out.push(`${name(l, i)}：單價 ${fp4(p)} 是上次（${when}，${fp4(last)}）的 ${times(p, last)}`);
      else if (last > 0 && p <= last * 0.4) out.push(`${name(l, i)}：單價 ${fp4(p)} 只有上次（${when}，${fp4(last)}）的 ${Math.round(p / last * 100)}%`);
      if (e.type === 'SALE') { const r = costOf(l, e.date) || costOf(l, e.date, null, null, null, true); if (r && p < r.c * 0.9999) out.push(`${name(l, i)}：單價 ${fp4(p)} 低於成本 ${fp4(r.c)}`); }
    }
    // 數量比以往多很多（多打一個 0）
    if (q > 0 && (sale || pur || e.type === 'SALE_RET')) {
      const bq = bqty(l, g); const h = qtyHist(pur ? 'P' : 'S', e.cid, g.id, e.id);
      const ref = h.mine.length >= 2 ? h.mine : h.all.length >= 3 ? h.all : null;
      if (ref) { const mx = Math.max(...ref), md = med(ref); if (bq >= mx * 5 && bq >= md * 10) out.push(`${name(l, i)}：數量 ${fmtQ(q)} 是以往${ref === h.mine ? '這個' + (T.party === 'S' ? '廠商' : '客戶') : ''}最多（${fmtQ(mx)} ${g.unit || ''}）的 ${times(bq, mx)}`); }
    }
    if ((T.stock === -1 || T.transfer) && e.wid) need.set(l.gid, (need.get(l.gid) || 0) + bqty(l, g));
  });
  // 庫存：原本有庫存、出了這張會變負數（原本就是負的不提醒）
  for (const [gid, q] of need) {
    let have = qtyAt(gid, e.wid); if (orig && orig.wid === e.wid) for (const l of orig.lines || []) if (l.gid === gid) have += bqty(l, C.g[gid]);
    if (have > 0 && q > have) out.push(`「${C.g[gid].name}」${wname(e.wid)}只剩 ${fmtQ(have)} ${C.g[gid].unit || ''}，這張要出 ${fmtQ(q)}`);
  }
  return out;
}
const WHO_ASK = { sup: '澤發', types: ['PO', 'PUR'], opts: ['大陳', '小陳'] };
async function saveBill(close, then, force, pre) {
  const e = edit, T = TYPES[e.type]; let err = '';
  const C = calc();
  if (e._cnt && e.lines.some(l => l.gid && String(l.cnt ?? '').trim() !== '' && isNaN(parseFloat(String(l.cnt).replace(/,/g, ''))))) err = '「盤點後庫存」要填數字（不改的那行留空白）';
  else if (!e.date) err = '請填單據日期';
  else if (!String(e.no).trim()) err = '請填單號';
  else if (!e.hist && store.list('bills').some(b => b.no === e.no.trim() && b.id !== e.id && b.type === e.type && !b.hist)) err = '單號重複';
  else if (T.party && !e.cid && !(e.hist && e.cn) && e.type !== 'PO') err = `請選擇${T.party === 'C' ? '客戶' : '供應商'}`;
  if (!err && T.lines && !T.doc && !e.wid && !e.hist) err = '請選擇倉庫';
  if (!err && T.transfer && (!e.toWid || e.toWid === e.wid)) err = '調入倉庫要和調出倉庫不同';
  if (!err && T.lines) {
    e.lines = e.lines.filter(l => l.gid || l.n || +l.qty || (l.txt !== undefined && String(l.txt).trim()));
    if (!e.lines.some(l => l.txt === undefined)) err = '請至少輸入一項商品';
    else if (e.lines.some(l => l.txt === undefined && !l.gid && !l.n)) err = '有商品沒有對到商品資料，請從清單選取';
    else if (!e.hist && e.lines.some(l => l.txt === undefined && !(+l.qty > 0))) err = '數量要大於 0';
  }
  if (!err && !T.lines && !(+e.amount > 0)) err = '請輸入金額';
  if (!err && T.money && !T.lines && !e.aid) err = '請選擇結算帳戶';
  if (err) { e._err = err; if (T.lines && !e.lines.length) e.lines.push({ gid: '', qty: '', price: '' }); drawBill(); toast('無法儲存：' + err); return; }
  // 澤發的新採購單／進貨單：儲存時要選「大陳」或「小陳」，選的寫進備註最前面（2026-12-02 使用者要的）；備註已經有寫就不問
  if ((!e.id || !store.get('bills', e.id)?.cid) && !e.hist && WHO_ASK.types.includes(e.type) && (C.ct[e.cid]?.name || '').includes(WHO_ASK.sup) && !WHO_ASK.opts.some(o => String(e.note || '').includes(o))) {
    const who = await new Promise(res => modal({ title: `${WHO_ASK.sup}：這張${T.name}是哪一位的？`, width: 420, body: '<div>選了會寫在備註最前面。</div>',
      footer: `<button class="btn" data-close>回去修改</button><span class="sp"></span>${WHO_ASK.opts.map(o => `<button class="btn pri" data-who="${o}" style="min-width:6em">${o}</button>`).join('')}`,
      onOpen: (m, cl) => m.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { res(b.dataset.who); cl(); }), onClose: () => res('') }));
    if (!who) return;
    e.note = who + (String(e.note || '').trim() ? '　' + String(e.note).trim() : ''); e._dirty = true; const nt = document.querySelector('#b-note'); if (nt) nt.value = e.note;
  }
  if (!force && !e.hist) { const w = billChecks(e); if (w.length && !(await confirm(`這張${T.name}有 ${w.length} 個地方請確認：\n\n` + w.map(x => '・' + x).join('\n') + '\n\n確定沒問題就按「照樣儲存」。', { title: '儲存前請確認', ok: '照樣儲存', cancel: '回去修改' }))) return; }
  const id = e.id || uid('b');
  const doc = { type: e.type, no: e.no.trim(), date: e.date, note: e.note || '', createdAt: e.createdAt || Date.now(), updatedAt: Date.now() };
  if (T.party) doc.cid = e.cid;
  if (T.lines) { doc.wid = e.wid; doc.lines = e.lines.map(l => { if (l.txt !== undefined) return { txt: String(l.txt).trim() }; const o = { gid: l.gid || '', qty: +l.qty || 0, price: +l.price || 0 }; if (!l.gid && l.n) { o.n = l.n; if (l.unit) o.unit = l.unit; } if (l.u) o.u = l.u; if (l.sq) o.sq = l.sq; if (+l.cost > 0) o.cost = +l.cost; if (String(l.memo || '').trim()) o.memo = String(l.memo).trim(); if (l.unit === 'a' && +l.rate > 1) { o.unit = 'a'; o.rate = +l.rate; } else if (l.u && l.gid) { let r = lineRate(l, C.g[l.gid]); if (r && unitFactor(l.u)[0] === 'kg' && unitFactor(C.g[l.gid].unit || 'PCS')[0] === 'p' && o.qty > 0 && o.qty * r >= 1) r = Math.round(o.qty * r) / o.qty;   // 公斤換支數：湊成整數支
      if (r && r !== 1) o.rate = r; } if (l.batch) o.batch = l.batch; if (+l.wt > 0) o.wt = +l.wt; if (l.so) o.so = l.so; return o; }); }
  if (T.transfer) doc.toWid = e.toWid;
  if (T.doc) { doc.disc = +e.disc || 0; doc.tax = !!e.tax; for (const k of ['attn', 'valid', 'deliv', 'payterm', 'toBill', 'received', 'fromQuote', 'orderId', 'proc', 'cpo', 'src', 'closed']) if (e[k]) doc[k] = e[k]; delete doc.wid; }
  else if (T.lines && T.party) { doc.disc = +e.disc || 0; doc.tax = !!e.tax; doc.paid = +e.paid || 0; doc.aid = e.aid || (doc.paid ? store.list('accounts')[0]?.id || '' : ''); for (const k of ['invNo', 'noInv', 'fromQuote', 'fromPO', 'fromSO', 'fromSOs', 'sq', 'kerry', 'noKerry', 'kerryQ']) if (e[k]) doc[k] = e[k]; }
  if (T.money && !T.lines) { doc.aid = e.aid || ''; doc.amount = +e.amount || 0; if (e.cat) doc.cat = e.cat; for (const k of ['ref', 'checkId']) if (e[k]) doc[k] = e[k]; }
  if ((e.type === 'SALE' || e.type === 'SALE_RET') && (e.arYm || e.hist)) doc.arYm = e.arYm || '';
  if (e.hist) { doc.hist = true; if (e.cn) doc.cn = e.cn; if (e.oamt != null) doc.oamt = e.oamt; }
  doc.createdBy = e.createdBy || store.user.id; if (e.id) doc.updatedBy = store.user.id;
  { const prev = e.id ? store.get('bills', e.id) : null; if (prev) for (const k of ['faxLog', 'faxTo', 'src', 'mdbSub']) if (prev[k] != null && doc[k] == null) doc[k] = prev[k]; }   // 傳真紀錄、匯入來源：用存檔當下最新的（編輯中傳真過也不會被蓋掉）
  if (e.hist) return saveHist(e, T, { ...e._orig, ...doc, id }, close);
  if (pre) pre();
  try { await store.save('bills', id, doc); } catch (err2) { toast('儲存失敗：' + err2.message); return; }
  // 匯入豐餘 Excel 帶進來的單重：商品資料的單重改成這個數字（使用者在 Excel 填了才會有 setWt）
  { const done = new Set(); for (const l of e.lines) { if (!l.setWt || !l.gid || !(+l.wt > 0) || done.has(l.gid)) continue; const g0 = store.get('goods', l.gid); if (!g0) continue; done.add(l.gid); if (+g0.wt === +l.wt) continue; try { const { id: gi, ...rest } = g0; await store.save('goods', gi, { ...rest, wt: +l.wt }); } catch (e4) { toast(`「${g0.name}」的單重沒存成功`); } } }
  // 進貨單上填了單重、商品資料還沒有單重的：順手記到商品資料，之後公斤換支數就有依據
  if (e.type === 'PUR') { const done = new Set(); for (const l of doc.lines) { const g0 = l.gid && !done.has(l.gid) ? store.get('goods', l.gid) : null; if (!g0 || !(+l.wt > 0) || +g0.wt > 0) continue; done.add(l.gid); try { await store.save('goods', g0.id, { ...g0, wt: +l.wt }); } catch (e3) { /* 記不進去不影響進貨單 */ } } if (done.size) toast(`已把單重記到 ${done.size} 個商品的商品資料`); }
  store.log(e.id ? '修改' : '新增', `${T.name} ${doc.no}${T.party ? '｜' + cname(doc.cid) : ''}｜${fmt(T.lines ? totals(doc).total : doc.amount)} 元`);
  let cntMsg = ''; if (e._cnt && T.lines) { try { cntMsg = await applyCounts(e, doc, id); } catch (e4) { cntMsg = '但是庫存沒有改成功：' + (e4.message || e4) + '（請到「庫存數量」調整）'; } }
  close(); toast(`${T.name} ${doc.no} 已儲存${cntMsg ? '。' + cntMsg : ''}`);
  onSavedCb && onSavedCb({ ...doc, id });
  if (then) { openBill(null, id, onSavedCb); setTimeout(() => edit && edit.id === id && then(edit), 50); }   // 儲存後重新打開這張單，再做標籤／調整庫存
}
// 歷史單據存檔：總額依明細重算（舊系統總額含稅或另有差額時，照原本的差距換算）
async function saveHist(e, T, doc, close) {
  if (!doc.wid) delete doc.wid;
  const sub = totals({ ...doc, hist: false }).total, o0 = e._o0, s0 = e._s0;
  doc.oamt = o0 == null || Math.abs(o0 - s0) < 1.5 ? sub : Math.abs(o0 - Math.round(s0 * 1.05)) < 2 ? Math.round(sub * 1.05) : Math.round(o0 + sub - s0);
  doc.hist = true;
  let r; try { r = await api.post('/api/hist/save', doc); } catch (err2) { toast('儲存失敗：' + err2.message); return; }
  histPatch(doc, r.stamp);
  store.log('修改', `舊系統${T.name} ${doc.no}${T.party ? '｜' + (doc.cid ? cname(doc.cid) : doc.cn || '') : ''}｜${fmt(doc.oamt)} 元`);
  close(); toast(`舊系統${T.name} ${doc.no} 已更正`);
  onSavedCb && onSavedCb(doc);
}
// 報價單 → 銷貨單、採購單 → 進貨單
// ---------- 客戶訂單：出貨進度（銷貨單 fromSO 指回訂單，依商品累計已出數量） ----------
export const srcUrl = s => s?.fax ? `/api/faxin/file?name=${encodeURIComponent(s.fax)}` : s?.mail ? (s.n != null && s.n !== '' ? `/api/email/att?id=${s.mail}&n=${s.n}` : `#email`) : '#';
export function soShipped(so) {
  // 合併出貨的銷貨單（fromSOs：好幾張訂單轉成一張）：每一行的 so 記它是哪張訂單的，只算自己的那幾行
  const got = {}; for (const b of store.list('bills')) { if (b.type !== 'SALE') continue; const multi = Array.isArray(b.fromSOs) && b.fromSOs.length; if (multi ? !b.fromSOs.includes(so.id) : b.fromSO !== so.id) continue; for (const l of b.lines || []) if (l.gid && (!multi || l.so === so.id)) got[l.gid] = (got[l.gid] || 0) + (+l.qty || 0); }
  return got;
}
/** 還沒出完的行：[{ l, left }] */
export function soLeft(so) {
  const got = soShipped(so); const out = [];
  for (const l of so.lines || []) { if (l.txt !== undefined) continue; const q = +l.qty || 0; const take = l.gid ? Math.min(q, got[l.gid] || 0) : 0; if (l.gid) got[l.gid] = (got[l.gid] || 0) - take; if (q - take > 0) out.push({ l, left: q - take }); }
  return out;
}
export function soStatus(so) {
  if (so.closed) return 'closed'; const left = soLeft(so); const all = (so.lines || []).filter(l => l.txt === undefined).length;
  return !left.length ? 'done' : left.length === all && !Object.keys(soShipped(so)).length ? 'open' : 'part';
}
async function soToSale(so, close) {
  const left = soLeft(so); const miss = left.filter(x => !x.l.gid);
  if (miss.length) { toast(`有 ${miss.length} 項還沒對到商品（${miss.map(x => x.l.n).slice(0, 2).join('、')}），請先在訂單上選好商品`); return; }
  const lines = left.map(x => ({ ...x.l, qty: x.left }));
  close();
  openBill('SALE', null, onSavedCb, { cid: so.cid, lines, disc: 0, tax: !!so.tax, note: `由客戶訂單 ${so.no}${so.cpo ? '（客戶單號 ' + so.cpo + '）' : ''} 出貨`, fromSO: so.id });
}
/** 合併出貨：同一個客戶的好幾張客戶訂單，還沒出的行一起轉成一張銷貨單（每一行記 so＝它是哪張訂單的） */
export function soToSaleMulti(sos, onSaved) {
  sos = (sos || []).filter(Boolean); if (!sos.length) return;
  if (new Set(sos.map(s => s.cid)).size > 1) { toast('要同一個客戶的訂單才能合併出貨'); return; }
  const lines = []; const miss = [];
  for (const so of sos) for (const x of soLeft(so)) { if (!x.l.gid) miss.push(`${so.no} ${x.l.n || ''}`); else lines.push({ ...x.l, qty: x.left, so: so.id }); }
  if (miss.length) { toast(`有 ${miss.length} 項還沒對到商品（${miss.slice(0, 2).join('、')}），請先在訂單上選好商品`); return; }
  if (!lines.length) { toast('這幾張訂單都已經出完了'); return; }
  const note = `由客戶訂單 ${sos.map(s => s.no + (s.cpo ? '（客戶單號 ' + s.cpo + '）' : '')).join('、')} 出貨`;
  openBill('SALE', null, onSaved, { cid: sos[0].cid, lines, disc: 0, tax: sos.some(s => s.tax), note, fromSO: sos[0].id, ...(sos.length > 1 ? { fromSOs: sos.map(s => s.id) } : {}) });
}
// 單重（g／支）：同一個商品最近一次單據上填的單重；沒填過就空白（用商品資料的單重估算）
const WT_TYPES = ['SALE', 'SALE_RET', 'PUR', 'PUR_RET'];
// 公斤 ↔ 支數：這一行的單位跟商品單位一個是重量、一個是支數時，顯示換算結果；沒有單重換不了就標紅
function convInfo(l, g) {
  if (!g || !l.u || l.unit === 'a') return null;
  const [c1] = unitFactor(l.u), [c2] = unitFactor(g.unit || 'PCS');
  if (c1 === c2 || !['kg', 'p'].includes(c1) || !['kg', 'p'].includes(c2)) return null;
  const gu = g.unit || 'PCS'; const r = lineRate(l, g);
  if (!r) return { bad: true, t: `沒有單重，${l.u} 換不成 ${gu}：${c2 === 'p' ? '請在右邊「單重 g」填每支幾公克' : '請到商品資料填單重'}` };
  const own = c1 === 'kg' && +l.wt > 0; const w = own ? +l.wt : goodsWt(g);
  return { t: `≈ ${fmtQ(c2 === 'p' ? Math.round((+l.qty || 0) * r) : Math.round((+l.qty || 0) * r * 100) / 100)} ${gu}（單重 ${fp4(w)} g・${own ? '這張單填的' : wtSrc(g)}）` };
}
const convHtml = (l, g) => { const h = convInfo(l, g); return h ? `<span${h.bad ? ' style="color:var(--red, #c00)"' : ''}>${esc(h.t)}</span>` : ''; };
let LW = null, LWgen = -1;
function lastWt(gid, exclude) {
  if (!LW || LWgen !== store.gen) {
    LW = new Map(); LWgen = store.gen;
    for (const b of store.list('bills')) for (const l of b.lines || []) { if (!l.gid || !(+l.wt > 0)) continue; const o = LW.get(l.gid); const k = (b.date || '') + (b.updatedAt || 0); if (!o || k > o.k) LW.set(l.gid, { w: +l.wt, k, id: b.id }); }
  }
  const o = LW.get(gid); return o && o.id !== exclude ? o.w : (o ? o.w : 0);
}
/** 銷貨單導入採購單：商品、數量帶過去，廠商、單價空白（之後再選、再填）；銷貨單存好才轉 */
function saleToPO(src) {
  const lines = (src.lines || []).filter(l => l.txt === undefined && (l.gid || l.n) && +l.qty > 0).map(l => ({ ...(l.gid ? { gid: l.gid } : { n: l.n }), qty: l.qty, price: '', ...(l.unit ? { unit: l.unit } : {}), ...(l.rate ? { rate: l.rate } : {}), ...(l.u ? { u: l.u } : {}) }));
  if (!lines.length) return toast('這張銷貨單沒有商品');
  setTimeout(() => openBill('PO', null, null, { cid: '', lines, note: `由銷貨單 ${src.no}（${cname(src.cid)}）導入`, fromSale: src.id }), 0);
}
async function convertBill(src, type, close) {
  const d = today();
  const lines = (src.lines || []).map(l => ({ ...l }));
  const missing = lines.filter(l => l.txt === undefined && !l.gid);
  if (missing.length) {
    if (!await confirm(`有 ${missing.length} 項不在商品資料裡（${missing.map(l => l.n).slice(0, 3).join('、')}…）。\n要自動建立成商品嗎？`, { ok: '建立並轉單' })) return;
    const ops = [];
    for (const l of missing) { const gid = uid('g'); ops.push({ col: 'goods', id: gid, data: { code: '', name: l.n, spec: '', unit: l.unit || 'PCS', cat: '', purPrice: 0, salePrice: +l.price || 0, safety: 0, note: '由報價單建立' } }); l.gid = gid; delete l.n; }
    await store.batch(ops);
  }
  const preset = { cid: src.cid, lines, disc: src.disc || 0, tax: !!src.tax, note: `由${TYPES[src.type].name} ${src.no} 轉入`, [type === 'SALE' ? 'fromQuote' : 'fromPO']: src.id };
  close();
  openBill(type, null, async saved => {
    if (saved) { await store.save('bills', src.id, { ...src, [type === 'SALE' ? 'toBill' : 'received']: saved.id }); }
    onSavedCb && onSavedCb(saved);
  }, preset);
}

// ---------- 列印 ----------
export function printBill(b) { if (b.type === 'PRC') return printPrc(b); const d = billDoc(b); printHTML(`${d.title} ${b.no}`, d.css, d.html, { tip: '按 Ctrl+P 列印，紙張 A4。' }); }
export function billDoc(b) {
  const C = calc(); const T = TYPES[b.type]; const co = store.setting('company'); const c = C.ct[b.cid] || {};
  const t = totals(b);
  const title = { SALE: '出貨單', QUO: '報價單', PO: '採購單', PUR: '進貨單', SALE_RET: '銷貨退回單', PUR_RET: '進貨退出單', PRC: '委託加工單' }[b.type] || T.name;
  const lines = (b.lines || []);
  const seq = lineSeq(lines);
  const rfq = b.type === 'RFQ';   // 詢價單：沒填單價的留白給廠商填，沒有金額就不印小計總計
  const rows = lines.map((l, i) => l.txt !== undefined ? `<tr><td></td><td colspan="5">${esc(l.txt)}</td></tr>` : `<tr><td class="c">${seq[i]}</td><td>${esc(l.gid ? gname(l.gid, b.type) : l.n || '')}${l.memo ? `<small> ${esc(l.memo)}</small>` : ''}</td><td class="n">${fmtQ(l.qty)}${b.type === 'PRC' && l.gid && !prcIsKg(l) && prcKg(l, C.g[l.gid]) ? `<br><small>約 ${esc(kgText({ kg: prcKg(l, C.g[l.gid]), miss: 0 }))}</small>` : ''}</td><td>${esc(l.unit === 'a' ? (C.g[l.gid]?.aunit || '') : l.u || C.g[l.gid]?.unit || l.unit || '')}</td><td class="n">${rfq && !+l.price ? '' : fp4(l.price)}</td><td class="n">${rfq && !+l.price ? '' : fmt(lineAmt(l))}</td></tr>`).join('');
  const css = `@page{size:A4;margin:12mm}body{font-family:"Microsoft JhengHei","微軟正黑體","PingFang TC","Noto Sans TC",sans-serif;font-size:11pt;color:#000;margin:0}h1{text-align:center;font-size:18pt;margin:0 0 2mm}.co{text-align:center;font-size:10pt;margin-bottom:4mm}.meta{display:grid;grid-template-columns:1fr 1fr;gap:1mm 10mm;margin-bottom:4mm;font-size:10.5pt}table{width:100%;border-collapse:collapse}th,td{border:.5pt solid #000;padding:1.5mm 2mm;text-align:left}th{background:#eee;font-weight:600}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}td.c{text-align:center}small{color:#555}tfoot td{font-weight:600}.sig{display:flex;justify-content:space-between;margin-top:12mm;font-size:10.5pt}.sig span{flex:1}`;
  const html = `<div class="co">${esc(co.name || '志瑞螺絲企業有限公司')}　統編 ${esc(co.taxId || '')}　電話 ${esc(co.phone || '')}　傳真 ${esc(co.fax || '')}<br>${esc(co.addr || '')}</div><h1>${esc(title)}</h1>
    <div class="meta"><div>${T.party === 'C' ? '客戶' : '廠商'}：${esc(c.name ? printName(c.name) : (b.cn || ''))}</div><div>單號：${esc(b.no)}</div><div>電話：${esc(c.phone || '')}</div><div>日期：${esc(slash(b.date))}</div><div>地址：${esc(c.addr || '')}</div><div>${b.type === 'PRC' && b.deliv ? '預計回廠日：' + esc(slash(b.deliv)) : b.type === 'PO' && b.deliv ? '交期：' + esc(slash(b.deliv)) : rfq && b.deliv ? '希望交期：' + esc(slash(b.deliv)) : b.type === 'QUO' && b.valid ? '有效期限：' + esc(slash(b.valid)) : ''}</div></div>
    ${b.type === 'PRC' && b.proc ? `<p style="font-size:13pt;margin:0 0 3mm"><b>加工內容：${esc(b.proc)}</b></p>` : ''}
    <table><thead><tr><th style="width:8mm">#</th><th>品名規格</th><th class="n" style="width:22mm">數量</th><th style="width:14mm">單位</th><th class="n" style="width:22mm">單價</th><th class="n" style="width:26mm">金額</th></tr></thead><tbody>${rows}</tbody>
    ${rfq && !t.total ? '</table><p>敬請回覆單價及交期，謝謝。</p>' : `<tfoot><tr><td colspan="5" class="n">小計</td><td class="n">${fmt(t.sub)}</td></tr>${b.disc ? `<tr><td colspan="5" class="n">折讓</td><td class="n">-${fmt(b.disc)}</td></tr>` : ''}${b.tax ? `<tr><td colspan="5" class="n">營業稅 5%</td><td class="n">${fmt(t.tax)}</td></tr>` : ''}<tr><td colspan="5" class="n">總計</td><td class="n">${fmt(t.total)}</td></tr></tfoot></table>`}
    ${b.type === 'PRC' ? `<p>總重（約）：${esc(kgText(billKg(b)))}${b.attn ? `　聯絡人：${esc(b.attn)}` : ''}</p><p>加工後請連同本單送回，並註明實際重量，謝謝。</p>` : ''}
    ${b.note ? `<p>備註：${esc(b.note)}</p>` : ''}
    <div class="sig"><span>經辦：</span><span>${T.party === 'C' ? '客戶簽收' : '廠商確認'}：</span></div>`;
  return { title, css, html, lines: lines.length };
}
