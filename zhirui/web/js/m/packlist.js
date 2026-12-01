// 「包裝排程」（員工版 App、打包區平板共用）：看電腦版「包裝螺絲」排程（packs 集合）要包什麼。
//   螺絲包不會一次包完：每次包多少就「登記」一筆（logs：數量、時間、誰登記的），累計到排程數量就自動算完成。
//   新增、修改、刪除排程在電腦版「包裝螺絲」（modules/packs.js）；這裡只看、登記數量、把商品加到印標籤清單。
import { esc, today, daysLeft, slash, fmtQ, qTerms, matchQ, ls } from '../core/util.js';
import { store } from '../core/store.js';
import { calc, cshort } from '../core/calc.js';
import { addStaffLabel } from './staff.js';
import { adjustStock } from './stock.js';
import { packBom, packInfo, fyLabelData, packPo, fyIds, fyOnly, fyBad, fySent, lidSum, labelSync, undoPlan, undoText } from '../core/packbom.js';
import { uid } from '../core/util.js';
import { fyDoc, fyCount, rotatedDoc } from '../core/fylabel.js';
import { curPrinter } from './label.js';
export { packInfo };

const SOON = 3;
const ui = { tab: 'active', q: '', cust: '', sort: ls.get('zr.m.pksort', 'no') === 'due' ? 'due' : 'no', merge: ls.get('zr.m.pkmerge', '1') !== '0', open: new Set(), exp: new Set() };   // sort：no 照料號、due 照預交日期（這台裝置記住）；   // open：展開看登記紀錄的排程；exp：點開看內容的排程；cust：客戶篩選
const toast = msg => { const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600); };
const num = v => parseFloat(String(v ?? '').replace(/,/g, '')) || 0;
const isDone = o => !!(o.steps || {}).done;
const cn = o => o.cid ? cshort(o.cid) : (o.cust || '');
const g = o => o.gid ? store.get('goods', o.gid) : null;
const pname = o => g(o)?.name || o.prod || '';
const ckey = o => cn(o) || '（沒填客戶）';
/** 排序、顯示用的料號：客料號 → 我們的料號；沒有對到商品的排最後 */
const pno = o => { const x = g(o); return x ? String(x.spec || x.code || '') : '\uffff' + pname(o); };
const pnoTxt = o => { const x = g(o); return x ? String(x.spec || x.code || '') : ''; };
/** 已經包了多少（登記紀錄加總） */
export const packedQty = o => (o.logs || []).reduce((a, l) => a + num(l.qty), 0);
/** 登記時間顯示：11/28 14:05 */
export const logTime = l => { const d = new Date(l.at); return isNaN(d) ? esc(l.date || '') : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const nowIso = () => new Date().toISOString();
/** 加一筆登記；累計到排程數量就算完成 */
export function withLog(o, qty, who, id) {
  const logs = [...(o.logs || []), { id: id || uid('pl'), qty: +(+qty).toPrecision(10), at: nowIso(), date: today(), by: who || '' }];
  const steps = { ...(o.steps || {}), pack: true }; const need = num(o.qty);
  if (need > 0 && logs.reduce((a, l) => a + num(l.qty), 0) >= need) { steps.done = true; steps.doneAt = today(); steps.doneTime = nowIso(); }
  return { ...o, logs, steps };
}

/** 目前分頁（要包裝／已完成）的排程，還沒套客戶、關鍵字篩選 */
const tabList = () => store.list('packs').filter(o => (ui.tab === 'active') === !isDone(o));
function rows() {
  const all = tabList(); const q = qTerms(ui.q);
  const list = all.filter(o => (!ui.cust || ckey(o) === ui.cust) && (!q.length || matchQ([cn(o), o.cust, pname(o), g(o)?.code, g(o)?.alias, o.note].join(' '), q)));
  // 要包裝：照料號由小到大排（客料號優先，例如豐餘 AH1-00001；沒有客料號用我們的料號），同料號再照預交日期（2026-11-30 使用者要的）
  const byNo = (a, b) => pno(a).localeCompare(pno(b), 'zh-Hant', { numeric: true }), byDue = (a, b) => (a.due || '9').localeCompare(b.due || '9');
  if (ui.tab === 'active') list.sort((a, b) => (ui.sort === 'due' ? byDue(a, b) || byNo(a, b) : byNo(a, b) || byDue(a, b)) || (a.date || '').localeCompare(b.date || ''));
  else list.sort((a, b) => ((b.steps || {}).doneTime || (b.steps || {}).doneAt || '').localeCompare((a.steps || {}).doneTime || (a.steps || {}).doneAt || ''));
  return ui.tab === 'active' ? list : list.slice(0, 40);
}
function listHtml(list) {
  const C = calc();
  const one = o => {
    const st = o.steps || {}; const dl = o.due ? daysLeft(o.due) : null; const need = num(o.qty); const got = packedQty(o); const left = Math.max(0, +(need - got).toPrecision(10));
    const tag = st.done ? `<span class="pktag ok">${st.doneAt ? esc(slash(st.doneAt).slice(5)) + ' ' : ''}完成</span>` : dl === null ? '' : dl < 0 ? `<span class="pktag late">逾期 ${-dl} 天</span>` : dl <= SOON ? `<span class="pktag soon">${dl === 0 ? '今天要交' : dl + ' 天後'}</span>` : '';
    const sq = o.gid ? Object.values(C.stock[o.gid] || {}).reduce((a, b) => a + b, 0) : null;
    const pct = need > 0 ? Math.min(100, Math.round(got / need * 100)) : 0; const logs = o.logs || []; const todayQ = logs.filter(l => l.date === today()).reduce((a, l) => a + num(l.qty), 0);
    const u = esc(o.unit || '');
    const ex = ui.exp.has(o.id);
    const head = `<button type="button" class="pkhead" data-a="exp" aria-expanded="${ex}"><span class="pkhd-d"><b>${o.due ? esc(slash(o.due).slice(5)) : '—'}</b>${tag}</span><span class="pkhd-n">${esc(pname(o))}${pnoTxt(o) ? `<small>${esc(pnoTxt(o))}${fySent([o.id]).length ? '・<b>已送標籤</b>' : ''}</small>` : ''}</span><span class="pkhd-q"><b>${esc(need ? fmtQ(need) : o.qty || '')}</b> ${u}${got > 0 && !st.done ? `<small>已包 ${fmtQ(got)}</small>` : ''}</span><span class="pkhd-c" aria-hidden="true">${ex ? '▴' : '▾'}</span></button>`;
    // 每一筆右邊都有「完成」勾選：不用展開就能勾（會問一次，把還沒登記的數量補登成今天包完）
    const chk = `<button type="button" class="pkchk ${st.done ? 'on' : ''}" data-a="${st.done ? 'undo' : 'done'}" aria-label="${st.done ? '取消完成' : '包裝完成'}"><b>${st.done ? '☑' : '☐'}</b><small>完成</small></button>`;
    if (!ex) return `<div class="card pkcard pkshut ${st.done ? 'done' : got > 0 || st.pack ? 'doing' : ''}" data-id="${esc(o.id)}">${head}${chk}</div>`;
    return `<div class="card pkcard pkopen ${st.done ? 'done' : got > 0 || st.pack ? 'doing' : ''}" data-id="${esc(o.id)}">${head}${chk}
      <div class="pkmain">${o.gid ? `<button type="button" class="pkname" data-a="bom">${esc(pname(o))}<i>${(g(o)?.bom || []).length ? `配方 ${g(o).bom.length} 種 ›` : '看配方 ›'}</i></button>` : `<b>${esc(pname(o))}</b>`}<small>${esc(g(o)?.code || '')}${cn(o) ? `${g(o)?.code ? '・' : ''}客戶 ${esc(cn(o))}` : ''}</small>
        <div class="pkqty"><b>${esc(need ? fmtQ(need) : o.qty || '')}</b> ${u}${sq === null ? '' : `<button type="button" class="pkstk ${!st.done && left > 0 && sq < left ? 'bad' : ''}" data-a="stk" aria-label="調整庫存">庫存 ${fmtQ(sq)}${!st.done && left > 0 && sq < left ? '（不夠）' : ''} ›</button>`}</div>
        ${o.note ? `<div class="pknote">${esc(o.note)}</div>` : ''}
        ${o.gid && !st.done ? packBox(packInfo(o), u, 1) : ''}</div>
      <div class="pkprog"><div class="pkbarr"><i style="width:${pct}%"></i></div>
        <div class="pkpt"><span>已包 <b>${fmtQ(got)}</b>${need ? `／${fmtQ(need)}` : ''} ${u}${todayQ ? `（今天 ${fmtQ(todayQ)}）` : ''}</span>${st.done ? '' : `<span>還剩 <b>${fmtQ(left)}</b></span>`}${logs.length ? `<button type="button" class="link" data-a="logs">${ui.open.has(o.id) ? '收起紀錄' : `紀錄 ${logs.length} 筆`}</button>` : ''}</div>
        ${ui.open.has(o.id) && logs.length ? `<div class="pklogs">${logRows(o, u)}</div>` : ''}</div>
      ${st.done ? '' : `<div class="pkadd"><input data-n inputmode="decimal" enterkeyhint="done" placeholder="這次包好幾${u || '個'}" aria-label="這次包好的數量"><button type="button" class="pkb go" data-a="add">登記</button></div>`}
      <div class="pkact">${st.done ? '<button type="button" class="pkb" data-a="undo">取消完成</button>' : `<button type="button" class="pkb" data-a="done">剩下的全部完成</button>`}${o.gid ? '<button type="button" class="pkb" data-a="lbl">🏷 印標籤</button>' : ''}${o.gid && isFy(o) ? fyBtn([o.id]) : ''}</div></div>`;
  };
  // 同一個客戶、同一個商品有好幾筆（例如豐餘同料號不同採購單）：合成一張卡，可以一起打包、一起完成、一起印標籤（上面的「同商品合併」可以關掉）
  const grp = new Map(); if (ui.merge && ui.tab === 'active') for (const o of list) if (o.gid) { const k = o.gid + '|' + (o.cid || o.cust || ''); (grp.get(k) || grp.set(k, []).get(k)).push(o); }
  const seen = new Set();
  return list.map(o => {
    const k = o.gid ? o.gid + '|' + (o.cid || o.cust || '') : ''; const mem = k ? grp.get(k) : null;
    if (!mem || mem.length < 2) return one(o);
    if (seen.has(k)) return ''; seen.add(k);
    return groupCard(k, mem, C);
  }).join('') || `<div class="card ph"><b>${ui.q.trim() ? '找不到符合的排程' : ui.tab === 'active' ? '目前沒有要包裝的排程' : '還沒有完成的排程'}</b><span class="muted">排程在電腦版「包裝螺絲」新增。</span></div>`;
}

/** 登記紀錄一列一筆：時間、數量、誰登記的；可以改數量、刪除（對應的豐餘標籤跟著動） */
const logRows = (o, u, extra) => (o.logs || []).map((l, i) => `<div><span>${logTime(l)}</span><b>${fmtQ(num(l.qty))} ${u}</b><span class="muted">${esc([l.by, extra].filter(Boolean).join('・'))}</span><button type="button" class="link ed" data-a="edlog" data-mid="${esc(o.id)}" data-li="${i}" aria-label="修改這筆紀錄的數量">改</button><button type="button" class="link" data-a="dellog" data-mid="${esc(o.id)}" data-li="${i}" aria-label="刪除這筆紀錄">×</button></div>`).join('');
const noId = ({ id, ...r }) => r;
const pad2 = n => String(n).padStart(2, '0');
/** 超過訂單量的警告文字 */
const overMsg = (need, got, v, u) => `超過訂單量！\n訂單 ${fmtQ(need)} ${u}，已經登記 ${fmtQ(got)}，這次 ${fmtQ(v)} → 合計 ${fmtQ(+(got + v).toPrecision(10))}，多了 ${fmtQ(+(got + v - need).toPrecision(10))} ${u}。\n\n真的多包了才按「確定」。\n如果是重複登記，按「取消」，到下面的「紀錄」把多的那筆刪掉。`;
/** 登記的時候：這幾筆排程已經送出去、還沒對到登記的豐餘標籤，記到這次登記上（之後刪除、修改這筆登記，標籤跟著動） */
const linkOps = (ids, lid) => fySent(ids).filter(x => !x.lid && fyOnly(x, ids)).map(x => ({ col: 'labels', id: x.id, data: noId({ ...x, lid }) }));
/** 改了登記紀錄以後，完成狀態照數量重算：夠了算完成，不夠就退回要包裝 */
function fixDone(d) {
  const need = num(d.qty), got = packedQty(d); const steps = { ...(d.steps || {}) };
  if (need > 0 && got >= need) { if (!steps.done) { steps.done = true; steps.doneAt = today(); steps.doneTime = nowIso(); } steps.pack = true; }
  else if (steps.done) { steps.done = false; delete steps.doneAt; delete steps.doneTime; }
  return { ...d, steps };
}
/** 豐餘的排程登記／完成以前：標籤還沒印就先提醒（已經印了就不提醒）。回傳 true＝使用者要先去印，這次不登記 */
function needPrint(mem) {
  if (!mem.length || !isFy(mem[0])) return false; const ids = mem.map(o => o.id); const L = fySent(ids); const un = L.filter(x => !x.printedAt);
  if (L.length && !un.length) return false;   // 都印過了
  const msg = L.length ? `豐餘標籤還沒印（佇列裡 ${un.length} 筆還沒印）！\n請先印標籤，再登記包好。` : '豐餘標籤還沒送、還沒印！\n請先按「送到豐餘標籤」把標籤印出來，再登記包好。';
  if (window.confirm(`${msg}\n\n按「取消」＝先回去印標籤（建議）\n按「確定」＝不印，直接登記`)) return false;
  if (L.length) fySheet(ids); else toast('先按下面的「送到豐餘標籤」，再按「🖨 豐餘標籤」列印');
  return true;
}
/** 包裝排程送出去、還在佇列裡的豐餘標籤（全部） */
const fyQueue = () => store.list('labels').filter(x => x.type === 'fy' && fyIds(x).length);
/** 包裝資料那一塊：單重、一包幾支、幾包、尾數（都是預設值，點進去可以改），下面一顆「登記這次」。n：合併幾筆 */
function packBox(P, u, n) {
  const pu = !u || /^pcs$/i.test(u) ? '支' : u; const has = P.pack > 0; const rest = +(P.left - P.total).toPrecision(10);
  return `<div class="pkpack"><label>單重 g／${pu}<input data-pf="wt" inputmode="decimal" enterkeyhint="done" value="${esc(P.wt)}" placeholder="沒有單重" aria-label="單重"></label><label>一包幾${pu}<input data-pf="pack" inputmode="decimal" enterkeyhint="done" value="${esc(P.pack)}" placeholder="例如 3000" aria-label="一包幾支"></label><label>幾包<input data-pf="bags" inputmode="numeric" enterkeyhint="done" value="${esc(has ? P.bags : '')}" placeholder="${has ? '0' : '先填一包幾支'}" ${has ? '' : 'disabled'} aria-label="這次包幾包"></label><label>尾數<input data-pf="tail" inputmode="decimal" enterkeyhint="done" value="${esc(has ? P.tail : '')}" placeholder="${has ? '0' : '—'}" ${has ? '' : 'disabled'} aria-label="尾數"></label>
    <div class="pkpk-s">${has ? `${n > 1 ? `${n} 筆一起包，` : ''}這次 <b>${fmtQ(P.bags)}</b> 包 × ${fmtQ(P.pack)}${+P.tail ? ` ＋ 尾數 <b>${fmtQ(+P.tail)}</b>` : ''} ＝ <b>${fmtQ(P.total)}</b>${P.wt ? `・每包約 ${fmtQ(+(P.pack * P.wt / 1000).toPrecision(4))} kg` : ''}${rest > 0 ? `<span>還沒包的 ${fmtQ(P.left)}，這次包完還剩 <b>${fmtQ(rest)}</b></span>` : rest < 0 ? `<em>比還沒包的 ${fmtQ(P.left)} 多 ${fmtQ(-rest)}</em>` : ''}` : '單重、一包幾支是預設值，不一樣就點進去改；幾包、尾數會自動算，今天只包一部分就改成這次的包數。'}</div>
    ${has && P.total > 0 ? `<button type="button" class="pkb go pkreg" data-a="reg">登記這次包好 ${fmtQ(P.total)}</button>` : ''}</div>`;
}
/** 同商品合併的那幾筆（給按鈕用）：key＝商品｜客戶 */
const byDue = (a, b) => (a.due || '9').localeCompare(b.due || '9') || (a.date || '').localeCompare(b.date || '');
const groupOf = k => store.list('packs').filter(o => !isDone(o) && o.gid && o.gid + '|' + (o.cid || o.cust || '') === k).sort(byDue);
const isFy = o => /豐餘/.test(cn(o) + (o.cust || '')) || (!o.cid && !o.cust && /^AH\d/i.test(String(g(o)?.spec || '')));   // 客戶是豐餘；或沒填客戶但客料號是豐餘的 AH 開頭
const fyBtn = ids => {
  const L = fySent(ids); const send = `<button type="button" class="pkb" data-a="fy">${L.length ? '再送一筆' : '送到豐餘標籤'}</button>`; if (!L.length) return send;
  const ok = L.filter(x => !fyBad(x)), un = ok.filter(x => !x.printedAt), bad = L.length - ok.length;
  return `<button type="button" class="pkb go" data-a="fyq">🖨 豐餘標籤 ${L.length} 筆 ›<small style="display:block;font-size:12px;font-weight:400">${un.length ? `還沒印 ${fyCount(un)} 張` : ok.length ? `印過了 ${fyCount(ok)} 張` : ''}${bad ? `${ok.length ? '・' : ''}${bad} 筆資料不完整` : ''}</small></button>${send}`;
};
const groupVirt = mem => ({ ...mem[0], qty: String(mem.reduce((a, o) => a + num(o.qty), 0)), tail: mem[0].gtail, bags: mem[0].gbags, logs: mem.flatMap(o => o.logs || []) });   // 合計當成一筆來算（單重、一包幾支用第一筆的，尾數用合併後的）
function groupCard(k, mem0, C) {
  const mem = mem0.slice().sort(byDue); const first = mem[0]; const po1 = packPo(mem.find(o => packPo(o)) || first); const V = groupVirt(mem); const u = esc(first.unit || '');
  const need = num(V.qty), got = mem.reduce((a, o) => a + packedQty(o), 0), left = Math.max(0, +(need - got).toPrecision(10));
  const dl = first.due ? daysLeft(first.due) : null; const tag = dl === null ? '' : dl < 0 ? `<span class="pktag late">逾期 ${-dl} 天</span>` : dl <= SOON ? `<span class="pktag soon">${dl === 0 ? '今天要交' : dl + ' 天後'}</span>` : '';
  const ex = ui.exp.has('g:' + k); const sq = Object.values(C.stock[first.gid] || {}).reduce((a, b) => a + b, 0);
  const head = `<button type="button" class="pkhead" data-a="gexp" aria-expanded="${ex}"><span class="pkhd-d"><b>${first.due ? esc(slash(first.due).slice(5)) : '—'}</b>${tag}</span><span class="pkhd-n">${esc(pname(first))}<small>${esc(pnoTxt(first))}・<b>${mem.length} 筆合併</b>${po1 ? `・採購單 ${esc(po1)}` : ''}${fySent(mem.map(o => o.id)).length ? '・<b>已送標籤</b>' : ''}</small></span><span class="pkhd-q"><b>${fmtQ(need)}</b> ${u}${got > 0 ? `<small>已包 ${fmtQ(got)}</small>` : ''}</span><span class="pkhd-c" aria-hidden="true">${ex ? '▴' : '▾'}</span></button>`;
  const chk = `<button type="button" class="pkchk" data-a="gdone" aria-label="這幾筆全部包裝完成"><b>☐</b><small>全部完成</small></button>`;
  const cls = `card pkcard pkgc ${ex ? 'pkopen' : 'pkshut'} ${got > 0 || mem.some(o => (o.steps || {}).pack) ? 'doing' : ''}`;
  if (!ex) return `<div class="${cls}" data-id="${esc(first.id)}" data-gk="${esc(k)}">${head}${chk}</div>`;
  const P = packInfo(V); const pu = !u || /^pcs$/i.test(u) ? '支' : u; const gg = g(first);
  return `<div class="${cls}" data-id="${esc(first.id)}" data-gk="${esc(k)}">${head}${chk}
    <div class="pkmain"><button type="button" class="pkname" data-a="bom">${esc(pname(first))}<i>${(gg?.bom || []).length ? `配方 ${gg.bom.length} 種 ›` : '看配方 ›'}</i></button><small>${esc(gg?.code || '')}${cn(first) ? `・客戶 ${esc(cn(first))}` : ''}</small>
      <div class="pkqty">合計 <b>${fmtQ(need)}</b> ${u}<button type="button" class="pkstk ${left > 0 && sq < left ? 'bad' : ''}" data-a="stk" aria-label="調整庫存">庫存 ${fmtQ(sq)}${left > 0 && sq < left ? '（不夠）' : ''} ›</button></div>
      ${packBox(P, u, mem.length)}</div>
    <div class="pkmems">${mem.map(o => { const q = num(o.qty), gq = packedQty(o); const d2 = o.due ? daysLeft(o.due) : null; return `<div class="pkmem"><span class="pkm-d ${d2 !== null && d2 < 0 ? 'late' : ''}">${o.due ? esc(slash(o.due).slice(5)) : '—'}</span><span class="pkm-n">${esc(o.note || '')}</span><b>${fmtQ(q)}</b><small>${gq > 0 ? `已包 ${fmtQ(gq)}` : ''}</small><button type="button" class="pkchk sm" data-a="mdone" data-mid="${esc(o.id)}" aria-label="這一筆完成"><b>☐</b><small>完成</small></button></div>`; }).join('')}</div>
    ${mem.some(o => (o.logs || []).length) ? `<div class="pkprog"><div class="pkpt"><span>已包 <b>${fmtQ(got)}</b>／${fmtQ(need)} ${u}</span><span>還剩 <b>${fmtQ(left)}</b></span><button type="button" class="link" data-a="glogs">${ui.open.has('g:' + k) ? '收起紀錄' : `紀錄 ${mem.reduce((a, o) => a + (o.logs || []).length, 0)} 筆`}</button></div>${ui.open.has('g:' + k) ? `<div class="pklogs">${mem.map(o => logRows(o, u, packPo(o) ? '採購單 ' + packPo(o) : '')).join('')}</div>` : ''}</div>` : ''}
    <div class="pkact"><button type="button" class="pkb" data-a="gdone">這 ${mem.length} 筆全部完成</button><button type="button" class="pkb" data-a="lbl">🏷 印標籤</button>${isFy(first) ? fyBtn(mem.map(o => o.id)) : ''}</div>
    ${isFy(first) ? `<div class="note" style="grid-column:1/-1;text-align:left;margin:0">送到豐餘標籤：${mem.length} 筆合成一筆，數量用這次要包的，採購單號用預交日期最早的${po1 ? `（${esc(po1)}）` : ''}。送出後可以直接在這台印，電腦版「標籤列印 › 豐餘標籤」也看得到。</div>` : ''}</div>`;
}
let BACK = '';
export function packPage(view, opt = {}) {
  if (opt.back !== undefined) BACK = opt.back;
  const all = store.list('packs'); const act = all.filter(o => !isDone(o)); const t = today();
  const late = act.filter(o => o.due && o.due < t).length, soon = act.filter(o => o.due && o.due >= t && daysLeft(o.due) <= SOON).length;
  const y = window.scrollY;
  const tl = tabList(); const cc = {}; for (const o of tl) cc[ckey(o)] = (cc[ckey(o)] || 0) + 1;
  if (ui.cust && !cc[ui.cust]) ui.cust = '';   // 那家客戶的排程都包完了：回到全部
  const custs = Object.entries(cc).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  view.innerHTML = `${BACK ? `<div class="hd bk"><a class="back" href="${BACK}">‹ ${BACK === '#home' ? '首頁' : '返回'}</a></div><div class="hd"><h1>包裝排程</h1></div>` : ''}<div class="pkbar"><div class="chips seg" style="margin:0"><button class="chip ${ui.tab === 'active' ? 'on' : ''}" data-t="active">要包裝 ${act.length}</button><button class="chip ${ui.tab === 'done' ? 'on' : ''}" data-t="done">已完成</button></div>
      <input id="pkq" type="search" placeholder="打字找商品、客戶" value="${esc(ui.q)}" autocomplete="off" enterkeyhint="search" aria-label="搜尋排程">
      ${ui.tab === 'active' ? `<div class="chips seg pksort" style="margin:0" role="group" aria-label="排序"><button class="chip ${ui.sort === 'no' ? 'on' : ''}" data-s="no">照料號</button><button class="chip ${ui.sort === 'due' ? 'on' : ''}" data-s="due">照日期</button></div>` : ''}
      ${ui.tab === 'active' ? `<button type="button" class="chip ${ui.merge ? 'on' : ''}" id="pkmg" title="同一個客戶、同一個商品的排程合成一張卡">同商品合併：${ui.merge ? '開' : '關'}</button>` : ''}
      ${fyQueue().length ? `<button type="button" class="chip" id="pkfq">豐餘標籤佇列 ${fyQueue().length}</button>` : ''}
      <span class="pksum">${late ? `<b class="late">逾期 ${late}</b>` : ''}${soon ? `<b>${SOON} 天內 ${soon}</b>` : ''}</span></div>
    ${custs.length > 1 || ui.cust ? `<div class="chips pkcust"><button class="chip ${ui.cust ? '' : 'on'}" data-c="">全部客戶 ${tl.length}</button>${custs.map(([c, n]) => `<button class="chip ${ui.cust === c ? 'on' : ''}" data-c="${esc(c)}">${esc(c)} ${n}</button>`).join('')}</div>` : ''}
    <div id="pkl" class="pklist">${listHtml(rows())}</div>`;
  window.scrollTo(0, y);
  const $ = q => view.querySelector(q); const redraw = () => packPage(view);
  view.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { ui.tab = b.dataset.t; ui.cust = ''; window.scrollTo(0, 0); redraw(); });
  $('#pkfq')?.addEventListener('click', () => fySheet(null));
  window.onzrpk && window.removeEventListener('zr-pk-redraw', window.onzrpk); window.onzrpk = () => { if (view.isConnected && view.querySelector('#pkl')) packPage(view); }; window.addEventListener('zr-pk-redraw', window.onzrpk);
  fyReconcile();
  $('#pkmg')?.addEventListener('click', () => { ui.merge = !ui.merge; ls.set('zr.m.pkmerge', ui.merge ? '1' : '0'); redraw(); });
  view.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { ui.sort = b.dataset.s; ls.set('zr.m.pksort', ui.sort); window.scrollTo(0, 0); redraw(); });
  view.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { ui.cust = b.dataset.c; window.scrollTo(0, 0); redraw(); });
  let tm = 0; $('#pkq').oninput = ev => { ui.q = ev.target.value; clearTimeout(tm); tm = setTimeout(() => { $('#pkl').innerHTML = listHtml(rows()); }, 200); };
  $('#pkq').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } };
  const save = async (o, data, okMsg) => {
    const d = { ...data }; delete d.id;
    try { await store.save('packs', o.id, d); if (okMsg) toast(okMsg); } catch (e) { toast(/不認識/.test(e.message || '') ? '存不進去：伺服器還是舊版，請管理者重新啟動伺服器' : '儲存失敗：' + (e.message || e)); }
    redraw();
  };
  const act1 = async (b, a) => {
    const card = b.closest('[data-id]'); const gk = card.dataset.gk || '';
    if (a === 'glogs') { ui.open.has('g:' + gk) ? ui.open.delete('g:' + gk) : ui.open.add('g:' + gk); redraw(); return; }
    if (a === 'fyq') { const ids = (gk ? groupOf(gk) : [store.get('packs', card.dataset.id)].filter(Boolean)).map(o => o.id); if (ids.length) fySheet(ids); return; }
    if (a === 'gexp') { ui.exp.has('g:' + gk) ? ui.exp.delete('g:' + gk) : ui.exp.add('g:' + gk); redraw(); return; }
    if (a === 'gdone') {
      const mem = groupOf(gk); if (!mem.length) return; if (needPrint(mem)) return; const who0 = store.user?.name || ''; const tot = mem.reduce((x, o) => x + num(o.qty), 0); const lf = mem.reduce((x, o) => x + Math.max(0, num(o.qty) - packedQty(o)), 0);
      if (!window.confirm(`「${pname(mem[0])}」${mem.length} 筆、合計 ${fmtQ(tot)} ${mem[0].unit || ''} 都包完了嗎？\n${lf > 0 ? `還沒登記的 ${fmtQ(+lf.toPrecision(10))} 會補登成今天包完，` : ''}這 ${mem.length} 筆都算完成。`)) return;
      const L0 = uid('pl'); const ops = mem.map(o => { const l = Math.max(0, +(num(o.qty) - packedQty(o)).toPrecision(10)); const out = l > 0 ? withLog(o, l, who0, L0) : { ...o, steps: { ...(o.steps || {}) } }; out.steps = { ...out.steps, pack: true, done: true, doneAt: today(), doneTime: nowIso() }; const { id, ...d } = out; return { col: 'packs', id: o.id, data: d }; });
      if (lf > 0) ops.push(...linkOps(mem.map(o => o.id), L0));
      try { await store.batch(ops); toast(`${mem.length} 筆已完成，移到「已完成」`); } catch (e) { toast('儲存失敗：' + (e.message || e)); }
      ui.exp.delete('g:' + gk); redraw(); return;
    }
    if (a === 'fy') {   // 送到豐餘標籤佇列（平板可以直接印；電腦版「標籤列印 › 豐餘標籤」也看得到）
      const mem = gk ? groupOf(gk) : [store.get('packs', card.dataset.id)].filter(Boolean); if (!mem.length) return; const ids = mem.map(o => o.id);
      let d = fyLabelData(mem); if (!d) { toast('這筆沒有對到商品，不能送豐餘標籤'); return; }
      if (!(+d.qty > 0)) {   // 都登記完了才送（這次要包的是 0）：用最後一次登記的數量，並記到那次登記上
        const last = mem.flatMap(o => o.logs || []).sort((x, y) => String(x.at).localeCompare(String(y.at))).pop();
        if (!last) { toast('數量是 0，先填幾包、尾數再送'); return; }
        d = { ...d, qty: String(Math.round(last.id ? lidSum(last.id) : num(last.qty))), ...(last.id ? { lid: last.id } : {}) };
      }
      const had = fySent(ids); const old = had.find(x => !x.printedAt && fyOnly(x, ids) && fyIds(x).length === ids.length && (x.lid || '') === (d.lid || ''));
      const miss = fyBad(d);
      if (!window.confirm(`送到豐餘標籤？\n${d.name}\n料號 ${d.pn || '（沒有客料號）'}・採購單 ${d.po || '（沒有）'}\n數量 ${fmtQ(+d.qty)}${d.pack ? `・一包 ${fmtQ(+d.pack)}` : ''}${d.wt ? `・單重 ${d.wt} g` : ''}${miss ? `\n\n注意：${miss}，這樣印不出來，請先在上面填好。` : ''}${old ? '\n\n佇列裡還沒印的那一筆會換成這次的數量（不會多一筆）。' : had.length ? '\n\n之前送的已經印過了，這次會再加一筆。' : ''}`)) return;
      b.disabled = true;
      try { await store.save('labels', old ? old.id : uid('L'), d); store.log('標籤', `包裝排程送豐餘標籤：${d.name} ${d.qty}（採購單 ${d.po || '—'}${mem.length > 1 ? `，${mem.length} 筆合併` : ''}）`); toast('已送到豐餘標籤，按「🖨 豐餘標籤」看清單、列印'); } catch (e) { toast('送出失敗：' + (e.message || e)); }
      redraw(); return;
    }
    if (a === 'reg') {   // 照上面的「幾包 × 一包幾支 ＋ 尾數」登記這次包好的數量；合併卡照預交日期早的先扣，扣滿的那張就完成
      const mem = gk ? groupOf(gk) : [store.get('packs', card.dataset.id)].filter(Boolean); if (!mem.length) return;
      const P = packInfo(gk ? groupVirt(mem) : mem[0]); const amt = P.total; const u0 = mem[0].unit || ''; const who0 = store.user?.name || '';
      if (!(amt > 0)) { toast('這次的數量是 0，先填幾包、尾數'); return; }
      if (needPrint(mem)) return;
      if (P.need > 0 && amt > P.left && !window.confirm(overMsg(P.need, P.got, amt, u0))) return;
      if (!window.confirm(`登記這次包好 ${fmtQ(amt)} ${u0}？\n${fmtQ(P.bags)} 包 × ${fmtQ(P.pack)}${+P.tail ? ` ＋ 尾數 ${fmtQ(+P.tail)}` : ''}${mem.length > 1 ? `\n${mem.length} 張採購單照預交日期早的先扣。` : ''}`)) return;
      b.disabled = true; let rem = amt; const ops = []; const L0 = uid('pl');
      mem.forEach((o, i) => {
        const l = Math.max(0, +(num(o.qty) - packedQty(o)).toPrecision(10)); const take = i === mem.length - 1 ? rem : Math.min(l, rem); rem = +(rem - take).toPrecision(10);
        const out = take > 0 ? withLog(o, take, who0, L0) : { ...o }; delete out.bags; delete out.tail; delete out.gbags; delete out.gtail;   // 登記完：包數、尾數回到自動（照剩下的算）
        const { id, ...d } = out; ops.push({ col: 'packs', id: o.id, data: d });
      });
      ops.push(...linkOps(mem.map(o => o.id), L0));
      try { await store.batch(ops); toast(`已登記 ${fmtQ(amt)} ${u0}`); } catch (e) { toast('儲存失敗：' + (e.message || e)); }
      redraw(); return;
    }
    if (a === 'mdone') a = 'done';
    const o = store.get('packs', b.dataset.mid || card.dataset.id); if (!o) return;
    if (a === 'bom' && gk) return bomSheet(groupVirt(groupOf(gk)));
    const need = num(o.qty), got = packedQty(o), left = Math.max(0, +(need - got).toPrecision(10)); const u = o.unit || ''; const who = store.user?.name || '';
    if (a === 'lbl') { addStaffLabel(o.gid); toast('已加到「印標籤」清單'); return; }
    if (a === 'bom') return bomSheet(o);
    if (a === 'stk') { const gg = g(o); if (gg) adjustStock(gg, redraw); return; }
    if (a === 'exp') { ui.exp.has(o.id) ? ui.exp.delete(o.id) : ui.exp.add(o.id); redraw(); return; }
    if (a === 'logs') { ui.open.has(o.id) ? ui.open.delete(o.id) : ui.open.add(o.id); redraw(); return; }
    const saveOps = async (ops, okMsg) => { try { await store.batch(ops); if (okMsg) toast(okMsg); } catch (e) { toast(/不認識/.test(e.message || '') ? '存不進去：伺服器還是舊版，請管理者重新啟動伺服器' : '儲存失敗：' + (e.message || e)); } redraw(); };
    if (a === 'add') {
      const inp = card.querySelector('[data-n]'); const v = num(inp.value);
      if (!(v > 0)) { toast('先填這次包好的數量'); inp.focus(); return; }
      if (needPrint([o])) return;
      if (need > 0 && v > left && !window.confirm(overMsg(need, got, v, u))) return;
      const L0 = uid('pl'); const out = withLog(o, v, who, L0); b.disabled = true;
      return saveOps([{ col: 'packs', id: o.id, data: noId(out) }, ...linkOps([o.id], L0)], out.steps.done && !isDone(o) ? `已登記 ${fmtQ(v)} ${u}，這筆包完了` : `已登記 ${fmtQ(v)} ${u}`);
    }
    if (a === 'done') {
      if (needPrint([o])) return;
      if (!window.confirm(left > 0 ? `「${pname(o)}」還剩 ${fmtQ(left)} ${u}，都包完了嗎？\n會登記一筆 ${fmtQ(left)} ${u}，並算完成。` : `「${pname(o)}」算完成嗎？`)) return;
      const L0 = uid('pl'); const out = left > 0 ? withLog(o, left, who, L0) : { ...o, steps: { ...(o.steps || {}) } };
      out.steps = { ...out.steps, pack: true, done: true, doneAt: today(), doneTime: nowIso() };
      return saveOps([{ col: 'packs', id: o.id, data: noId(out) }, ...(left > 0 ? linkOps([o.id], L0) : [])], '已完成，移到「已完成」');
    }
    if (a === 'undo') {   // 退回要包裝：登記紀錄一起撤回、標籤佇列一起清（不然重新登記會新舊疊加）
      const P = undoPlan(o); if (!window.confirm(undoText(pname(o), P, u))) return;
      b.disabled = true; store.log('包裝', `退回要包裝：${pname(o)}（撤回登記 ${P.logsN} 筆 ${fmtQ(P.got)}，刪標籤 ${P.mineN} 筆${P.prN ? `，已印 ${P.prN} 張作廢` : ''}）`);
      return saveOps(P.ops, P.prN || P.sharedPr ? `已退回要包裝。已印的 ${P.prN + P.sharedPr} 張標籤請撕掉作廢` : '已退回要包裝，登記紀錄已撤回');
    }
    if (a === 'dellog' || a === 'edlog') {
      const i = +b.dataset.li; const l = (o.logs || [])[i]; if (!l) return; const old = num(l.qty); const mineLog = (p, k) => p.id === o.id && k === i; let v = 0;
      if (a === 'edlog') {
        const r = window.prompt(`這筆登記改成多少 ${u}？（原本 ${fmtQ(old)}）`, String(old)); if (r === null) return; v = num(r);
        if (!(v > 0)) { toast('請填大於 0 的數字；要拿掉這筆請按 ×'); return; } if (v === old) return;
        if (need > 0 && got - old + v > need && !window.confirm(overMsg(need, +(got - old).toPrecision(10), v, u))) return;
      }
      const S = labelSync(l.id, l.id ? lidSum(l.id, mineLog) + v : 0);
      const lbl = S.n ? (S.ops.some(x => !x.delete) ? `\n對應的豐餘標籤 ${S.n} 筆數量會跟著改${S.prN ? `；已印的 ${S.prN} 張數量不對了，請撕掉重印` : ''}。` : `\n對應的豐餘標籤 ${S.n} 筆會從佇列刪掉${S.prN ? `；已印的 ${S.prN} 張請撕掉作廢` : ''}。`) : '';
      if (a === 'dellog' ? !window.confirm(`刪除這筆紀錄？\n${logTime(l)}　${fmtQ(old)} ${u}　${l.by || ''}\n已包數量會變成 ${fmtQ(+(got - old).toPrecision(10))} ${u}。${lbl}`) : (lbl && !window.confirm(`改成 ${fmtQ(v)} ${u}。${lbl}`))) return;
      const d = fixDone({ ...o, logs: a === 'dellog' ? o.logs.filter((_, k) => k !== i) : o.logs.map((x, k) => k === i ? { ...x, qty: v, editAt: nowIso(), editBy: who } : x) });
      const moved = isDone(d) !== isDone(o) ? (isDone(d) ? '，數量夠了，算完成' : '，數量不夠了，退回要包裝') : '';
      store.log('包裝', `${a === 'dellog' ? '刪除' : '修改'}登記：${pname(o)} ${fmtQ(old)}${a === 'edlog' ? ` → ${fmtQ(v)}` : ''}`);
      return saveOps([{ col: 'packs', id: o.id, data: noId(d) }, ...S.ops], (a === 'dellog' ? '已刪除這筆紀錄' : `已改成 ${fmtQ(v)} ${u}`) + moved + (S.prN ? `。已印的 ${S.prN} 張標籤請撕掉` : ''));
    }
  };
  $('#pkl').addEventListener('click', ev => { const b = ev.target.closest('[data-a]'); if (b) act1(b, b.dataset.a); });
  // 包裝資料（單重、一包幾支、尾數）：點進去整格選起來，改了就存在這筆排程上；商品資料原本沒有單重／每包數量的順手補上
  $('#pkl').addEventListener('focusin', ev => { if (ev.target.matches('[data-pf]')) setTimeout(() => { try { ev.target.select(); } catch (e) {} }, 0); });
  $('#pkl').addEventListener('change', async ev => {
    const inp = ev.target; if (!inp.matches('[data-pf]')) return; const o = store.get('packs', inp.closest('[data-id]').dataset.id); if (!o) return;
    const k = inp.dataset.pf; const raw = String(inp.value).trim().replace(/,/g, ''); const v = raw === '' ? '' : num(raw);
    const gk = inp.closest('[data-gk]')?.dataset.gk;
    if (gk) {   // 合併卡：單重、一包幾支存到每一筆；尾數是合併後的尾數（gtail）
      if (raw !== '' && !(v >= 0)) { toast('請填數字'); return; }
      const mem = groupOf(gk); const gg0 = g(mem[0]); const fk = k === 'tail' ? 'gtail' : k === 'bags' ? 'gbags' : k;
      const ops = mem.map(m => { const d = { ...m }; if (v === '' || (k !== 'tail' && k !== 'bags' && !(v > 0))) delete d[fk]; else d[fk] = k === 'bags' ? Math.round(v) : v; if (k === 'pack') { delete d.gtail; delete d.gbags; } const { id, ...r } = d; return { col: 'packs', id: m.id, data: r }; });
      if (gg0 && v > 0 && (k === 'wt' || k === 'pack') && !(+gg0[k] > 0)) ops.push({ col: 'goods', id: gg0.id, data: (({ id, ...r }) => r)({ ...gg0, [k]: v }) });
      try { await store.batch(ops); toast(k === 'wt' ? '單重已更新' : k === 'pack' ? '一包幾支已更新，包數、尾數重新算好了' : k === 'bags' ? '包數已更新' : '尾數已更新'); } catch (e) { toast('儲存失敗：' + (e.message || e)); }
      redraw(); return;
    }
    if (raw !== '' && !(v >= 0)) { toast('請填數字'); return; }
    const d = { ...o }; if (v === '' || (k !== 'tail' && k !== 'bags' && !(v > 0))) delete d[k]; else d[k] = k === 'bags' ? Math.round(v) : v;
    if (k === 'pack') { delete d.tail; delete d.bags; }   // 改了一包幾支：包數、尾數重新自動算
    const gg = g(o);
    try {
      const ops = [{ col: 'packs', id: o.id, data: (({ id, ...r }) => r)(d) }];
      if (gg && v > 0 && (k === 'wt' || k === 'pack') && !(+gg[k] > 0)) ops.push({ col: 'goods', id: gg.id, data: (({ id, ...r }) => r)({ ...gg, [k]: v }) });
      await store.batch(ops); toast(k === 'wt' ? '單重已更新' : k === 'pack' ? '一包幾支已更新，包數、尾數重新算好了' : k === 'bags' ? '包數已更新' : '尾數已更新');
    } catch (e) { toast('儲存失敗：' + (e.message || e)); }
    redraw();
  });
  $('#pkl').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('[data-pf]')) { ev.preventDefault(); ev.target.blur(); } });
  $('#pkl').addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('[data-n]')) { ev.preventDefault(); const b = ev.target.closest('[data-id]').querySelector('[data-a="add"]'); act1(b, 'add'); } });
}
// ---- 豐餘標籤佇列：先看清單（品名規格、數量、採購單、加入時間），可以逐筆刪除、清除全部；資料不完整的標紅跳過，不擋其他張 ----
//   列印交給主機的列印小幫手：主機回報「印好了」才標成印過；失敗、逾時、取消都不標，原因顯示在最上面。
let fyJob = null;      // 最近一次送出的列印：{ id, n, ids, t0, st（''＝還在印／done／failed）, msg, pn }
let fySheetDraw = null;   // 佇列視窗開著的時候＝重畫它的函式
const fyStat = () => !fyJob ? '' : `<div class="fyst ${fyJob.st || 'run'}" role="status">${esc(fyJob.msg)}</div>`;
const fyTouch = full => { if (!fySheetDraw) return; if (full) return fySheetDraw(); const b = document.getElementById('fyst'); if (b) b.innerHTML = fyStat(); };
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
/** 主機回報印好了的，才標成印過（視窗關掉、之後才印出來的也補標） */
let fyRecBusy = false;
async function fyReconcile() {
  if (fyRecBusy) return; const L = store.list('labels').filter(x => x.type === 'fy' && x.pj && x.pjAt !== 'done' && store.get('printjobs', x.pj)?.status === 'done'); if (!L.length) return;
  fyRecBusy = true; try { await store.batch(L.map(x => ({ col: 'labels', id: x.id, data: noId({ ...x, printedAt: nowIso(), pjAt: 'done' }) }))); } catch (e) {} finally { fyRecBusy = false; }
}
function fyWatch() {
  const J = fyJob; const tick = async () => {
    if (fyJob !== J) return; const j = store.get('printjobs', J.id); const sec = Math.round((Date.now() - J.t0) / 1000);
    if (j?.status === 'done') { J.st = 'done'; J.msg = `✓ 印好了：${j.msg || `${J.n} 張`}`; await fyReconcile(); toast(`已印出 ${J.n} 張，到「${J.pn}」拿標籤`); return fyTouch(true); }
    if (j?.status === 'failed') { J.st = 'failed'; J.msg = `✗ 列印失敗：${j.msg || '主機沒有說原因'}。沒有標成印過，排除後再按一次列印。`; toast('列印失敗：' + (j.msg || '')); return fyTouch(true); }
    if (sec > 300) { J.st = 'failed'; J.msg = '✗ 等了 5 分鐘主機都沒有印出來，沒有標成印過。請看主機的列印小幫手有沒有開；之後如果印出來了，這裡會自動標成印過。'; return fyTouch(true); }
    J.msg = j?.status === 'printing' ? `主機列印中…（${J.n} 張，${sec} 秒）` : sec > 40 ? `送出 ${sec} 秒了，主機還沒開始印（列印小幫手可能沒開或卡住）。還沒標成印過。` : `已送出 ${J.n} 張，等主機列印…（${sec} 秒）`;
    fyTouch(false); setTimeout(tick, 1500);
  }; tick();
}
/** 實際送出列印。L：要印的標籤（不完整的先濾掉） */
async function fyPrint(L) {
  const ok = L.filter(x => !fyBad(x)); if (!ok.length) { toast('沒有可以印的（資料不完整）'); return; }
  if (fyJob && !fyJob.st) { toast('上一批還在印，等它印完再按'); return; }
  const set = store.setting('labels') || {}; const pt = curPrinter(); const doc = fyDoc(ok, { date: today(), vendor: set.vendor || '501823' }); if (doc.bad) return;
  if (!window.confirm(`在「${pt.name}」印豐餘標籤 ${doc.n} 張？\n${ok.map(x => `${x.pn}　單號 ${x.po || '—'}　${fmtQ(+x.qty)}（一包 ${fmtQ(+x.pack)}）`).join('\n')}\n交貨日期印今天 ${today().slice(5).replace('-', '/')}。`)) return;   // 按取消：什麼都不動
  const J = fyJob = { id: uid('pj'), n: doc.n, ids: ok.map(x => x.id), t0: Date.now(), st: '', msg: '檢查主機的列印小幫手…', pn: pt.name, sent: false }; fyTouch(true);
  try {
    let on; try { on = !!(await withTimeout(fetch('/api/print/helper', { credentials: 'same-origin' }).then(r => r.json()), 10000, '連不到主機')).online; } catch (e) { throw new Error('連不到主機（網路斷了？），沒有送出'); }
    if (!on) throw new Error('主機的列印小幫手沒有開，沒有送出。請跟管理者說，開了以後再按一次');
    const [c2, h2] = rotatedDoc(doc.css, doc.html, (set.hostRot || {})[pt.printer] || 'left');
    const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>豐餘標籤</title><style>${c2}</style></head><body>${h2}</body></html>`;
    // 標籤上只記「送給哪個列印工作」（pj），印過了（printedAt）要等主機回報印好才標
    await withTimeout(store.batch([{ col: 'printjobs', id: J.id, data: { status: 'queued', type: 'LABEL', no: `豐餘標籤 ${doc.n} 張`, what: `豐餘標籤 ${doc.n} 張`, printer: pt.printer, html, by: store.user?.name || '', at: nowIso() } },
      ...ok.map(x => ({ col: 'labels', id: x.id, data: (({ id, pjAt, ...r }) => r)({ ...x, pj: J.id }) }))]), 20000, '送出 20 秒沒有回應，請看一下網路再按一次');
    J.sent = true; J.msg = `已送出 ${doc.n} 張，等主機列印…`; store.log('列印', `豐餘標籤 ${doc.n} 張（包裝排程，${pt.name}）`);
  } catch (e) { J.st = 'failed'; J.msg = '✗ 沒有印出來：' + (e.message || e); toast(J.msg); }
  fyTouch(true); if (J.sent) fyWatch();
}
/** ids：只看這幾筆排程的標籤；null＝整個佇列 */
function fySheet(ids) {
  const el = document.createElement('div'); el.className = 'sheet fyq'; document.body.append(el); document.body.classList.add('noscroll');
  const close = () => { fySheetDraw = null; el.remove(); document.body.classList.remove('noscroll'); window.dispatchEvent(new Event('zr-pk-redraw')); };
  const list = () => (ids ? fySent(ids) : fyQueue()).sort((a, b) => (+a.at || 0) - (+b.at || 0));
  const tm = v => { const d = new Date(/^\d+$/.test(String(v)) ? +v : v); return isNaN(d) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
  const row = x => { const bad = fyBad(x); const n = bad ? 0 : fyCount([x]); const busy = fyJob && !fyJob.st;
    return `<div class="card fyrow ${bad ? 'bad' : ''}" data-l="${esc(x.id)}"><div class="gm"><b>${esc(x.name || '')}</b><small>${esc([x.pn, x.spec].filter(Boolean).join('・'))}</small></div>
      <div class="fyr-q"><span>數量<b>${fmtQ(+x.qty || 0)}</b></span><span>一包<b>${+x.pack > 0 ? fmtQ(+x.pack) : '—'}</b></span><span>採購單<b>${esc(x.po || '—')}</b></span><span>加入時間<b>${tm(x.at)}</b></span></div>
      <div class="fyr-s">${bad ? `<em>資料不完整：${bad}。這筆不會印，請刪掉，回排程填好再送一次</em>` : x.printedAt ? `<span class="ok">印過了 ${tm(x.printedAt)}（${n} 張）</span>` : `<span>還沒印（${n} 張）</span>`}${bad ? '' : `<button type="button" class="pkb" data-p1 ${busy ? 'disabled' : ''}>${x.printedAt ? '再印一次' : '印這筆'}</button>`}<button type="button" class="pkb del" data-d1>刪除</button></div></div>`; };
  const draw = fySheetDraw = () => {
    const L = list(); const ok = L.filter(x => !fyBad(x)), un = ok.filter(x => !x.printedAt), bad = L.length - ok.length; const busy = fyJob && !fyJob.st; const y = el.scrollTop;
    el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>關閉</button><b>豐餘標籤佇列${ids ? '' : '（全部）'}</b><span style="width:40px"></span></div>
      <div id="fyst">${fyStat()}</div>
      <div class="note" style="text-align:left;margin:8px 0">共 ${L.length} 筆${ok.length ? `、可以印 ${fyCount(ok)} 張` : ''}${bad ? `；<b style="color:var(--bad)">${bad} 筆資料不完整（標紅）不會印</b>，其他照印` : ''}。印到「${esc(curPrinter().name)}」，交貨日期印今天。主機回報印好了才會標成「印過了」。</div>
      ${L.length ? L.map(row).join('') : '<div class="card ph"><b>佇列是空的</b><span class="muted">在排程按「送到豐餘標籤」就會出現在這裡。</span></div>'}
      ${L.length ? `<div class="pkact fyact">${un.length ? `<button type="button" class="pkb go" data-pall ${busy ? 'disabled' : ''}>🖨 印還沒印的 ${fyCount(un)} 張</button>` : ok.length ? `<button type="button" class="pkb go" data-pall ${busy ? 'disabled' : ''}>🖨 全部再印一次 ${fyCount(ok)} 張</button>` : ''}<button type="button" class="pkb del" data-clr>清除全部 ${L.length} 筆</button></div>` : ''}`;
    el.scrollTop = y;
    el.querySelector('[data-x]').onclick = close;
    const get = b => store.get('labels', b.closest('[data-l]').dataset.l);
    el.querySelectorAll('[data-p1]').forEach(b => b.onclick = () => { const x = get(b); if (x) fyPrint([x]); });
    el.querySelector('[data-pall]')?.addEventListener('click', () => { const L2 = list().filter(x => !fyBad(x)); const u2 = L2.filter(x => !x.printedAt); fyPrint(u2.length ? u2 : L2); });
    const del = async (D, msg) => { if (!D.length || !window.confirm(msg)) return; try { await store.batch(D.map(x => ({ col: 'labels', id: x.id, delete: true }))); toast(`已刪除 ${D.length} 筆`); } catch (e) { toast('刪除失敗：' + (e.message || e)); } draw(); };
    el.querySelectorAll('[data-d1]').forEach(b => b.onclick = () => { const x = get(b); if (!x) return; const n = x.printedAt && !fyBad(x) ? fyCount([x]) : 0; del([x], `從佇列刪掉這筆？\n${x.name}　${fmtQ(+x.qty || 0)}　採購單 ${x.po || '—'}${n ? `\n\n已經印了 ${n} 張，請撕掉作廢。` : ''}\n（只刪標籤，不會動包裝登記）`); });
    el.querySelector('[data-clr]')?.addEventListener('click', () => { const D = list(); const n = fyCount(D.filter(x => x.printedAt && !fyBad(x))); del(D, `清除這 ${D.length} 筆標籤？${n ? `\n其中已經印了 ${n} 張；如果不要了請撕掉作廢。` : ''}\n（只清標籤佇列，不會動包裝登記）`); });
  };
  draw();
}
/** 點品名：看配方（全螢幕；每包幾個、還要用多少、庫存夠不夠） */
function bomSheet(o) {
  const B = packBom(o); const u = esc(o.unit || '');
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>關閉</button><b>配方</b><span style="width:40px"></span></div>
    <div class="card"><b>${esc(B.g?.name || pname(o))}</b><div class="muted mono">${esc(B.g?.code || '')}</div>
      <div style="margin-top:4px">排程 <b>${fmtQ(B.need)}</b> ${u}${B.left !== B.need ? `・還剩 <b>${fmtQ(B.left)}</b> ${u}` : ''}${cn(o) ? `・客戶 ${esc(cn(o))}` : ''}</div></div>
    ${B.rows.length ? `<div class="note" style="text-align:left;margin:8px 0">共 ${B.rows.length} 種零件${B.rows.some(r => r.short) ? `，${B.rows.filter(r => r.short).length} 種庫存不夠` : '，庫存都夠'}。「還要用」＝每包數量 × 還剩的包數。點庫存數字可以調整庫存。</div>
      <div class="bomlist">${B.rows.map((r, i) => `<div class="card bomrow ${r.short ? 'short' : ''}"><span class="bomno">${i + 1}</span><div class="gm"><b>${esc(r.name)}${r.cust ? ' <span class="pktag">客供</span>' : ''}</b><small>${esc(r.code)}</small></div>
        <div class="bomq"><span>每包<b>${fmtQ(r.per)}</b></span><span>還要用<b>${fmtQ(r.rest)}</b></span><button type="button" class="bomstk ${r.short ? 'bad' : ''}" data-stk="${esc(r.gid)}" aria-label="調整庫存">庫存 ›<b>${fmtQ(r.stock)}</b>${r.short ? '<em>不夠</em>' : ''}</button></div></div>`).join('')}</div>`
      : '<div class="card ph" style="margin-top:10px"><b>這個商品還沒有設定配方</b><span class="muted">請管理者在電腦版「基本資料 › 商品」設定。</span></div>'}`;
  document.body.append(el); document.body.classList.add('noscroll');
  const close = () => { el.remove(); document.body.classList.remove('noscroll'); };
  el.querySelector('[data-x]').onclick = close;
  el.querySelectorAll('[data-stk]').forEach(b => b.onclick = () => { const p = store.get('goods', b.dataset.stk); if (p) adjustStock(p, () => { close(); bomSheet(store.get('packs', o.id) || o); }); });
}
/** 排程有變動（電腦版新增、別人登記了）：正在打字（搜尋、數量）就先不重畫，免得打到一半被清掉 */
export function onPackChange(view, ch) {
  if (ch.has('printjobs')) fyReconcile();
  if (ch.has('labels') && fySheetDraw) fySheetDraw();
  if (!(ch.has('packs') || ch.has('goods') || ch.has('bills') || ch.has('labels'))) return;
  if (fySheetDraw) return;   // 佇列視窗開著：關掉以後再重畫後面的清單
  const ae = document.activeElement;
  if (view.contains(ae) && ae.matches('input')) { if (ae.id === 'pkq') { const l = view.querySelector('#pkl'); if (l) l.innerHTML = listHtml(rows()); } return; }
  if ([...view.querySelectorAll('[data-n]')].some(i => i.value.trim())) return;   // 有人填了數量還沒按登記
  packPage(view);
}
/** 還沒包完的筆數、有沒有逾期（平板分頁上的數字） */
export const packOpen = () => { const a = store.list('packs').filter(o => !isDone(o)); return { n: a.length, late: a.some(o => o.due && o.due < today()) }; };
