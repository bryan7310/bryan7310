// 發票作業：銷項發票（由銷貨單開立）、待開清單、進項發票、套印
import { $, esc, fmt, money, today, thisMonth, ym25, range25, month25, roc, slash, parseNum, uid, cnMoney, ubnOk, shiftMonth, ymLabel, qTerms, matchQ } from '../core/util.js';
import { store } from '../core/store.js';
import { toast, modal, confirm, tabs, combo, printHTML, pager, onSearch } from '../core/ui.js';
import { calc, customers, suppliers, cshort, totals, gname, saleYm, monthEndNote } from '../core/calc.js';
import { openBill, histView } from './_bills.js';
import { histAR, histTot } from './receivables.js';
import { api } from '../core/api.js';
import { printName } from '../core/names.js';
import { hostPrintDialog } from '../core/hostprint.js';
const INV_PRINTER = '\\\\DESKTOP-56UH52M\\WP-103s 發票機';   // 發票機（三聯式套印 WP-103s，接在 DESKTOP-56UH52M，主機用網路連線）

const ui = { tab: 'list', ym: thisMonth(), q: '', page: 0, pq: '', pPeriod: '' };
export default {
  id: 'invoices', name: '發票作業', group: '財務', icon: 'invoice',
  render(el, { sub }) { this.el = el; if (sub === 'pending') ui.tab = 'pending'; if (sub === 'purch') ui.tab = 'purch'; draw(el); },
  onChange(ch) { if (this.el?.isConnected && ['invoices', 'bills', 'purch_invoices', 'contacts', 'settings', 'receivables'].some(c => ch.has(c))) draw(this.el); },
  badge() { return { cnt: pendingBills().length }; },
};
// 舊系統的銷貨單也要開發票：2026 年 11 月結帳月（10/26）起、還沒標發票號碼或「不開」的，跟新平台的一起列
const HIST_FROM = '2026-11';
const histPend = type => histAR().filter(b => b.type === type && !b.invNo && !b.noInv && saleYm(b) >= HIST_FROM);
// 舊系統銷貨單的發票號碼／不開，記在那張歷史單據上
async function markHist(ids, patch) {
  const hs = histAR(); let n = 0;
  for (const id of ids) { const b = hs.find(x => x.id === id); if (!b) continue; await api.post('/api/hist/save', { ...b, ...patch }); Object.assign(b, patch); n++; }
  return n;
}
export const pendingBills = () => [...calc().bills.filter(b => b.type === 'SALE' && !b.hist && !b.invNo && !b.noInv && (b.date || '') >= '2026-11-01'), ...histPend('SALE')];
const total = i => (+i.untaxed || 0) + (+i.tax || 0);
export function nextInvNo(hand = false) {
  let best = null;
  for (const i of store.list('invoices')) { if (!!i.hand !== hand) continue; const m = /^([A-Z]{2})(\d{8})$/.exec(i.no); if (!m) continue; if (!best || i.date > best.date || (i.date === best.date && +m[2] > best.n)) best = { p: m[1], n: +m[2], date: i.date }; }
  if (!best) return '';
  // 同一本（同字軌）裡最大的號碼＋1：日期較早的發票可能是後來才補開的，號碼反而比較大
  for (const i of store.list('invoices')) { if (!!i.hand !== hand) continue; const m = /^([A-Z]{2})(\d{8})$/.exec(i.no); if (m && m[1] === best.p && +m[2] > best.n) best.n = +m[2]; }
  return best.p + String(best.n + 1).padStart(8, '0');
}
function draw(el) {
  const TABS = [['list', '銷項發票'], ['pending', `待開 ${pendingBills().length || ''}`], ['purch', '進項發票']];
  el.innerHTML = `<div class="head"><h1>發票作業</h1><span class="sp"></span>${tabs('iv', TABS, ui.tab)}<button class="btn pri" id="ivNew">＋ 立即開發票</button></div><div id="ivBody"></div>`;
  el.addEventListener('tab', ev => { ui.tab = ev.detail.val; draw(el); }, { once: true });
  $('#ivNew', el).addEventListener('click', () => editInvoice(null));
  const body = $('#ivBody', el);
  if (ui.tab === 'pending') drawPending(body); else if (ui.tab === 'purch') drawPurch(body); else drawList(body);
}
/** 發票清單的一列（立即開、手寫本共用） */
const ivSrc = i => (i.hand ? (i.billId ? '手寫本・銷貨單' : '手寫本') : i.billId ? '銷貨單' : i.legacy ? '匯入' : '立即開') + (i.billIds?.length > 1 ? ` ${i.billIds.length} 張` : '');
const ivRow = i => `<tr class="row" data-no="${esc(i.no)}"><td class="nowrap">${esc(slash(i.date))}</td><td class="mono">${esc(i.no)}${i.void ? ' <span class="pill bad">作廢</span>' : ''}</td><td style="min-width:9em"><a href="#" data-who="${esc(i.no)}" title="看這個客戶今年的發票">${esc(i.cid ? cshort(i.cid) : i.name)}</a></td><td class="mono">${esc(i.buyer || '')}</td><td class="n">${money(i.untaxed)}</td><td class="n">${money(i.tax)}</td><td class="n">${money(total(i))}</td><td class="muted small">${ivSrc(i)}${i.note ? `<div title="${esc(i.note)}">${esc(i.note)}</div>` : ''}${i.photo || i.files?.length ? ` <button type="button" class="link" data-edit="${esc(i.no)}" title="點開這張發票看附件">📎 附件 ${(i.photo ? 1 : 0) + (i.files?.length || 0)}</button>` : ''}</td><td class="nowrap"><button class="btn xs" data-edit="${esc(i.no)}">修改</button>${i.hand ? '' : ` <button class="btn xs" data-print="${esc(i.no)}">套印</button>`} <button class="btn xs ghost" data-rm="${esc(i.no)}" style="color:var(--bad)">刪除</button></td></tr>`;
/** 月份選擇：銷項、進項共用（‹ 月份 › 全部，跟傳真紀錄一樣）；ym 空白＝全部 */
const ymBar = ym => `<button type="button" class="btn sm" data-ym="-1" title="上個月">‹</button><input type="month" data-ym="in" value="${esc(ym)}"><button type="button" class="btn sm" data-ym="1" title="下個月">›</button><button type="button" class="btn sm ${ym ? '' : 'pri'}" data-ym="all">全部</button>`;
function bindYm(el, ym, set) {   // 在「全部」按 ‹ › 先回到本月
  el.querySelectorAll('button[data-ym]').forEach(b => b.addEventListener('click', () => set(b.dataset.ym === 'all' ? '' : ym ? shiftMonth(ym, +b.dataset.ym) : thisMonth())));
  $('input[data-ym]', el).addEventListener('change', ev => set(ev.target.value));
}
// 標「不開」的銷貨單（含當月銷貨退回、舊系統的）：照結帳月、同一個客戶加總成一列（2026-12-01 使用者要的，列在手寫本發票下面）
function noInvGroups(ym) {
  const C = calc(); const m = new Map();
  const bs = [...C.bills.filter(b => (b.type === 'SALE' || isRet(b)) && !b.hist && b.noInv && !b.invNo && (b.date || '') >= '2026-11-01'), ...histAR().filter(b => (b.type === 'SALE' || isRet(b)) && b.noInv && !b.invNo && saleYm(b) >= HIST_FROM)];
  for (const b of bs) { const y = saleYm(b); if (ym && y !== ym) continue; const k = y + '|' + (b.cid || (b.retail ? 'retail' : 'b:' + b.id)); if (!m.has(k)) m.set(k, { key: k, ym: y, cid: b.cid || '', bills: [] }); m.get(k).bills.push(b); }
  return [...m.values()].map(g => { g.bills.sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.no).localeCompare(String(b.no))); g.net = sumNet(g.bills); g.name = C.ct[g.cid]?.name || (g.bills[0].retail ? '門市銷售' : '（沒有客戶）'); return g; }).sort((a, b) => b.ym.localeCompare(a.ym) || b.net - a.net);
}
function drawList(el) {
  const q = qTerms(ui.q);
  const list = store.list('invoices').filter(i => (!ui.ym || (i.date || '').startsWith(ui.ym)) && (!q.length || matchQ([i.no, i.name, i.buyer].join(' '), q))).sort((a, b) => String(b.no).localeCompare(String(a.no)) || (b.date || '').localeCompare(a.date || ''));   // 發票號碼大到小
  const main = list.filter(i => !i.hand), hands = list.filter(i => i.hand);   // 手寫本開的發票另外列在最下面
  const [s, e, pg] = pager('iv', main.length, ui.page);
  const hLive = hands.filter(i => !i.void); const hU = hLive.reduce((a, i) => a + (+i.untaxed || 0), 0), hT = hLive.reduce((a, i) => a + (+i.tax || 0), 0);
  const C = calc(); const skips = noInvGroups(ui.ym).filter(g => !q.length || matchQ([g.name, C.ct[g.cid]?.taxId, ...g.bills.map(b => b.no)].join(' '), q));
  const skN = skips.reduce((a, g) => a + g.bills.length, 0), skU = skips.reduce((a, g) => a + g.net, 0);
  const skHtml = skips.length ? `<h3 style="margin:18px 0 0;font-size:15px">不開發票 <span class="muted small" style="font-weight:400">${skips.length} 個客戶・銷貨單 ${skN} 張・未稅 ${money(skU)}・在「待開發票」按「不開」的；照結帳月（上月 26 日～本月 25 日）列，不算在上面的發票合計裡</span></h3><div class="tw" style="margin-top:6px"><table><thead><tr>${ui.ym ? '' : '<th>結帳月</th>'}<th>客戶</th><th>統編</th><th>銷貨單</th><th class="n">張數</th><th class="n">未稅</th><th></th></tr></thead><tbody>${skips.map(g => { const c = C.ct[g.cid]; return `<tr>${ui.ym ? '' : `<td class="nowrap">${esc(ymLabel(g.ym))}</td>`}<td style="min-width:9em">${esc(g.cid ? cshort(g.cid) : g.name)}${c?.monthEnd ? ' <span class="pill warn">整月結</span>' : ''}</td><td class="mono ${c?.taxId ? '' : 'muted'}">${esc(c?.taxId || '（無）')}</td><td class="small" style="white-space:normal;max-width:34em">${g.bills.map(b => `<a href="#" class="mono" data-open="${b.id}" title="${esc(slash(b.date))}　${isRet(b) ? '銷貨退回 ' : '未稅 '}${money(sNet(b))}"${isRet(b) ? ' style="color:var(--bad)"' : ''}>${esc(b.no)}${isRet(b) ? '（退）' : ''}${b.hist ? '<span class="muted">舊</span>' : ''}</a>`).join('、')}<div class="muted">${esc(slash(g.bills[0].date).slice(5))}${g.bills.length > 1 ? '～' + esc(slash(g.bills[g.bills.length - 1].date).slice(5)) : ''}</div></td><td class="n">${g.bills.length}</td><td class="n">${money(g.net)}</td><td class="nowrap"><button class="btn xs ghost" data-unskip="${esc(g.key)}" title="取消「不開」，放回待開發票">改回待開</button></td></tr>`; }).join('')}</tbody></table></div>` : '';
  const live = list.filter(i => !i.void); const sumU = live.reduce((a, i) => a + (+i.untaxed || 0), 0), sumT = live.reduce((a, i) => a + (+i.tax || 0), 0);   // 作廢的不算金額
  el.innerHTML = `<div class="panel"><div class="tools">${ymBar(ui.ym)}<input type="search" id="ivQ" placeholder="搜尋發票號碼、買受人、統編" value="${esc(ui.q)}"><span class="muted small">${list.length} 張・銷售額 ${money(sumU)}・稅 ${money(sumT)}・合計 ${money(sumU + sumT)}</span><span class="sp"></span><button class="btn sm" id="ivPrintAll" ${list.length ? '' : 'disabled'}>列印本月明細</button></div>
    <div class="tw" style="margin-top:10px"><table><thead><tr><th>日期</th><th>發票號碼</th><th>買受人</th><th>統編</th><th class="n">銷售額</th><th class="n">稅額</th><th class="n">總計</th><th>來源</th><th></th></tr></thead><tbody>${main.slice(s, e).map(ivRow).join('') || `<tr><td colspan="9"><div class="empty"><b>${hands.length ? '這個月沒有立即開的發票' : '這個月沒有發票'}</b></div></td></tr>`}</tbody></table></div>${pg}${hands.length ? `<h3 style="margin:18px 0 0;font-size:15px">手寫本發票 <span class="muted small" style="font-weight:400">${hands.length} 張・銷售額 ${money(hU)}・稅 ${money(hT)}・合計 ${money(hU + hT)}・手機「拍照上傳 › 銷項發票」或「立即開發票」勾手寫本登記的</span></h3><div class="tw" style="margin-top:6px"><table><thead><tr><th>日期</th><th>發票號碼</th><th>買受人</th><th>統編</th><th class="n">銷售額</th><th class="n">稅額</th><th class="n">總計</th><th>來源</th><th></th></tr></thead><tbody>${hands.map(ivRow).join('')}</tbody></table></div>` : ''}${skHtml}</div>`;
  bindYm(el, ui.ym, v => { ui.ym = v; ui.page = 0; drawList(el); });
  onSearch($('#ivQ', el), v => { ui.q = v; ui.page = 0; drawList(el); const i = $('#ivQ', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
  el.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => { ui.page = +b.dataset.to; drawList(el); }));
  el.querySelectorAll('[data-who]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); custYear(store.get('invoices', a.dataset.who)); }));
  el.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => editInvoice(store.get('invoices', b.dataset.edit))));
  el.querySelectorAll('tr.row').forEach(tr => tr.addEventListener('click', ev => { if (ev.target.closest('button,a')) return; editInvoice(store.get('invoices', tr.dataset.no)); }));
  el.querySelectorAll('[data-print]').forEach(b => b.addEventListener('click', () => printInvoices([store.get('invoices', b.dataset.print)], 'form')));
  el.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => removeInvoice(b.dataset.rm)));
  $('#ivPrintAll', el).addEventListener('click', () => printInvoices(list, 'list'));
  el.querySelectorAll('[data-open]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); const hb = histAR().find(x => x.id === a.dataset.open); if (hb) histView(hb, () => histAR()); else openBill(null, a.dataset.open); }));
  el.querySelectorAll('[data-unskip]').forEach(b => b.addEventListener('click', async () => {
    const g = skips.find(x => x.key === b.dataset.unskip); if (!g) return;
    if (!(await confirm(`${g.name} 這 ${g.bills.length} 張（未稅 ${money(g.net)}）改回待開發票？`))) return;
    const ops = g.bills.filter(x => !x.hist).map(x => ({ col: 'bills', id: x.id, data: { ...store.get('bills', x.id), noInv: false } }));
    try { await markHist(g.bills.filter(x => x.hist).map(x => x.id), { noInv: false }); if (ops.length) await store.batch(ops); toast('已改回待開發票'); } catch (e) { toast('儲存失敗：' + e.message); }
    if (el.isConnected) drawList(el);
  }));
}
// 這張銷貨單算哪個月：有指定應收月份的照指定；客戶資料勾「整月結」的照日曆月（1 日～月底，目前只有豐民）；其他 25 日結
const billYm = saleYm;
const isRet = b => b.type === 'SALE_RET';
const sNet = b => (isRet(b) ? -1 : 1) * (b.hist ? histTot(b) : totals(b)).net;   // 銷貨退回算負的
const sumNet = bs => bs.reduce((a, b) => a + sNet(b), 0);
const invTax = bs => bs.length === 1 && bs[0].tax && !isRet(bs[0]) ? totals(bs[0]).tax : Math.round(sumNet(bs) * 0.05);
// 還沒處理的銷貨退回：跟同一個客戶同一個結帳月的銷貨單一起算，發票金額直接扣掉
const pendingRets = () => [...calc().bills.filter(b => isRet(b) && !b.hist && !b.invNo && !b.noInv && (b.date || '') >= '2026-11-01'), ...histPend('SALE_RET')];
/** 待開：同一個結帳月（上月 26 日～本月 25 日）、同一個客戶的銷貨單加總成一列，一次開一張發票 */
export function pendingGroups(ym) {
  const m = new Map();
  for (const b of [...pendingBills(), ...pendingRets()]) { if (ym && billYm(b) !== ym) continue; const k = billYm(b) + '|' + (b.cid || 'b:' + b.id); if (!m.has(k)) m.set(k, { key: k, ym: billYm(b), cid: b.cid || '', bills: [] }); m.get(k).bills.push(b); }
  return [...m.values()].map(g => { g.bills.sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.no).localeCompare(String(b.no))); g.net = sumNet(g.bills); g.ret = -sumNet(g.bills.filter(isRet)); g.tax = invTax(g.bills); return g; });
}
/** 待開的一列（一個客戶一個結帳月）的銷售明細：每張銷貨單的品名、數量、單價、金額，最後是總和、稅額、總和＋稅額 */
function salesDetail(g) {
  const c = g.cid ? store.get('contacts', g.cid) : null; const who = c?.name || (g.bills[0].retail ? '門市銷售' : '（沒有客戶）');
  const [d1, d2] = c?.monthEnd ? [g.ym + '-01', g.ym + '-' + new Date(+g.ym.slice(0, 4), +g.ym.slice(5), 0).getDate()] : range25(g.ym);
  const rows = []; let sum = 0;
  for (const b of g.bills) { const sg = isRet(b) ? -1 : 1; let bs = 0;
    for (const l of b.lines || []) { if (l.txt !== undefined) continue; const q = sg * (+l.qty || 0); const a = Math.round(q * (+l.price || 0)); bs += a; rows.push({ b, gid: l.gid || '', name: l.gid ? gname(l.gid) : l.n || '', q, u: l.u || '', p: +l.price || 0, a, memo: l.memo || '' }); }
    const diff = sNet(b) - bs; if (Math.abs(diff) >= 0.5) rows.push({ b, name: '（折扣／尾差）', q: '', u: '', p: '', a: Math.round(diff), memo: '' });
    sum += sNet(b); }
  const tr = (r, i) => { const first = i === 0 || rows[i - 1].b !== r.b; return `<tr${first && i ? ' style="border-top:2px solid var(--line)"' : ''}><td class="nowrap">${first ? esc(slash(r.b.date)) : ''}</td><td class="mono nowrap">${first ? esc(r.b.no) + (isRet(r.b) ? ' <span class="pill bad">退回</span>' : '') : ''}</td><td style="white-space:normal">${esc(r.name)}${r.memo ? ` <span class="muted small">${esc(r.memo)}</span>` : ''}</td><td class="n nowrap">${r.q === '' ? '' : fmt(r.q)} ${esc(r.u)}</td><td class="n">${r.p === '' ? '' : r.p}</td><td class="n">${money(r.a)}</td></tr>`; };
  const table = `<table><thead><tr><th>日期</th><th>單號</th><th>品名</th><th class="n">數量</th><th class="n">單價</th><th class="n">金額</th></tr></thead><tbody>${rows.map(tr).join('')}</tbody>
    <tfoot><tr><td colspan="5" class="n"><b>總和（未稅）</b></td><td class="n"><b>${money(sum)}</b></td></tr><tr><td colspan="5" class="n">稅額 5%</td><td class="n">${money(g.tax)}</td></tr><tr><td colspan="5" class="n"><b>總和＋稅額</b></td><td class="n"><b>${money(sum + g.tax)}</b></td></tr></tfoot></table>`;
  const head = `${who}　${+g.ym.slice(0, 4) - 1911} 年 ${+g.ym.slice(5)} 月銷售明細`; const sub = `${slash(d1)}～${slash(d2)}${c?.monthEnd ? '（整月結）' : ''}・${g.bills.length} 張・統編 ${c?.taxId || '（無）'}`;
  modal({ title: head, width: 940, body: `<p class="muted small" style="margin:0 0 8px">${esc(sub)}・只列還沒開發票的銷貨單</p><div class="tw">${table}</div>`,
    footer: `<button class="btn" id="sdPrint">列印</button><button class="btn" id="sdXls">匯出 Excel</button>${/豐餘/.test(who) ? '<button class="btn" id="sdFy" title="同一個單價的商品合併成一行（品名取數量最多的那一項），數量×單價加起來等於營業額">匯出豐餘特製銷售明細</button>' : ''}<span class="sp"></span><button class="btn" data-close>關閉</button><button class="btn pri" id="sdInv">開發票</button>`,
    onOpen(el, close) {
      // 匯出 Excel：每一行都帶日期、單號（方便篩選排序），明細備註（採購單號）另成一欄，最後是總和、稅額、總和＋稅額
      $('#sdXls', el).onclick = async () => {
        let XLSX; try { XLSX = await (await import('./purchase_import.js')).loadXlsx(); } catch (e) { return toast('載入 Excel 元件失敗：' + (e.message || e)); }
        const aoa = [[head], [sub], [], ['日期', '單號', '品名', '備註（採購單號）', '數量', '單位', '單價', '金額']];
        for (const r of rows) aoa.push([slash(r.b.date), r.b.no + (isRet(r.b) ? '（退回）' : ''), r.name, r.memo, r.q === '' ? '' : r.q, r.u, r.p === '' ? '' : r.p, r.a]);
        aoa.push([], ['', '', '', '', '', '', '總和（未稅）', sum], ['', '', '', '', '', '', '稅額 5%', g.tax], ['', '', '', '', '', '', '總和＋稅額', sum + g.tax]);
        const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 11 }, { wch: 16 }, { wch: 44 }, { wch: 13 }, { wch: 10 }, { wch: 6 }, { wch: 13 }, { wch: 12 }];
        const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '銷售明細');
        XLSX.writeFile(wb, `${who}_${+g.ym.slice(0, 4) - 1911}年${+g.ym.slice(5)}月銷售明細.xlsx`.replace(/[\\/:*?"<>|]/g, '_'));
      };
      // 豐餘特製：同一個單價（同單位）的商品合併成一行，品名取數量最多的那一項；單價由高到低；
      // 每行金額＝數量×單價（四捨五入），加起來要等於營業額，對不上的差額（折扣、尾差）另列一行
      $('#sdFy', el)?.addEventListener('click', async () => {
        let XLSX; try { XLSX = await (await import('./purchase_import.js')).loadXlsx(); } catch (e) { return toast('載入 Excel 元件失敗：' + (e.message || e)); }
        const grp = new Map();
        for (const r of rows) {
          if (r.p === '' || !r.q) continue; const g0 = r.gid ? store.get('goods', r.gid) : null; const u = r.u || g0?.unit || 'PCS';
          const k = r.p + '|' + u; const x = grp.get(k) || grp.set(k, { p: r.p, u, q: 0, items: new Map() }).get(k);
          x.q += r.q; const nm = g0?.name || r.name; x.items.set(nm, (x.items.get(nm) || 0) + Math.abs(r.q));
        }
        const body = [...grp.values()].map(x => ({ ...x, q: Math.round(x.q * 1000) / 1000 })).filter(x => x.q).sort((a, b) => b.p - a.p)
          .map(x => [[...x.items].sort((a, b) => b[1] - a[1])[0][0], x.q, x.u, x.p, Math.round(Number((x.q * x.p).toFixed(4)))]);
        const diff = Math.round(sum - body.reduce((s, r) => s + r[4], 0));
        const aoa = [['品名', '數量', '單位', '單價', '金額'], ...body]; if (diff) aoa.push(['折扣／尾差', '', '', '', diff]);
        const n = aoa.length; aoa.push(['營業額', '', '', '', Math.round(sum)], ['營業稅', '', '', '', g.tax], ['總計', '', '', '', Math.round(sum) + g.tax]);
        const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = [{ wch: 41 }, { wch: 8 }, { wch: 6 }, { wch: 7 }, { wch: 10 }];
        ws['!merges'] = [0, 1, 2].map(i => ({ s: { r: n + i, c: 0 }, e: { r: n + i, c: 3 } }));
        const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '銷售明細');
        XLSX.writeFile(wb, `豐餘特製_${+g.ym.slice(0, 4) - 1911}年${+g.ym.slice(5)}月銷售明細.xlsx`);
        if (diff) toast(`數量×單價加起來跟營業額差 ${diff} 元，已另列「折扣／尾差」一行`);
      });
      $('#sdInv', el).disabled = !(g.net > 0); $('#sdInv', el).onclick = () => { close(); makeInvoiceFromBill(g.bills); };
      $('#sdPrint', el).onclick = () => printHTML(head, '@page{size:A4;margin:12mm}body{font-family:"Microsoft JhengHei",sans-serif;font-size:10pt;margin:0}h1{font-size:14pt;margin:0 0 2mm}p{margin:0 0 3mm;color:#444}table{width:100%;border-collapse:collapse}th,td{border-bottom:.4pt solid #999;padding:1.1mm 1.5mm;text-align:left;vertical-align:top}th{border-top:1pt solid #000;border-bottom:1pt solid #000}td.n,th.n{text-align:right}tfoot td{border-bottom:0}.pill{font-size:8pt}', `<h1>${esc(head)}</h1><p>${esc(sub)}</p>${table}`, { tip: '按 Ctrl+P 列印，A4。' });
    } });
}
function drawPending(el) {
  const C = calc(); const yms = [...new Set([...pendingBills(), ...pendingRets()].map(billYm))].sort().reverse();
  if (!yms.includes(ui.pym)) ui.pym = yms.includes(month25()) ? month25() : (yms[0] || month25());
  const [d1, d2] = range25(ui.pym);
  const list = pendingGroups(ui.pym).sort((a, b) => b.net - a.net || (a.bills[0].date || '').localeCompare(b.bills[0].date || ''));   // 金額大的排前面
  const sumN = list.reduce((a, g) => a + g.net, 0), sumT = list.reduce((a, g) => a + g.tax, 0), nb = list.reduce((a, g) => a + g.bills.length, 0);
  el.innerHTML = `<div class="panel"><p class="muted" style="margin:0 0 10px">還沒開發票的銷貨單，照 25 日結帳（上月 26 日～本月 25 日）把同一個客戶的加總成一列，當月的銷貨退回會直接扣掉。按「開發票」會把這個客戶這個月的銷貨單開成一張；已經用手寫本發票開好的按「手寫本」（手機「拍照上傳 › 銷項發票」拍照也可以）；不需要開的按「不開」。只想開其中一張，到「出貨銷貨」那張單右邊按「開發票」。標「整月結」的客戶是照每月 1 日～月底加總（在客戶資料勾選）。舊系統開的銷貨單（10/26 起）也列在這裡，單號後面標「舊」。</p>
    <div class="tools" style="margin-bottom:10px">${yms.length > 1 ? `<div class="tabs" id="ivPym">${yms.map(y => `<button type="button" data-v="${y}" class="${y === ui.pym ? 'on' : ''}">${+y.slice(5)} 月</button>`).join('')}</div>` : ''}<span class="muted small">${esc(slash(d1))}～${esc(slash(d2))}・${list.length} 家・${nb} 張銷貨單・未稅 ${money(sumN)}・稅 ${money(sumT)}・合計 ${money(sumN + sumT)}</span></div>
    <div class="tw"><table><thead><tr><th>客戶</th><th>統編</th><th>銷貨單</th><th class="n">張數</th><th class="n">未稅</th><th class="n">稅</th><th class="n">合計</th><th></th></tr></thead><tbody>${list.map(g => { const c = C.ct[g.cid]; return `<tr><td style="min-width:9em">${esc(c?.name || (g.bills[0].retail ? '門市銷售' : '（沒有客戶）'))}${c?.monthEnd ? `<div><span class="pill warn" title="這個客戶是整月結，不是 25 日結">${esc(monthEndNote(g.cid, g.ym))}</span></div>` : ''}</td><td class="mono ${c?.taxId ? '' : 'muted'}">${esc(c?.taxId || '（無）')}</td><td class="small" style="white-space:normal;max-width:30em">${g.bills.map(b => `<a href="#" class="mono" data-open="${b.id}" title="${esc(slash(b.date))}　${isRet(b) ? '銷貨退回 ' : '未稅 '}${money(sNet(b))}"${isRet(b) ? ' style="color:var(--bad)"' : ''}>${esc(b.no)}${isRet(b) ? '（退）' : ''}${b.hist ? '<span class="muted">舊</span>' : ''}</a>`).join('、')}<div class="muted">${esc(slash(g.bills[0].date).slice(5))}${g.bills.length > 1 ? '～' + esc(slash(g.bills[g.bills.length - 1].date).slice(5)) : ''}　<a href="#" data-det="${esc(g.key)}">該月銷售明細</a></div></td><td class="n">${g.bills.length}</td><td class="n">${money(g.net)}${g.ret ? `<div class="small" style="color:var(--bad)">已扣退回 ${money(g.ret)}</div>` : ''}</td><td class="n">${money(g.tax)}</td><td class="n"><b>${money(g.net + g.tax)}</b></td><td class="nowrap"><button class="btn xs pri" data-inv="${esc(g.key)}" ${g.net > 0 ? '' : 'disabled title="扣掉退回後沒有金額可以開"'}>開發票</button> <button class="btn xs" data-hand="${esc(g.key)}" ${g.net > 0 ? '' : 'disabled'} title="已經用手寫本發票開好的，登記發票號碼">手寫本</button> <button class="btn xs ghost" data-skip="${esc(g.key)}">不開</button></td></tr>`; }).join('') || '<tr><td colspan="8"><div class="empty"><b>沒有待開發票的銷貨單 ✓</b></div></td></tr>'}</tbody></table></div></div>`;
  const grp = k => list.find(g => g.key === k);
  el.querySelectorAll('#ivPym button').forEach(b => b.addEventListener('click', () => { ui.pym = b.dataset.v; drawPending(el); }));
  el.querySelectorAll('[data-open]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); const hb = histAR().find(x => x.id === a.dataset.open); if (hb) histView(hb, () => histAR()); else openBill(null, a.dataset.open); }));
  el.querySelectorAll('[data-det]').forEach(a => a.addEventListener('click', ev => { ev.preventDefault(); salesDetail(grp(a.dataset.det)); }));
  el.querySelectorAll('[data-inv]').forEach(b => b.addEventListener('click', () => makeInvoiceFromBill(grp(b.dataset.inv).bills)));
  el.querySelectorAll('[data-hand]').forEach(b => b.addEventListener('click', () => makeInvoiceFromBill(grp(b.dataset.hand).bills, true)));
  el.querySelectorAll('[data-skip]').forEach(b => b.addEventListener('click', async () => { const g = grp(b.dataset.skip); if (g.bills.length > 1 && !(await confirm(`${C.ct[g.cid]?.name || ''} 這 ${g.bills.length} 張（未稅 ${money(g.net)}）都不開發票？`))) return; const ops = g.bills.filter(x => !x.hist).map(x => ({ col: 'bills', id: x.id, data: { ...store.get('bills', x.id), noInv: true } })); try { await markHist(g.bills.filter(x => x.hist).map(x => x.id), { noInv: true }); if (ops.length) await store.batch(ops); } catch (e) { toast('儲存失敗：' + e.message); } if (el.isConnected) drawPending(el); }));
}
// ---------- 品名寫法（照原本 Excel 開發票的習慣）----------
// s＝只寫一行「螺絲」（數量＝未稅金額、單價 1）；c＝分「螺絲／螺帽／華司」三類；d＝列明細（規格＋螺絲、下一行客戶料號、最後一行採購單號）
export const INV_STYLES = [['s', '只寫「螺絲」'], ['c', '分螺絲／螺帽／華司'], ['d', '列明細（規格、客戶料號、採購單）']];
// 種類看品名（規格前面那段）最後的字：「半圓華司內六角螺絲」是螺絲，不是華司
const invKind = full => { const head = String(full || '').trim().split(/\s{2,}|　/)[0]; const k = (/^(.*?[\u4e00-\u9fff])(?:M\d|\d)/.exec(head) || [0, head])[1]; const all = [...k.matchAll(/螺絲|螺栓|螺釘|螺帽|螺母|華司|墊圈|墊片/g)].map(m => m[0]); const w = all[all.length - 1] || ''; return /華司|墊/.test(w) ? '華司' : /帽|母/.test(w) ? '螺帽' : w ? '螺絲' : ''; };
const invCat = n => invKind(n) || '螺絲';
/** 發票上的簡短品名：「半圓華司內六角螺絲3/16*22  錏黑合金」→「3/16X22螺絲」；華司、螺帽留種類＋規格 */
export function invShortName(full) {
  const head = String(full || '').trim().split(/\s{2,}|　/)[0].trim(); if (!head) return '';
  const m = /^(.*?[\u4e00-\u9fff⊕])((?:M\d|\d)[^\u4e00-\u9fff]*)/.exec(head); if (!m) return head;
  const kind = m[1]; const size = m[2].trim().split(/\s/)[0].replace(/\*/g, 'X').replace(/x/g, 'X').replace(/\(.*$/, ''); const k = invKind(head);
  if (k === '華司') return (/彈簧/.test(kind) ? '彈簧華司' : /平華司/.test(kind) ? '平華司' : '華司') + size;
  if (k === '螺帽') return '螺帽' + size;
  if (k === '螺絲') return size + '螺絲';
  return head;
}
export function invItems(b, style) {   // b 可以是一張銷貨單，或同一個客戶的好幾張（合開一張發票）
  const bs = Array.isArray(b) ? b : [b]; const t = { net: sumNet(bs) };
  b = { lines: bs.flatMap(x => isRet(x) ? (x.lines || []).map(l => l.txt !== undefined ? l : { ...l, qty: -(+l.qty || 0) }) : x.lines || []), cpo: bs.map(x => x.cpo || '').filter(Boolean).join(' ') }; const goods = (b.lines || []).filter(l => l.txt === undefined);
  const amt = l => Math.round((+l.qty || 0) * (+l.price || 0)); const nm = l => l.gid ? gname(l.gid) : l.n || '';
  if (style === 'c') {
    const sum = { 螺絲: 0, 螺帽: 0, 華司: 0 }; for (const l of goods) sum[invCat(nm(l))] += amt(l);
    const keys = Object.keys(sum).filter(k => sum[k]); const diff = t.net - keys.reduce((a, k) => a + sum[k], 0); if (keys.length) sum[keys[0]] += diff;   // 折扣、尾差算在第一類
    return keys.length ? keys.map(k => ({ name: k, qty: sum[k], price: 1, amount: sum[k] })) : [{ name: '螺絲', qty: t.net, price: 1, amount: t.net }];
  }
  if (style === 'd') {
    const out = []; const pos = []; const L = b.lines || [];
    L.forEach((l, i) => {
      if (l.txt !== undefined || !amt(l)) return;   // 沒有金額的（贈品、樣品）不列
      out.push({ name: invShortName(nm(l)) || nm(l), qty: +l.qty || 0, price: +l.price || 0, amount: amt(l) });
      const nx = L[i + 1]; const g = l.gid ? store.get('goods', l.gid) : null;
      const cno = String((nx && nx.txt !== undefined ? nx.txt : '') || g?.spec || '').trim(); if (cno) out.push({ name: cno, qty: '', price: '', amount: '' });
      for (const x of String(l.memo || '').split(/[\s,，、]+/)) if (x && !pos.includes(x)) pos.push(x);
    });
    for (const x of String(b.cpo || '').split(/[\s,，、]+/)) if (x && !pos.includes(x)) pos.push(x);
    for (let i = 0; i < pos.length; i += 3) out.push({ name: (i ? '' : '採購單 : ') + pos.slice(i, i + 3).join(' '), qty: '', price: '', amount: '' });
    return out;
  }
  return [{ name: '螺絲', qty: t.net, price: 1, amount: t.net }];
}
/** 這個客戶習慣的寫法：客戶資料記的 → 上一張發票的樣子 → 只寫螺絲 */
export function invStyleOf(cid) {
  const c = cid ? store.get('contacts', cid) : null; if (c?.invStyle) return c.invStyle;
  if (!cid) return 's';
  const cnt = { s: 0, c: 0, d: 0 };
  for (const i of store.list('invoices').filter(i => i.cid === cid && !i.void && (i.items || []).length).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6)) {
    const names = i.items.map(x => String(x.name || '').trim());
    cnt[names.every(n => n === '螺絲') ? 's' : names.length > 1 && names.every(n => ['螺絲', '螺帽', '華司'].includes(n)) ? 'c' : 'd']++;
  }
  return cnt.d > cnt.s && cnt.d >= cnt.c ? 'd' : cnt.c > cnt.s ? 'c' : 's';
}
/** 這個客戶某一年的發票總明細（同一個客戶＝同客戶資料，或同統編，或同抬頭） */
function custYear(inv, year) {
  if (!inv) return; year = year || (inv.date || today()).slice(0, 4);
  const same = i => inv.cid ? i.cid === inv.cid || (!i.cid && inv.buyer && i.buyer === inv.buyer) : inv.buyer ? i.buyer === inv.buyer : i.name === inv.name;
  const all = store.list('invoices').filter(same); const years = [...new Set(all.map(i => (i.date || '').slice(0, 4)).filter(Boolean))].sort().reverse(); if (!years.includes(year)) years.unshift(year);
  const list = all.filter(i => (i.date || '').startsWith(year)).sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.no).localeCompare(String(b.no)));
  const live = list.filter(i => !i.void); const su = live.reduce((a, i) => a + (+i.untaxed || 0), 0), st = live.reduce((a, i) => a + (+i.tax || 0), 0);
  const who = inv.cid ? (store.get('contacts', inv.cid)?.name || inv.name) : inv.name;
  const byM = {}; for (const i of live) { const m = +(i.date || '').slice(5, 7); const k = Math.ceil(m / 2); (byM[k] = byM[k] || [0, 0, 0])[0]++; byM[k][1] += +i.untaxed || 0; byM[k][2] += +i.tax || 0; }
  const items = i => (i.items || []).map(x => `${esc(x.name)}${x.qty != null && x.price != null && !(x.price === 1 && x.qty === x.amount) ? ` <span class="muted">${fmt(x.qty)} × ${x.price}</span>` : ''}`).join('、');
  const m = modal({ title: `${who}　${+year - 1911} 年發票明細`, width: 980,
    body: `<div class="tools" style="margin-bottom:8px"><select id="cyY">${years.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${+y - 1911} 年（${y}）</option>`).join('')}</select><span class="muted small">統編 ${esc(inv.buyer || '（無）')}・${live.length} 張${list.length - live.length ? `（另有作廢 ${list.length - live.length} 張）` : ''}・銷售額 ${money(su)}・稅 ${money(st)}・合計 ${money(su + st)}</span></div>
      <div class="tools" style="margin-bottom:8px;gap:6px">${Object.keys(byM).sort((a, b) => a - b).map(k => `<span class="pill">${k * 2 - 1}～${k * 2} 月　${byM[k][0]} 張　${money(byM[k][1] + byM[k][2])}</span>`).join('')}</div>
      <div class="tw"><table><thead><tr><th>日期</th><th>發票號碼</th><th>品名</th><th class="n">銷售額</th><th class="n">稅額</th><th class="n">總計</th><th></th></tr></thead><tbody>${list.map(i => `<tr><td class="nowrap">${esc(slash(i.date))}</td><td class="mono nowrap">${esc(i.no)}${i.void ? ' <span class="pill bad">作廢</span>' : ''}</td><td class="small" style="white-space:normal">${items(i)}</td><td class="n">${money(i.untaxed)}</td><td class="n">${money(i.tax)}</td><td class="n">${money(total(i))}</td><td class="nowrap"><button class="btn xs" data-cy="${esc(i.no)}">修改</button></td></tr>`).join('') || '<tr><td colspan="7"><div class="empty"><b>這一年沒有發票</b></div></td></tr>'}</tbody>
      ${list.length ? `<tfoot><tr><td colspan="3"><b>合計 ${live.length} 張</b></td><td class="n"><b>${money(su)}</b></td><td class="n"><b>${money(st)}</b></td><td class="n"><b>${money(su + st)}</b></td><td></td></tr></tfoot>` : ''}</table></div>`,
    footer: '<button class="btn" id="cyPrint">列印</button><span class="sp"></span><button class="btn" data-close>關閉</button>',
    onOpen(el, close) {
      $('#cyY', el).onchange = () => { const y = $('#cyY', el).value; close(); custYear(inv, y); };
      el.querySelectorAll('[data-cy]').forEach(b => b.onclick = () => { close(); editInvoice(store.get('invoices', b.dataset.cy)); });
      $('#cyPrint', el).onclick = () => { const o = ui.ym; printInvoices(live, 'list', `${who}　${+year - 1911} 年`); ui.ym = o; };
    } });
}
/** 刪除發票（打錯、重複登記用；真的開出去又作廢的請用「作廢」）。對應的銷貨單會回到「待開」 */
const invBillIds = inv => inv.billIds?.length ? inv.billIds : inv.billId ? [inv.billId] : [];
async function removeInvoice(no) {
  const inv = store.get('invoices', no); if (!inv) return false;
  const hback = histAR().filter(b => invBillIds(inv).includes(b.id) && b.invNo === no);
  const back = [...invBillIds(inv).map(id => store.get('bills', id)).filter(b => b && b.invNo === no), ...hback];
  if (!(await confirm(`刪除發票 ${no}${inv.name ? '（' + inv.name + '　' + money(total(inv)) + '）' : ''}？${back.length ? `銷貨單 ${back.map(b => b.no).join('、')} 會回到「待開」。` : ''}實際開出去又作廢的發票請用「作廢」，不要刪除。`, { danger: true, ok: '刪除' }))) return false;
  const ops = [{ col: 'invoices', id: no, delete: true }];
  for (const b of back) { if (b.hist) continue; const nb = { ...b }; delete nb.invNo; ops.push({ col: 'bills', id: b.id, data: nb }); }
  await markHist(hback.map(b => b.id), { invNo: '' });
  await store.batch(ops); store.log('刪除', `發票 ${no} ${inv.name || ''} ${money(total(inv))}`); toast(`發票 ${no} 已刪除`); return true;
}
/** 手機拍照登記的手寫本發票：存成銷項發票（hand），有對到的銷貨單一起標發票號碼（舊系統的記在歷史單據上） */
export async function saveHandInvoice(out, billIds = []) {
  if (store.get('invoices', out.no)) throw new Error(`發票 ${out.no} 已經登記過`);
  const ops = [{ col: 'invoices', id: out.no, data: { ...out, hand: true, billId: billIds[0] || null, billIds: billIds.length > 1 ? billIds : null } }];
  for (const id of billIds) { const b = store.get('bills', id); if (b && b.invNo !== out.no) ops.push({ col: 'bills', id: b.id, data: { ...b, invNo: out.no } }); }
  await markHist(billIds.filter(id => !store.get('bills', id)), { invNo: out.no });
  await store.batch(ops); store.log('開立', `發票 ${out.no} ${out.name || ''} ${money(total(out))}（手寫本，手機拍照）`);
}
export function makeInvoiceFromBill(b, hand = false) {   // b：一張銷貨單，或同一個客戶同一個結帳月的好幾張
  const bs = Array.isArray(b) ? b : [b]; const b0 = bs[0]; const C = calc(); const c = C.ct[b0.cid] || {};
  const style = invStyleOf(b0.cid); const items = invItems(bs, style);
  editInvoice({ no: nextInvNo(hand), hand, ...(hand ? { note: '手寫本發票' } : {}), style, date: bs.length > 1 ? today() : b0.date, buyer: c.taxId || '', name: c.name ? printName(c.name) : '', cid: b0.cid, items, untaxed: sumNet(bs), tax: invTax(bs), billId: b0.id, billIds: bs.map(x => x.id), billNo: bs.length > 1 ? `${b0.no} 等 ${bs.length} 張${bs.some(isRet) ? `（含銷貨退回 ${bs.filter(isRet).length} 張，已扣 ${money(-sumNet(bs.filter(isRet)))}）` : ''}` : b0.no }, true);
}
// ---------- 發票附件（手寫本發票的明細：Excel、PDF、照片；事後查詢用）----------
const ATT_ACCEPT = '.xlsx,.xls,.csv,.pdf,image/*';
const attIcon = n => /\.(xlsx|xls|csv)$/i.test(n) ? '📊' : /\.pdf$/i.test(n) ? '📄' : '🖼';
function attachBox(d) {
  const fs = d.files || [];
  return `<div class="f" style="grid-column:1/-1"><label>附件（明細 Excel、PDF、照片）</label><div id="iv-att" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
    ${d.photo ? `<a class="btn sm" href="/api/files/${esc(d.photo)}" target="_blank" title="手機拍照登記的發票照片">🖼 發票照片</a>` : ''}
    ${fs.map((f, i) => `<span class="btn sm" style="gap:4px"><a href="/api/files/${esc(f.id)}?n=${encodeURIComponent(f.name || f.id)}" target="_blank" title="${esc(f.name || '')}${f.at ? '・' + esc(slash(f.at)) + ' 加的' : ''}">${attIcon(f.id)} ${esc(f.name || f.id)}</a><button type="button" class="link" data-attrm="${i}" title="刪除這個附件" style="color:var(--bad);padding:0 2px">×</button></span>`).join('')}
    <button type="button" class="btn sm" id="iv-attadd">＋ 加附件</button><input type="file" id="iv-attf" accept="${ATT_ACCEPT}" multiple hidden>
    <span class="muted small" id="iv-attmsg">${fs.length || d.photo ? '' : '還沒有附件；手寫本的明細可以存 Excel、PDF 或拍照放這裡'}</span></div></div>`;
}
function bindAttach(el, d, isNew, redraw) {
  const add = el.querySelector('#iv-attadd'), inp = el.querySelector('#iv-attf'); if (!add) return;
  // 已經存檔的發票：附件馬上存進去（不用再按儲存）；新開的跟著「儲存」一起存
  const persist = async () => { if (isNew || !store.get('invoices', d.no)) return; await store.save('invoices', d.no, { ...store.get('invoices', d.no), files: d.files }); };
  add.onclick = () => inp.click();
  inp.onchange = async () => {
    const list = [...inp.files]; inp.value = ''; if (!list.length) return;
    const msg = el.querySelector('#iv-attmsg'); d.files = d.files || [];
    for (const f of list) {
      msg.textContent = `上傳 ${f.name}…`;
      try {
        const r = await fetch('/api/files?name=' + encodeURIComponent(f.name), { method: 'POST', body: f, credentials: 'same-origin' }).then(x => x.json());
        if (!r.ok) throw new Error(r.error || '上傳失敗');
        d.files.push({ id: r.id, name: f.name, at: today(), size: r.size });
      } catch (e) { toast(`${f.name}：${e.message || e}`); }
    }
    try { await persist(); } catch (e) { toast('附件存檔失敗：' + e.message); }
    toast(`已加 ${list.length} 個附件`); redraw();
  };
  el.querySelectorAll('[data-attrm]').forEach(b => b.onclick = async () => {
    const f = d.files[+b.dataset.attrm]; if (!f || !(await confirm(`刪除附件「${f.name}」？刪了就找不回來。`, { danger: true }))) return;
    d.files.splice(+b.dataset.attrm, 1);
    try { await persist(); await api.post(`/api/files/${f.id}/delete`, {}); } catch (e) { toast('刪除失敗：' + e.message); }
    redraw();
  });
}
function editInvoice(inv, isNew) {
  const d = inv || { no: nextInvNo(), date: today(), buyer: '', name: '', items: [{ name: '螺絲', qty: '', price: '', amount: '' }], untaxed: 0, tax: 0 };
  isNew = isNew || !inv;
  const draw2 = () => {
    const rows = (d.items || []).map((it, i) => `<tr><td class="c-g"><input data-f="name" data-i="${i}" value="${esc(it.name)}"></td><td class="c-q"><input data-f="qty" data-i="${i}" class="num" value="${esc(it.qty ?? '')}"></td><td class="c-p"><input data-f="price" data-i="${i}" class="num" value="${esc(it.price ?? '')}"></td><td class="c-s"><input data-f="amount" data-i="${i}" class="num" value="${esc(it.amount ?? '')}"></td><td class="c-del"><button class="icon-btn" data-del="${i}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></td></tr>`).join('');
    return `<div class="grid">
      <div class="f"><label for="iv-no">發票號碼</label><input id="iv-no" class="mono" value="${esc(d.no)}" placeholder="例如 GF14518253"></div>
      <div class="f"><label for="iv-date">日期</label><input type="date" id="iv-date" value="${esc(d.date)}"></div>
      <div class="f" style="grid-column:span 2"><label for="iv-name">買受人</label><div class="combo"><input id="iv-name" value="${esc(d.name)}" placeholder="搜尋客戶或直接輸入"></div></div>
      <div class="f"><label for="iv-buyer">統一編號</label><input id="iv-buyer" class="mono" value="${esc(d.buyer || '')}" maxlength="8"></div>
      ${d.billNo ? `<div class="f"><label>來源</label><div>銷貨單 ${esc(d.billNo)}</div></div>` : ''}
      ${d.hand || d.note ? `<div class="f" style="grid-column:span 2"><label for="iv-note">備註</label><input id="iv-note" value="${esc(d.note || '')}"></div>` : ''}${d.hand || d.photo || d.files?.length ? attachBox(d) : ''}
      ${d.billId && isNew ? `<div class="f" style="grid-column:span 2"><label for="iv-style">品名寫法（會記住這個客戶）</label><select id="iv-style">${INV_STYLES.map(([k, n]) => `<option value="${k}" ${d.style === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}</div>
      ${isNew ? `<div style="margin:0 0 8px"><label class="check" style="display:inline-flex;gap:6px;align-items:center;font-weight:600" title="發票已經用手寫本開好了，這裡只登記號碼、金額（列在銷項發票最下面的「手寫本發票」，不用套印）"><input type="checkbox" id="iv-hand" ${d.hand ? 'checked' : ''}> 手寫本發票（已經手寫開好，只登記）</label></div>` : ''}
      ${d.hand && isNew ? '<p class="muted small" style="margin:0 0 8px">手寫發票已經開好的，照發票上的號碼、日期、金額填，按「儲存」就會記到銷項發票（不用套印）。</p>' : ''}
      <div class="tw"><table class="lines"><thead><tr><th>品名</th><th class="r" style="width:90px">數量</th><th class="r" style="width:100px">單價</th><th class="r" style="width:110px">金額</th><th style="width:30px"></th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="tools"><button class="btn sm" id="iv-add">＋ 加一行</button><span class="sp"></span><label class="check"><input type="checkbox" id="iv-incl" ${d.taxMode === 'in' ? 'checked' : ''}> 金額為含稅（反推）</label></div>
      <div class="totals"><div><span>銷售額</span> <input id="iv-untaxed" class="num" value="${money(d.untaxed)}" style="width:110px;border:1px solid var(--line);border-radius:6px;padding:5px 8px;text-align:right"></div><div><span>稅額</span> <input id="iv-tax" class="num" value="${money(d.tax)}" style="width:90px;border:1px solid var(--line);border-radius:6px;padding:5px 8px;text-align:right"></div><div class="big"><span>總計</span> <b id="iv-total">${money(total(d))}</b></div></div>
      ${(d.items || []).length > FORM_LINES ? `<div class="err">品名有 ${d.items.length} 行，三聯式發票只印得下 ${FORM_LINES} 行，請刪減或分兩張開。</div>` : ''}<div class="muted small" id="iv-cn">${cnMoney(total(d))}</div><div class="err" id="iv-err"></div>`;
  };
  const m = modal({
    title: isNew ? (d.hand ? '手寫本發票（登記）' : '開立發票') : `發票 ${d.no}`, width: 760, body: draw2(),
    footer: `${!isNew ? `<button class="btn danger" id="iv-void">${d.void ? '取消作廢' : '作廢'}</button>${d.hand ? '' : '<button class="btn" id="iv-print">套印</button>'}<button class="btn ghost" id="iv-rm" style="color:var(--bad)">刪除</button>` : ''}<span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="iv-ok">儲存</button>`,
    onOpen(el, close) {
      const recalc = () => {
        let sum = 0; for (const it of d.items) { if (it.qty !== '' && it.price !== '' && it.amount === '') it.amount = Math.round((+it.qty || 0) * (+it.price || 0)); sum += +it.amount || 0; }
        if (sum) { if ($('#iv-incl', el).checked) { d.untaxed = Math.round(sum / 1.05); d.tax = sum - d.untaxed; } else { d.untaxed = sum; d.tax = Math.round(sum * 0.05); } $('#iv-untaxed', el).value = money(d.untaxed); $('#iv-tax', el).value = money(d.tax); }
        $('#iv-total', el).textContent = money(total(d)); $('#iv-cn', el).textContent = cnMoney(total(d));
      };
      const keepForm = () => { d.no = $('#iv-no', el).value; d.date = $('#iv-date', el).value; d.name = $('#iv-name', el).value; d.buyer = $('#iv-buyer', el).value; if ($('#iv-note', el)) d.note = $('#iv-note', el).value; d.untaxed = parseNum($('#iv-untaxed', el).value) || 0; d.tax = parseNum($('#iv-tax', el).value) || 0; };
      const bind = () => {
        el.querySelectorAll('[data-f]').forEach(inp => inp.addEventListener('input', () => { const it = d.items[+inp.dataset.i]; it[inp.dataset.f] = inp.dataset.f === 'name' ? inp.value : inp.value; if (inp.dataset.f === 'qty' || inp.dataset.f === 'price') { it.amount = ''; } recalc(); }));
        el.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => { d.items.splice(+b.dataset.del, 1); el.querySelector('.mb').innerHTML = draw2(); bind(); }));
        $('#iv-add', el).onclick = () => { d.items.push({ name: '', qty: '', price: '', amount: '' }); el.querySelector('.mb').innerHTML = draw2(); bind(); };
        if ($('#iv-style', el)) $('#iv-style', el).onchange = () => {   // 換寫法：品項照銷貨單重新帶
          const b = invBillIds(d).map(id => store.get('bills', id)).filter(Boolean); if (!b.length) return;
          d.style = $('#iv-style', el).value; d.items = invItems(b, d.style); d.no = $('#iv-no', el).value; d.date = $('#iv-date', el).value; d.name = $('#iv-name', el).value; d.buyer = $('#iv-buyer', el).value;
          el.querySelector('.mb').innerHTML = draw2(); bind();
        };
        bindAttach(el, d, isNew, () => { keepForm(); el.querySelector('.mb').innerHTML = draw2(); bind(); });
        $('#iv-hand', el)?.addEventListener('change', () => {   // 切換手寫本：號碼改成那一本的下一號（沒自己改過號碼才換）
          const no = $('#iv-no', el).value.trim().toUpperCase(); d.hand = $('#iv-hand', el).checked;
          if (!no || no === nextInvNo(!d.hand)) d.no = nextInvNo(d.hand); else d.no = no;
          if (d.hand && !d.note) d.note = '手寫本發票'; if (!d.hand && d.note === '手寫本發票') d.note = '';
          d.date = $('#iv-date', el).value; d.name = $('#iv-name', el).value; d.buyer = $('#iv-buyer', el).value;
          d.untaxed = parseNum($('#iv-untaxed', el).value) || 0; d.tax = parseNum($('#iv-tax', el).value) || 0;
          el.querySelector('.mb').innerHTML = draw2(); bind();
        });
        $('#iv-incl', el).onchange = () => { d.taxMode = $('#iv-incl', el).checked ? 'in' : 'ex'; d.items.forEach(it => { if (it.qty !== '' && it.price !== '') it.amount = ''; }); recalc(); };
        $('#iv-untaxed', el).addEventListener('change', () => { d.untaxed = parseNum($('#iv-untaxed', el).value) || 0; d.tax = Math.round(d.untaxed * 0.05); $('#iv-tax', el).value = money(d.tax); $('#iv-total', el).textContent = money(total(d)); });
        $('#iv-tax', el).addEventListener('change', () => { d.tax = parseNum($('#iv-tax', el).value) || 0; $('#iv-total', el).textContent = money(total(d)); });
        combo($('#iv-name', el), { items: () => customers().map(c => ({ id: c.id, label: c.name, sub: c.taxId || '', text: [c.code, c.name, c.short, c.taxId, ...(c.aliases || [])].join(' ') })), allowFree: true, onPick: it => { const c = store.get('contacts', it.id); d.cid = c.id; d.name = printName(c.name); if (c.taxId) $('#iv-buyer', el).value = c.taxId; }, onBlur: v => { d.name = v; } });
      };
      bind();
      $('#iv-ok', el).onclick = async () => {
        const no = $('#iv-no', el).value.trim().toUpperCase(); const buyer = $('#iv-buyer', el).value.trim();
        if (!/^[A-Z]{2}\d{8}$/.test(no)) return $('#iv-err', el).textContent = '發票號碼格式：2 個英文字母＋8 碼數字';
        if (isNew && store.get('invoices', no)) return $('#iv-err', el).textContent = '這個發票號碼已經開過';
        const renum = !isNew && no !== d.no;   // 改發票號碼：資料用號碼當 id，要存成新號碼、刪掉舊號碼，對應的銷貨單一起改
        if (renum && store.get('invoices', no)) return $('#iv-err', el).textContent = `發票 ${no} 已經有了，不能改成這個號碼`;
        if (renum && !await confirm(`發票號碼 ${d.no} 改成 ${no}？
對應的銷貨單會一起改成新號碼。`, { ok: '改號碼' })) return;
        if (buyer && !ubnOk(buyer)) { if (!await confirm(`統一編號 ${buyer} 檢查碼不符，仍要儲存？`)) return; }
        const out = { no, date: $('#iv-date', el).value, buyer, name: $('#iv-name', el).value.trim(), cid: d.cid || null, items: d.items.filter(it => it.name).map(it => { const txt = !+it.qty && !+it.price && !+it.amount;   // 只有文字的行（料號、採購單號）：數量、單價留空，套印才不會印 0
          return { name: it.name, qty: txt || it.qty === '' || it.qty == null ? null : +it.qty, price: txt || it.price === '' || it.price == null ? null : +it.price, amount: +it.amount || 0 }; }), untaxed: parseNum($('#iv-untaxed', el).value) || 0, tax: parseNum($('#iv-tax', el).value) || 0, taxMode: d.taxMode || 'ex', billId: d.billId || null, billIds: d.billIds?.length > 1 ? d.billIds : null, hand: !!d.hand, void: d.void || false, createdAt: d.createdAt || Date.now(), ...($('#iv-note', el) ? { note: $('#iv-note', el).value.trim() } : d.note ? { note: d.note } : {}), ...(d.photo ? { photo: d.photo } : {}), ...(d.files?.length ? { files: d.files } : {}), ...(d.upId ? { upId: d.upId } : {}) };
        const ops = [{ col: 'invoices', id: no, data: out }, ...(renum ? [{ col: 'invoices', id: d.no, delete: true }] : [])];
        if (renum) for (const u of store.list('uploads').filter(x => x.invNo === d.no)) ops.push({ col: 'uploads', id: u.id, data: { ...u, invNo: no } });
        for (const id of invBillIds(d)) { const b = store.get('bills', id); if (b && b.invNo !== no) ops.push({ col: 'bills', id: b.id, data: { ...b, invNo: no } }); }
        if (d.cid) {   // 客戶沒有統編的補上；記住這個客戶的品名寫法
          const c = store.get('contacts', d.cid); const st = isNew && d.billId && d.style && d.style !== c?.invStyle ? d.style : null;
          if (c && ((buyer && !c.taxId) || st)) ops.push({ col: 'contacts', id: c.id, data: { ...c, ...(buyer && !c.taxId ? { taxId: buyer } : {}), ...(st ? { invStyle: st } : {}) } });
        }
        try { await markHist(invBillIds(d).filter(id => !store.get('bills', id)), { invNo: no }); } catch (e) { toast('舊系統銷貨單標記失敗：' + e.message); return; }
        await store.batch(ops); store.log(isNew ? '開立' : '修改', `發票 ${renum ? `${d.no} → ` : ''}${no} ${out.name} ${money(total(out))}`); close(); toast(`發票 ${no} 已儲存`);
      };
      $('#iv-void', el)?.addEventListener('click', async () => { if (await confirm(d.void ? '取消作廢？' : `作廢發票 ${d.no}？`, { danger: !d.void })) { await store.save('invoices', d.no, { ...store.get('invoices', d.no), void: !d.void }); close(); } });
      $('#iv-rm', el)?.addEventListener('click', async () => { if (await removeInvoice(d.no)) close(); });
      $('#iv-print', el)?.addEventListener('click', () => printInvoices([d], 'form'));
    },
  });
}
// ---------- 套印：三聯式手開發票（3×5.5 吋）或 A4 明細 ----------
// 位置是 2026/11/24 拿正式發票（Excel 印的 GF14518257）跟套印試印的照片，用紙邊孔距（12.7mm）量出來對的：
// 行距 3.864mm；X 是各欄位置（公司名左緣＝0）：to＝日期、買受人左緣，item＝品名左緣，qty／price／amt＝數量、單價、金額的中心，tot＝銷售額／稅／總計的右緣。
// 這台點陣印表機橫向會印成約 0.855 倍，X 已經除回去了（所以比尺量的大）。
// 11/24 第二次：印在正式發票（GF14518258）上，日期／買受人高了約 2.5mm、總計高了約 3.3mm → 整體下移、行距 3.864 → 3.905
// 明細的數量、單價、金額靠右對齊（個位數對齊），右緣＝標題中心再往右 R mm（照 11/29 使用者給的舊發票）
const R = { qty: 4.0, price: 2.3, amt: 4.0 };
// 明細品名從公司名稱那一欄（最左邊）開始印，「品名」標題留在原位（照舊發票：品名比標題靠左，長品名才放得下）
const NAME_X = 0;
const ROW = 3.905, X = { co: 0, to: 13.0, item: 7.0, qty: 29.65, price: 42.8, amt: 56.7, tot: 47.9 }, FORM_TOP = 21.7, FORM_LEFT = 6.1, FORM_LINES = 11, TOT_DY = 1.2;   // TOT_DY：銷售額／稅／總計再往下（11/24 第三次試印後加）
// 套印字體：點陣印表機印明體，橫的細筆畫會斷掉，所以預設用筆畫一樣粗的黑體
export const INV_FONTS = { hei: ['黑體（筆畫一樣粗，點陣印表機清楚）', '11pt/1 "Microsoft JhengHei","微軟正黑體","Noto Sans TC",sans-serif'], heib: ['黑體加粗（更黑）', 'bold 11pt/1 "Microsoft JhengHei","微軟正黑體","Noto Sans TC",sans-serif'], ming: ['明體（原本的，雷射／噴墨用）', '11pt/1 "PMingLiU","新細明體","MingLiU","Noto Serif TC",serif'] };
// 品名太長會蓋到數量：印之前量一下，品名右邊到同一行數量（沒有數量就看單價）的左邊留 0.8 mm，放不下就橫向壓扁
const INV_FIT = `<script>addEventListener('load',()=>{document.querySelectorAll('.frm').forEach(fr=>{const qs=[...fr.querySelectorAll('.f.q')];fr.querySelectorAll('.f.nm').forEach(n=>{const q=qs.filter(x=>x.style.top===n.style.top).map(x=>x.getBoundingClientRect().left);if(!q.length)return;const r=n.getBoundingClientRect(),av=Math.min(...q)-3-r.left;if(av>0&&r.width>av){n.style.transformOrigin='left center';n.style.transform='scaleX('+(av/r.width).toFixed(3)+')';}});fr.querySelectorAll('.f.pr').forEach(p=>{const q=[...fr.querySelectorAll('.f.q:not(.pr)')].find(x=>x.style.top===p.style.top);if(!q)return;const a=q.getBoundingClientRect(),b=p.getBoundingClientRect(),av=b.right-a.right-3;if(av>0&&b.width>av)p.style.transform='translateX(-100%) scaleX('+(av/b.width).toFixed(3)+')',p.style.transformOrigin='right center';});});});<\/script>`;
export function printInvoices(list, mode, head) {
  const co = store.setting('company'); const ps = store.setting('invoice_print');
  const n0 = v => v == null || v === '' ? '' : Math.round(+v).toLocaleString('en-US'); const n2 = v => v == null || v === '' ? '' : (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  if (mode === 'form') {
    // 同一份版面也記成「文字座標」（mm）：主機直接列印時，列印小幫手用印表機自己的解析度畫字，點陣印表機比轉成圖片清楚
    const pages = []; let cur = [];
    const f = (row, x, text, al, dy = 0) => {
      if (text === '' || text == null) return '';
      const c = String(al || '').split(' ');
      cur.push({ x: +(FORM_LEFT + (+ps.dx || 0) + x).toFixed(3), y: +(FORM_TOP + (+ps.dy || 0) + (row - 1) * ROW + dy).toFixed(3), t: String(text), a: c.includes('r') ? 'r' : c.includes('c') ? 'c' : 'l',
        ...(c.includes('nm') ? { before: 'q' + row } : c.includes('pr') ? { id: 'p' + row, after: 'q' + row } : c.includes('q') ? { id: 'q' + row } : {}) });
      return `<span class="f ${al || ''}" style="top:${((row - 1) * ROW + dy).toFixed(3)}mm;left:${x.toFixed(2)}mm">${esc(text)}</span>`;
    };
    const sheets = list.map(inv => {
      cur = []; pages.push(cur);
      let h = f(1, X.co, co.name || '') + f(2, X.co, co.addr || '') + f(3, X.co, `${co.phone ? '電話:' + co.phone + ' ' : ''}統編:${co.taxId || ''}`) + f(4, X.to, slash(inv.date)) + f(5, X.to, inv.name) + f(6, X.to, inv.buyer ? '買受人統編:' + inv.buyer : '') + f(8, X.item, '品名') + f(8, X.qty, '數量', 'c') + f(8, X.price, '單價', 'c') + f(8, X.amt, '金額', 'c');
      (inv.items || []).slice(0, FORM_LINES).map(it => !+it.qty && !+it.price && !+it.amount ? { ...it, qty: null, price: null } : it).forEach((it, k) => { const r = 9 + k; h += f(r, NAME_X, it.name, 'nm') + f(r, X.qty + R.qty, n0(it.qty), 'r q') + f(r, X.price + R.price, +it.price >= 1000 && Number.isInteger(+it.price) ? n0(it.price) : n2(it.price), 'r q pr') + f(r, X.amt + R.amt, it.qty != null && it.price != null ? n0(it.amount) : '', 'r'); });
      const td = TOT_DY + (+ps.tdy || 0); h += f(24, X.tot, n0(inv.untaxed), 'r', td) + f(25, X.tot, n0(inv.tax), 'r', td) + f(26, X.tot, n0(total(inv)), 'r', td);
      for (const o of cur) if (o.before && !cur.some(z => z.id === o.before)) { const p = 'p' + o.before.slice(1); if (cur.some(z => z.id === p)) o.before = p; else delete o.before; }   // 那一行沒有數量：品名改成不能蓋到單價
      return `<div class="sheet"><div class="frm" style="top:${FORM_TOP + (+ps.dy || 0)}mm;left:${FORM_LEFT + (+ps.dx || 0)}mm">${h}</div></div>`;
    }).join('') + INV_FIT;
    const pArgs = ['發票套印', `@page{size:3in 5.5in;margin:0}body{margin:0}.sheet{position:relative;width:76.2mm;height:139.4mm;page-break-after:always;overflow:hidden}.frm{position:absolute;width:64.2mm;color:#000;font:${INV_FONTS[ps.font]?.[1] || INV_FONTS.hei[1]}}.frm .f{position:absolute;white-space:nowrap;height:${ROW}mm;line-height:${ROW}mm}.frm .f.c{transform:translateX(-50%)}.frm .f.r{transform:translateX(-100%)}`, sheets, { tip: `把三聯式發票放進印表機，紙張選 3×5.5 吋、邊界「無」、縮放 100%。位置偏了可到「設定備份 → 發票套印」調整（目前位移 ${ps.dx || 0}, ${ps.dy || 0} mm）。` }];
    const pt = store.setting('invoice_print').printer || INV_PRINTER;
    hostPrintDialog({ dialogTitle: '發票套印', title: list.length > 1 ? `發票套印 ${list.length} 張` : `發票 ${list[0]?.no || ''}`, count: list.length, css: pArgs[1], body: pArgs[2], def: pt,
      printers: [{ name: '發票機', printer: INV_PRINTER }, ...(pt !== INV_PRINTER ? [{ name: '上次用的', printer: pt }] : [])],
      note: '先把三聯式發票放進發票機。位置偏了可到「設定備份 → 發票套印」調整。',
      onSave: p => store.saveSetting('invoice_print', { ...store.setting('invoice_print'), printer: p }),
      log: `發票套印 ${list.map(x => x.no).join('、').slice(0, 120)}`,
      extra: { texts: { w: 76.2, h: 139.7, row: ROW, font: ps.font === 'ming' ? 'PMingLiU' : 'Microsoft JhengHei', size: 11, bold: ps.font === 'heib', gap: 0.8, pages } },
      browser: () => printHTML(...pArgs) });
  } else {
    const rows = list.map(i => `<tr><td>${esc(slash(i.date))}</td><td>${esc(i.no)}</td><td>${esc(i.name)}</td><td>${esc(i.buyer || '')}</td><td class="n">${n0(i.untaxed)}</td><td class="n">${n0(i.tax)}</td><td class="n">${n0(total(i))}</td></tr>`).join('');
    const su = list.reduce((a, i) => a + (+i.untaxed || 0), 0), st = list.reduce((a, i) => a + (+i.tax || 0), 0);
    printHTML('發票明細', `@page{size:A4;margin:12mm}body{font-family:"Microsoft JhengHei",sans-serif;font-size:10pt;margin:0}h1{font-size:15pt;text-align:center}table{width:100%;border-collapse:collapse}th,td{border-bottom:.4pt solid #999;padding:1.2mm 1.5mm;text-align:left}th{border-top:1pt solid #000;border-bottom:1pt solid #000}td.n,th.n{text-align:right}tfoot td{font-weight:bold;border-top:1pt solid #000}`, `<h1>${esc(co.name || '')} 銷項發票明細 ${esc(head || ymLabel(ui.ym))}</h1><table><thead><tr><th>日期</th><th>發票號碼</th><th>買受人</th><th>統編</th><th class="n">銷售額</th><th class="n">稅額</th><th class="n">總計</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="4">合計 ${list.length} 張</td><td class="n">${n0(su)}</td><td class="n">${n0(st)}</td><td class="n">${n0(su + st)}</td></tr></tfoot></table>`, { tip: '按 Ctrl+P 列印，A4。' });
  }
}
// ---------- 進項發票 ----------
function drawPurch(el) {
  const q = qTerms(ui.pq);
  const list = store.list('purch_invoices').filter(p => (!ui.pPeriod || p.period === ui.pPeriod) && (!q.length || matchQ([p.no, p.name, p.note].join(' '), q))).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const su = list.reduce((a, p) => a + (+p.untaxed || 0), 0), st = list.reduce((a, p) => a + (+p.tax || 0), 0);
  el.innerHTML = `<div class="panel"><div class="tools">${ymBar(ui.pPeriod)}<input type="search" id="pvQ" placeholder="搜尋廠商、發票號碼" value="${esc(ui.pq)}"><span class="muted small">${list.length} 張・未稅 ${money(su)}・稅 ${money(st)}</span><span class="sp"></span><button class="btn sm pri" id="pvAdd">＋ 新增進項發票</button></div>
    <div class="tw" style="margin-top:10px"><table><thead><tr><th>期別</th><th>日期</th><th>廠商</th><th>發票號碼</th><th>類別</th><th class="n">未稅</th><th class="n">稅額</th><th class="n">總計</th><th></th></tr></thead><tbody>${list.map(p => `<tr class="row" data-id="${p.id}"><td>${esc(p.period || '')}</td><td class="nowrap">${esc(slash(p.date))}</td><td style="min-width:9em">${esc(p.name)}</td><td class="mono">${esc(p.no)}</td><td>${esc(p.kind || '')}</td><td class="n">${money(p.untaxed)}</td><td class="n">${money(p.tax)}</td><td class="n">${money(p.total ?? (+p.untaxed + +p.tax))}</td><td></td></tr>`).join('') || '<tr><td colspan="9"><div class="empty"><b>沒有進項發票</b></div></td></tr>'}</tbody></table></div></div>`;
  bindYm(el, ui.pPeriod, v => { ui.pPeriod = v; drawPurch(el); });
  onSearch($('#pvQ', el), v => { ui.pq = v; drawPurch(el); const i = $('#pvQ', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); });
  $('#pvAdd', el).addEventListener('click', () => editPurch(null));
  el.querySelectorAll('tr.row').forEach(tr => tr.addEventListener('click', () => editPurch(store.get('purch_invoices', tr.dataset.id))));
}
export function editPurch(p) {   // p 沒有 id＝預填新增（AI 助理辨識發票後用）
  const d = p || { period: thisMonth(), date: today(), name: '', no: '', untaxed: '', tax: '', kind: '進項', note: '' };
  modal({
    title: p?.id ? `進項發票 ${p.no}` : '新增進項發票', width: 560,
    body: `<div class="grid"><div class="f"><label for="pu-period">期別（申報月）</label><input type="month" id="pu-period" value="${esc(d.period)}"></div><div class="f"><label for="pu-date">發票日期</label><input type="date" id="pu-date" value="${esc(d.date)}"></div>
      <div class="f" style="grid-column:span 2"><label for="pu-name">廠商</label><div class="combo"><input id="pu-name" value="${esc(d.name)}"></div></div><div class="f"><label for="pu-no">發票號碼</label><input id="pu-no" class="mono" value="${esc(d.no)}"></div><div class="f"><label for="pu-kind">類別</label><select id="pu-kind">${['進項', '固定資產', '不可扣抵', '其他'].map(k => `<option ${k === d.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      <div class="f"><label for="pu-untaxed">未稅</label><input id="pu-untaxed" class="num" value="${d.untaxed !== '' ? money(d.untaxed) : ''}"></div><div class="f"><label for="pu-tax">稅額</label><input id="pu-tax" class="num" value="${d.tax !== '' ? money(d.tax) : ''}"></div><div class="f" style="grid-column:1/-1"><label for="pu-note">備註</label><input id="pu-note" value="${esc(d.note || '')}"></div></div>`,
    footer: `${p?.id ? '<button class="btn danger" id="pu-del">刪除</button>' : ''}<span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="pu-ok">儲存</button>`,
    onOpen(el, close) {
      let cid = d.cid;
      combo($('#pu-name', el), { items: () => suppliers().map(c => ({ id: c.id, label: c.name, sub: c.short || '', text: [c.code, c.name, c.short, ...(c.aliases || [])].join(' ') })), allowFree: true, onPick: it => { cid = it.id; } });
      $('#pu-untaxed', el).addEventListener('change', () => { const u = parseNum($('#pu-untaxed', el).value); if (u && !$('#pu-tax', el).value) $('#pu-tax', el).value = money(Math.round(u * 0.05)); });
      $('#pu-ok', el).onclick = async () => {
        const untaxed = parseNum($('#pu-untaxed', el).value) || 0, tax = parseNum($('#pu-tax', el).value) || 0;
        if (!$('#pu-name', el).value.trim()) return toast('請填廠商');
        await store.save('purch_invoices', d.id || uid('pi'), { ...d, id: undefined, cid, period: $('#pu-period', el).value, date: $('#pu-date', el).value, name: $('#pu-name', el).value.trim(), no: $('#pu-no', el).value.trim().toUpperCase(), kind: $('#pu-kind', el).value, untaxed, tax, total: untaxed + tax, note: $('#pu-note', el).value.trim() }); close(); toast('已儲存');
      };
      $('#pu-del', el)?.addEventListener('click', async () => { if (await confirm('刪除這張進項發票？', { danger: true, ok: '刪除' })) { await store.remove('purch_invoices', p.id); close(); } });
    },
  });
}
