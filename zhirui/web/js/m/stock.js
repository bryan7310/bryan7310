// 手機版：查商品（查庫存／查價、新增修改商品、盤點）。搜尋料號、品名、規格；表面處理篩選；點進去看庫存、售價、牌價、成本、毛利率、客戶上次成交價、供應商。
import { esc, fmt, fmtQ, fp4, today, qTerms, matchQ, ls, slash, uid } from '../core/util.js';
import { api } from '../core/api.js';
import { store } from '../core/store.js';
import { calc, costOf, lastSale, uRate, cdisp, customers, goodsLabel, nextNo, TYPES, totals, lineAmt, cname, gname } from '../core/calc.js';
import { platCost } from '../core/pricing.js';
import { qrSvg, scanQR } from '../core/qr.js';
import { addToBill, billHit } from './bill.js';
import { editGoods } from './goodsedit.js';
import { estWeight } from '../core/spec.js';

// 材質篩選（商品「類別」欄）：鐵、白鐵（不鏽鋼）、合金（合金鋼）、其他（中碳鋼、彈簧鋼、銅、鋁、代工…）
const MAIN = ['鐵', '不鏽鋼', '合金鋼'];
const FINS = [['', '全部'], ['鐵', '鐵', g => g.cat === '鐵'], ['白鐵', '白鐵', g => g.cat === '不鏽鋼'], ['合金', '合金', g => g.cat === '合金鋼'], ['其他', '其他', g => !MAIN.includes(g.cat)]];
const ui = { q: '', fin: '', scroll: 0, pq: '', count: false };   // count＝盤點模式
const custId = () => { const id = ls.get('zr.m.cid', ''); return id && store.get('contacts', id) ? id : ''; };
const p2 = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('zh-TW', { maximumFractionDigits: 4 });

// 料號＋品名＋規格的搜尋字串（資料有變才重建）
let IDX = null, IDXgen = -1;
function index() {
  if (IDX && IDXgen === store.gen) return IDX;
  IDXgen = store.gen; IDX = store.list('goods').filter(g => !g.nostock || g.salePrice).map(g => ({ g, t: goodsLabel(g) + ' ' + (g.spec2 || '') + ' ' + (g.vcode || '') + ' ' + (g.alias || '') + ' ' + (g.custName || '') + ' ' + (g.spec2 || '') + ' ' + (g.barcodes || []).join(' ') }));
  return IDX;
}
const total = (C, gid) => Object.values(C.stock[gid] || {}).reduce((a, b) => a + b, 0);
function stockTag(C, g) {
  const has = !!C.stock[g.id]; const t = total(C, g.id);
  if (+g.safety > 0 && t < +g.safety) return t <= 0 ? '<span class="tag bad">缺貨</span>' : '<span class="tag warn">低於安全庫存</span>';
  if (has && t <= 0) return '<span class="tag bad">缺貨</span>';
  return '';
}
export function search(q, fin) {
  const ts = qTerms(q); const f = FINS.find(x => x[0] === fin)?.[2];
  if (!ts.length && !f) return [];
  const Q = String(q || '').trim().toUpperCase();
  const out = [];
  for (const x of index()) { if (f && !f(x.g)) continue; if (ts.length && !matchQ(x.t, ts)) continue; out.push(x.g); }
  const C = calc();
  const rank = g => (String(g.code).toUpperCase() === Q ? 0 : String(g.code).toUpperCase().startsWith(Q) ? 1 : 2) * 2 + (total(C, g.id) > 0 ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || String(a.code).localeCompare(String(b.code))).slice(0, 80);
}

// ---------- 清單頁 ----------
export function stockPage(view) {
  const cid = custId(); const c = cid ? store.get('contacts', cid) : null;
  view.innerHTML = `<div class="hd"><h1>查商品</h1><span class="sp"></span><a class="chip" href="#po">採購單${(n => n ? ` ${n}` : '')((ls.get('zr.m.po', null)?.lines || []).length)}</a><button class="chip" id="cust">${c ? '客戶：' + esc(cdisp(c)) : '選客戶'}</button></div>
    <div class="search srow"><input type="search" id="q" placeholder="規格或品名，例如 M6*20" value="${esc(ui.q)}" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"><button type="button" class="scanbtn" id="scan" aria-label="掃條碼或 QR 碼"><svg viewBox="0 0 24 24"><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M7 12h10"/></svg></button></div>
    <div class="chips">${FINS.map(([k, n]) => `<button class="chip ${ui.fin === k ? 'on' : ''}" data-fin="${k}">${n}</button>`).join('')}</div>
    <div class="btn2"><button class="btn ghost" id="gnew">＋ 新增商品</button><button class="btn ${ui.count ? '' : 'ghost'}" id="cnt">${ui.count ? '結束盤點' : '盤點庫存'}</button></div>
    ${ui.count ? '<div class="note" style="text-align:left">盤點模式：搜尋後點商品（或按右上掃 QR 碼），直接填實際數量，差異會自動開其他入庫／出庫補平。</div><p><a class="btn ghost" href="#count" style="display:block;text-align:center;text-decoration:none">📋 盤點表（ABC 分類、印盤點標籤）</a></p>' : ''}
    <div id="res"></div>
    <div class="sec">最近的進貨單</div>
    <div class="search"><input type="search" id="pq" placeholder="關鍵字：廠商、單號、日期、品名" value="${esc(ui.pq)}" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"></div>
    <div class="card list" id="pur">${purHtml()}</div>`;
  const q = view.querySelector('#q'), res = view.querySelector('#res');
  const pq = view.querySelector('#pq');
  pq.addEventListener('input', () => { ui.pq = pq.value; view.querySelector('#pur').innerHTML = purHtml(); });
  pq.addEventListener('keydown', e => { if (e.key === 'Enter') pq.blur(); });
  const draw = () => {
    const list = search(ui.q, ui.fin); const C = calc();
    const add = qTerms(ui.q).length && !list.length ? `<p><button class="btn ghost" data-add>＋ 新增商品「${esc(ui.q.trim())}」</button></p>` : '';
    if (!qTerms(ui.q).length && !ui.fin) { res.innerHTML = `<div class="note">輸入規格或品名開始搜尋，空白或逗號隔開多個字，每個字都要有（例如「M6 20 鍍鋅」）。${ui.count ? '找到後點商品就能盤點。' : ''}</div>`; return; }
    res.innerHTML = list.length ? `<div class="card list">${list.map(g => { const t = total(C, g.id); const lp = cid ? lastSale(cid, g.id, today()) : null; return `<a href="#g/${encodeURIComponent(g.id)}" class="gi" data-gid="${esc(g.id)}"><div class="gm"><b>${esc(g.name)}</b><small>${esc(g.code)}${g.spec ? '・' + esc(g.spec) : ''}</small></div><div class="gr"><b>${C.stock[g.id] ? fmtQ(t) : '—'}</b><small>${esc(g.unit || '')}${lp ? `・上次 ${p2(lp.price)}` : +g.salePrice ? `・售 ${p2(g.salePrice)}` : ''}</small>${stockTag(C, g)}</div></a>`; }).join('')}</div>${list.length >= 80 ? '<div class="note">只列前 80 項，請再多打幾個字縮小範圍。</div>' : ''}`
      : '<div class="card ph"><b>找不到</b><span class="muted">換個寫法試試，例如「M6*20」或「6*20」。</span></div>';
    res.insertAdjacentHTML('beforeend', add);
  };
  res.addEventListener('click', ev => {
    const a = ev.target.closest('a.gi'); if (a && ui.count) { ev.preventDefault(); const g = store.get('goods', a.dataset.gid); if (g) { const y = window.scrollY; adjustStock(g, () => { draw(); window.scrollTo(0, y); }); } return; }
    if (!ev.target.closest('[data-add]')) return; const nm = search(ui.q, ui.fin).length ? '' : ui.q.trim(); editGoods('new', null, id => { location.hash = '#g/' + encodeURIComponent(id); }, nm ? { name: nm } : {}); });
  let tm = 0;
  q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { ui.q = q.value; draw(); }, 150); });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') q.blur(); });
  view.querySelectorAll('[data-fin]').forEach(b => b.onclick = () => { ui.fin = b.dataset.fin; view.querySelectorAll('[data-fin]').forEach(x => x.classList.toggle('on', x === b)); draw(); });
  view.querySelector('#cust').onclick = () => pickCustomer(() => stockPage(view));
  view.querySelector('#gnew').onclick = () => editGoods('new', null, id => { location.hash = '#g/' + encodeURIComponent(id); }, ui.q.trim() && !search(ui.q, ui.fin).length ? { name: ui.q.trim() } : {});
  view.querySelector('#cnt').onclick = () => { ui.count = !ui.count; stockPage(view); if (ui.count) view.querySelector('#q').focus(); };
  // 掃到：盤點模式直接開盤點；否則到商品明細。掃到的條碼還沒對應商品 → 問要綁定哪個商品
  const open = g => { if (ui.count) adjustStock(g, () => { stockPage(view); view.querySelector('#scan')?.click(); }); else location.hash = '#g/' + encodeURIComponent(g.id); };   // 盤點模式：存好自動掃下一個
  view.querySelector('#scan').onclick = () => scanQR((text, type) => { const g = findByCode(text); if (g) return open(g);
    if (type === 'QR' && !/^\d{8,14}$/.test(text)) { ui.q = text; stockPage(view); return; }
    bindBarcode(text, g2 => open(g2), () => { ui.q = text; stockPage(view); }); }, { title: ui.count ? '盤點：掃商品條碼' : '掃商品條碼／QR 碼' });
  draw();
  if (ui.scroll) { window.scrollTo(0, ui.scroll); ui.scroll = 0; }
}

// ---------- 最近的進貨單（點開看品項，點品項到商品明細） ----------
function purHtml() {
  const k = ui.pq.trim();
  const L = store.list('bills').filter(b => b.type === 'PUR' && !b.hist && billHit(b, ui.pq)).sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, k ? 50 : 10);
  return L.map(b => { const ls_ = (b.lines || []).filter(l => l.txt === undefined); const g = id => store.get('goods', id);
    return `<details class="pb"><summary><div class="gm"><b>${esc(cdisp(store.get('contacts', b.cid)) || cname(b.cid))}</b><small>${esc(b.no)}・${esc(slash(b.date))}・${ls_.length} 項・${fmt(totals(b).total)} 元</small></div><span class="go">›</span></summary>
      ${ls_.map(l => { const body = `<div class="gm"><b>${esc(l.gid ? gname(l.gid) : l.n || '')}</b><small>${fmtQ(l.qty)} ${esc(l.u || g(l.gid)?.unit || '')} × ${fp4(+l.price || 0)}${l.memo ? '・' + esc(l.memo) : ''}</small></div><span class="go">${fmt(lineAmt(l))}</span>`;
        return l.gid && g(l.gid) ? `<a href="#g/${encodeURIComponent(l.gid)}" class="pl">${body}</a>` : `<div class="row pl">${body}</div>`; }).join('')}
      ${b.note ? `<div class="row pl muted small">${esc(b.note)}</div>` : ''}</details>`; }).join('')
    || `<div class="row muted">${k ? '找不到符合的進貨單' : '還沒有進貨單'}</div>`;
}

/** QR 碼／條碼內容 → 商品：料號（不分大小寫）、商品綁定的條碼（barcodes）；也接受網址裡的 #g/商品 */
export function findByCode(text) {
  let t = String(text || '').trim(); const m = t.match(/#g\/([^?#]+)/); if (m) t = decodeURIComponent(m[1]);
  const u = t.toUpperCase();
  return store.get('goods', t) || store.list('goods').find(g => String(g.code || '').toUpperCase() === u)
    || store.list('goods').find(g => (g.barcodes || []).includes(t))
    || store.list('goods').find(g => (g.oldCodes || []).some(c => String(c).toUpperCase() === u) || (g.merged || []).some(m => m.id === t || String(m.code || '').toUpperCase() === u)) || null;   // 改過或合併掉的舊料號（舊標籤 QR）
}

const plain = g => { const { id, _by, ...r } = g; return r; };   // 存檔用：拿掉 store 加的 id、_by
// ---------- 條碼綁定：廠商包裝上的條碼（EAN、Code128…）對應到我們的商品，存在商品的 barcodes ----------
export function bindBarcode(code, onBound, onSearch) {
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>取消</button><b>條碼還沒對應商品</b><span style="width:40px"></span></div>
    <div class="card"><div class="muted small">掃到的條碼</div><div class="mono" style="font-size:20px;word-break:break-all">${esc(code)}</div></div>
    <div class="note" style="text-align:left">選一個商品，以後掃這個條碼就會直接找到它。也可以${onSearch ? '<a href="#" data-s>只用這串字搜尋</a>' : '按取消'}。</div>
    <div class="search"><input type="search" id="bq" placeholder="搜尋要對應的商品：規格、品名、料號" autocomplete="off" autocorrect="off" autocapitalize="off"></div><div id="bl"></div>`;
  document.body.append(el); document.body.classList.add('noscroll');
  const close = () => { el.remove(); document.body.classList.remove('noscroll'); };
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-s]')?.addEventListener('click', e => { e.preventDefault(); close(); onSearch(); });
  const draw = v => { const L = search(v, ''); el.querySelector('#bl').innerHTML = qTerms(v).length ? (L.length ? `<div class="card list">${L.slice(0, 40).map(g => `<a href="#" class="gi" data-gid="${esc(g.id)}"><div class="gm"><b>${esc(g.name)}</b><small>${esc(g.code)}${g.spec ? '・' + esc(g.spec) : ''}${(g.barcodes || []).length ? '・已有 ' + g.barcodes.length + ' 個條碼' : ''}</small></div><span class="go">選</span></a>`).join('')}</div>` : '<div class="card ph"><b>找不到</b></div>') : ''; };
  let tm = 0; el.querySelector('#bq').addEventListener('input', e => { clearTimeout(tm); tm = setTimeout(() => draw(e.target.value), 150); });
  el.querySelector('#bl').addEventListener('click', async e => {
    const a = e.target.closest('[data-gid]'); if (!a) return; e.preventDefault();
    const g = store.get('goods', a.dataset.gid); if (!g) return;
    const other = store.list('goods').find(x => x.id !== g.id && (x.barcodes || []).includes(code));
    if (other && !window.confirm(`這個條碼已經對應「${other.name}」（${other.code}），要改成對應「${g.name}」嗎？`)) return;
    const ops = [];
    if (other) ops.push({ col: 'goods', id: other.id, data: { ...plain(other), barcodes: other.barcodes.filter(c => c !== code), updatedAt: Date.now() } });
    ops.push({ col: 'goods', id: g.id, data: { ...plain(g), barcodes: [...new Set([...(g.barcodes || []), code])], updatedAt: Date.now() } });
    try { await store.batch(ops); } catch (err) { window.alert('儲存失敗：' + err.message); return; }
    store.log('修改', `${g.code} ${g.name}：綁定條碼 ${code}`);
    close(); onBound(store.get('goods', g.id));
  });
  setTimeout(() => el.querySelector('#bq').focus(), 50);
}

// ---------- 選客戶（全螢幕清單） ----------
/** 選客戶：沒給 onPick 時記成查庫存用的客戶；給了就把客戶 id（不選＝''）交給 onPick */
export function pickCustomer(done, onPick) {
  const pick = id => onPick ? onPick(id) : ls.set('zr.m.cid', id);
  const el = document.createElement('div'); el.className = 'sheet';
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>取消</button><b>選客戶</b><button class="link" data-clear>不選</button></div>
    <div class="search"><input type="search" id="cq" placeholder="客戶名稱、代號" autocomplete="off"></div><div class="card list" id="cl"></div>`;
  document.body.append(el); document.body.classList.add('noscroll');
  const close = () => { el.remove(); document.body.classList.remove('noscroll'); };
  const all = customers().map(c => ({ c, t: [c.code, c.name, c.short, ...(c.aliases || [])].filter(Boolean).join(' ') }));
  const draw = v => { const ts = qTerms(v); el.querySelector('#cl').innerHTML = all.filter(x => matchQ(x.t, ts)).slice(0, 60).map(x => `<a href="#" data-id="${x.c.id}"><span class="mono muted">${esc(x.c.code)}</span>${esc(cdisp(x.c))}</a>`).join('') || '<div class="row muted">找不到</div>'; };
  el.querySelector('#cq').addEventListener('input', e => draw(e.target.value)); draw('');
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-clear]').onclick = () => { pick(''); close(); done(); };
  el.querySelector('#cl').addEventListener('click', e => { const a = e.target.closest('[data-id]'); if (!a) return; e.preventDefault(); pick(a.dataset.id); close(); done(); });
}

// ---------- 商品明細 ----------
/** 每基本單位的價格（單價 ÷ 單位倍數，例如 H＝100 支） */
const perBase = (price, u, g, rate) => (+price || 0) / (+rate || (u ? uRate(u, g) || 1 : 1));
const margin = (p, c) => p > 0 && c > 0 ? ((p - c) / p * 100).toFixed(1) + '%' : '—';
export function goodsPage(view, gid) {
  const g = store.get('goods', gid) || store.list('goods').find(x => String(x.code).toUpperCase() === String(gid).toUpperCase());
  if (!g) { view.innerHTML = `<div class="hd"><a class="back" href="#stock">‹ 查商品</a></div><div class="card ph"><b>找不到這個商品</b><span class="muted">${esc(gid)}</span></div>`; return; }
  const C = calc(); const cid = custId(); const c = cid ? store.get('contacts', cid) : null;
  const whs = store.list('warehouses'); const t = total(C, g.id);
  const cost = costOf({ gid: g.id, qty: 1, price: 0 }, today(), C.purIdx, C.g, C.poIdx, true);
  const plat = platCost(g);
  const sale = +g.salePrice || 0;
  const lp = cid ? lastSale(cid, g.id, today()) : null;
  const lpBase = lp ? perBase(lp.price, lp.u, g, lp.rate) : 0;
  // 最近進貨（供應商）：新平台＋舊系統進貨單（成本計算用的同一份）
  const purs = (C.purIdx[g.id] || []).slice().sort((a, b) => b.d - a.d);

  view.innerHTML = `<div class="hd"><a class="back" href="#stock">‹ 查商品</a></div>
    <div class="card"><div class="gname">${esc(g.name)}</div><div class="muted mono">${esc(g.code)}${g.spec ? '　' + esc(g.spec) : ''}${g.cat ? '　' + esc(g.cat) : ''}</div></div>
    <div class="btn2"><button class="btn" id="tobill">加入出貨單</button><a class="btn ghost" href="#lbl/g/${encodeURIComponent(g.id)}">印標籤</a></div>
    <p><a class="btn ${stockTag(C, g) ? '' : 'ghost'}" href="#po/g/${encodeURIComponent(g.id)}">${stockTag(C, g) ? '缺貨，' : ''}建立採購單</a></p>
    <div class="sec">庫存</div>
    <div class="card list">${whs.map(w => `<div class="row"><span>${esc(w.name)}</span><span class="go">${fmtQ((C.stock[g.id] || {})[w.id] || 0)} ${esc(g.unit || '')}</span></div>`).join('')}
      <div class="row"><b>合計</b><span class="go"><b>${C.stock[g.id] ? fmtQ(t) : '—'}</b> ${esc(g.unit || '')} ${stockTag(C, g)}</span></div>
      ${+g.safety > 0 ? `<div class="row muted"><span>安全庫存</span><span class="go">${fmtQ(g.safety)}</span></div>` : ''}${C.stock[g.id] ? '' : '<div class="row muted">新平台還沒有這項的進出貨紀錄</div>'}</div>
    <p><button class="btn ghost" id="adj">盤點庫存（修改數量）</button></p>
    <div class="btn2" style="margin-bottom:10px"><button class="btn ghost" id="hOut">歷史出貨</button><button class="btn ghost" id="hIn">歷史進貨</button></div>
    <div class="btn2"><button class="btn ghost" id="ged">修改商品資料</button><button class="btn ghost" id="gcp">複製成新商品</button></div>
    <div class="sec">價格（每 ${esc(g.unit || '單位')}）</div>
    <div class="card list">
      ${sale ? `<div class="row"><span>售價（商品資料）</span><span class="go">${p2(sale)}</span></div><div class="row"><span>毛利率（售價）</span><span class="go">${margin(sale, cost?.c)}</span></div>` : ''}
      <div class="row"><span>成本</span><span class="go">${cost ? p2(cost.c) : '—'}</span></div>
      ${cost ? `<div class="row src">${esc(cost.src)}</div>` : ''}
      <div class="row"><span>牌價（查價表）</span><span class="go">${plat ? p2(plat.per) : '—'}</span></div>
      ${plat ? `<div class="row src">${esc(plat.src)}</div>` : ''}
      <div class="row"><span>毛利率（最近成交價）</span><span class="go" id="mg">…</span></div>
    </div>
    <div class="sec">${c ? esc(cdisp(c)) + ' 上次成交' : '客戶上次成交價'}</div>
    <div class="card list">${c ? (lp ? `<div class="row"><span>${esc(slash(lp.date))}　<span class="muted mono">${esc(lp.no || '')}</span></span><span class="go"><b>${p2(lp.price)}</b> / ${esc(lp.u || g.unit || '')}</span></div><div class="row"><span>毛利率（上次價）</span><span class="go">${margin(lpBase, cost?.c)}</span></div>` : '<div class="row muted">這個客戶沒買過這項</div>') : '<a href="#" id="pick">選客戶 ›</a>'}</div>
    <div class="sec">最近成交（每個客戶最近一次）</div><div class="card list" id="hs"><div class="row muted">載入中…</div></div>
    <div class="sec">供應商（最近進貨）</div>
    <div class="card list">${purs.slice(0, 3).map(x => `<div class="row"><span>${esc(x.cid ? cdisp(C.ct[x.cid]) : '—')}<small class="muted">　${esc(slash(x.date))}</small></span><span class="go">${p2(x.per)}${cost && (x.per > cost.c * 3 || x.per < cost.c / 3) ? '<small class="muted">（單位可能不同）</small>' : ''}</span></div>`).join('') || '<div class="row muted">查不到進貨紀錄</div>'}</div>
    <div class="sec">條碼（廠商包裝）</div>
    <div class="card list">${(g.barcodes || []).map(b => `<div class="row"><span class="mono">${esc(b)}</span><button class="link" data-unbind="${esc(b)}">解除</button></div>`).join('') || '<div class="row muted">還沒有對應的條碼</div>'}<a href="#" id="bscan">＋ 掃條碼對應到這個商品 ›</a></div>
    <div class="sec">料號 QR 碼</div><div class="card qrbox" id="qr">…</div>
    `;
  view.querySelector('#tobill').onclick = () => { addToBill(g.id); location.hash = '#bill'; };
  view.querySelector('#adj').onclick = () => adjustStock(g, () => goodsPage(view, gid));
  view.querySelector('#hOut').onclick = () => histSheet(g, 'out');
  view.querySelector('#hIn').onclick = () => histSheet(g, 'in');
  view.querySelector('#ged').onclick = () => editGoods('edit', g, () => goodsPage(view, g.id));
  view.querySelector('#gcp').onclick = () => editGoods('copy', g, id => { location.hash = '#g/' + encodeURIComponent(id); });
  view.querySelector('#pick')?.addEventListener('click', e => { e.preventDefault(); pickCustomer(() => goodsPage(view, gid)); });
  const saveCodes = async (codes, what) => { const cur = store.get('goods', g.id); try { await store.batch([{ col: 'goods', id: g.id, data: { ...plain(cur), barcodes: codes, updatedAt: Date.now() } }]); store.log('修改', `${g.code} ${g.name}：${what}`); } catch (e) { window.alert('儲存失敗：' + e.message); } goodsPage(view, g.id); };
  view.querySelectorAll('[data-unbind]').forEach(b => b.onclick = () => { const c = b.dataset.unbind; if (window.confirm(`解除條碼 ${c}？`)) saveCodes((store.get('goods', g.id).barcodes || []).filter(x => x !== c), '解除條碼 ' + c); });
  view.querySelector('#bscan').onclick = e => { e.preventDefault(); scanQR(code => {
    const other = findByCode(code);
    if (other && other.id === g.id) return window.alert('這個條碼已經對應這個商品');
    if (other && !(other.barcodes || []).includes(code)) return window.alert(`這是「${other.name}」的料號 QR 碼，不是廠商條碼`);
    if (other && !window.confirm(`這個條碼已經對應「${other.name}」（${other.code}），要改成對應這個商品嗎？`)) return;
    (other ? store.batch([{ col: 'goods', id: other.id, data: { ...plain(other), barcodes: other.barcodes.filter(c => c !== code), updatedAt: Date.now() } }]) : Promise.resolve())
      .then(() => saveCodes([...new Set([...(store.get('goods', g.id).barcodes || []), code])], '綁定條碼 ' + code)); }, { title: '掃要對應的條碼' }); };
  qrSvg(g.code).then(svg => { const b = view.querySelector('#qr'); if (b) b.innerHTML = svg + `<div class="mono">${esc(g.code)}</div>`; }).catch(e => { const b = view.querySelector('#qr'); if (b) b.textContent = e.message; });
  recentSales(view.querySelector('#hs'), g, C).then(rows => {
    const mg = view.querySelector('#mg'); if (!mg) return;
    // 有選客戶且買過：用他的上次價；不然用所有客戶最近一次
    const x = lp ? { price: lp.price, u: lp.u, rate: lp.rate, who: cdisp(c) } : rows[0] ? { ...rows[0], who: cdisp(C.ct[rows[0].cid]) || '' } : null;
    mg.innerHTML = x && cost ? `${margin(perBase(x.price, x.u, g, x.rate), cost.c)}<small class="muted">（${esc(x.who)} ${p2(x.price)}${x.u ? ' / ' + esc(x.u) : ''}）</small>` : '—';
  });
}
// ---------- 歷史出貨／進貨：這個商品每一次的日期、對象、數量、單價（新平台＋舊系統） ----------
const HKIND = { out: { name: '出貨', types: ['SALE', 'SALE_RET'], who: '客戶' }, in: { name: '進貨', types: ['PUR', 'PUR_RET'], who: '供應商' } };
function histSheet(g, tab) {
  const C = calc(); const ui2 = { tab, n: 50, q: '' }; let old = null, err = '';
  const el = document.createElement('div'); el.className = 'sheet';
  const rowsOf = () => {
    const K = HKIND[ui2.tab]; const rows = [], nos = new Set();
    for (const b of store.list('bills')) { if (!K.types.includes(b.type)) continue; nos.add(b.type + '|' + b.no);
      for (const l of b.lines || []) if (l.gid === g.id) rows.push({ type: b.type, date: b.date || '', no: b.no || '', cid: b.cid, qty: +l.qty || 0, price: +l.price || 0, u: l.u, rate: l.rate }); }
    for (const x of old || []) if (K.types.includes(x.type) && !nos.has(x.type + '|' + x.no)) rows.push({ ...x, old: 1 });
    return rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no)));
  };
  const draw = () => {
    const K = HKIND[ui2.tab]; const all = rowsOf(); const T = qTerms(ui2.q);
    const L = T.length ? all.filter(x => matchQ([cdisp(C.ct[x.cid]) || '', x.no, slash(x.date), x.date].join(' '), T)) : all;
    const base = x => (x.type.endsWith('_RET') ? -1 : 1) * x.qty * (x.u ? +x.rate || uRate(x.u, g) || 1 : 1);
    const sum = L.reduce((a, x) => a + base(x), 0); const who = new Set(L.map(x => x.cid).filter(Boolean)).size;
    const box = el.querySelector('#hbox');
    el.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === ui2.tab));
    box.innerHTML = `<div class="note" style="text-align:left">${old ? '' : err ? '舊系統的紀錄沒載到（' + esc(err) + '），下面只有新平台的。' : '舊系統的紀錄載入中…'}${L.length ? `共 ${L.length} 筆・${who} 家${K.who}・合計 ${fmtQ(Math.round(sum * 1000) / 1000)} ${esc(g.unit || '')}${L.length ? `・${esc(slash(L[L.length - 1].date))} ～ ${esc(slash(L[0].date))}` : ''}` : ''}</div>
      <div class="card list">${L.slice(0, ui2.n).map(x => `<div class="row"><div class="gm"><b>${esc(x.cid ? cdisp(C.ct[x.cid]) || '—' : '—')}</b><small>${esc(slash(x.date))}・${esc(x.no)}${x.type.endsWith('_RET') ? '・<span style="color:var(--bad,#e5484d)">退回</span>' : ''}${x.old ? '・舊系統' : ''}</small></div><span class="go" style="text-align:right"><b>${x.type.endsWith('_RET') ? '−' : ''}${fmtQ(x.qty)}</b> ${esc(x.u || g.unit || '')}<br><small class="muted">${x.price > 0 ? '單價 ' + p2(x.price) : '沒有單價'}</small></span></div>`).join('') || `<div class="row muted">${all.length ? '沒有符合的' : '沒有' + K.name + '紀錄'}</div>`}</div>
      ${L.length > ui2.n ? `<p><button class="btn ghost" id="hmore" style="width:100%">再看 50 筆（還有 ${L.length - ui2.n} 筆）</button></p>` : ''}`;
    const m = box.querySelector('#hmore'); if (m) m.onclick = () => { ui2.n += 50; draw(); };
  };
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>關閉</button><b>歷史進貨／出貨</b><span style="width:40px"></span></div>
    <div class="card"><b>${esc(g.name)}</b><div class="muted mono">${esc(g.code)}${g.spec ? '　' + esc(g.spec) : ''}</div></div>
    <div class="chips seg" style="margin:10px 0"><button class="chip" data-t="out">出貨</button><button class="chip" data-t="in">進貨</button></div>
    <div class="search"><input id="hq" type="search" placeholder="找客戶、供應商、單號、日期" autocomplete="off" autocorrect="off" autocapitalize="off" enterkeyhint="search"></div>
    <div id="hbox"></div>`;
  document.body.appendChild(el);
  el.querySelector('[data-x]').onclick = () => el.remove();
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { ui2.tab = b.dataset.t; ui2.n = 50; draw(); });
  el.querySelector('#hq').oninput = e => { ui2.q = e.target.value; ui2.n = 50; draw(); };
  draw();
  api.histPrices(g.id, 20000).then(r => { old = r.rows || []; }).catch(e => { err = e.message || '連線失敗'; }).then(() => { if (el.isConnected) draw(); });
}
async function recentSales(box, g, C) {
  const rows = [];
  for (const b of C.bills) if (b.type === 'SALE') (b.lines || []).forEach(l => { if (l.gid === g.id && +l.price > 0) rows.push({ date: b.date, cid: b.cid, qty: l.qty, price: +l.price, u: l.u, no: b.no }); });
  try { const r = await api.histPrices(g.id, 30); for (const x of r.rows || []) if (x.type === 'SALE') rows.push(x); } catch (e) {}
  rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no)));
  const seen = new Set(), per = rows.filter(x => { const k = x.cid || '?'; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!box.isConnected) return rows;
  box.innerHTML = per.slice(0, 8).map(x => `<div class="row"><span>${esc(x.cid ? cdisp(C.ct[x.cid]) || '—' : '—')}<small class="muted">　${esc(slash(x.date))}・${fmtQ(x.qty)}</small></span><span class="go">${p2(x.price)}${x.u ? ' / ' + esc(x.u) : ''}</span></div>`).join('') || '<div class="row muted">沒有銷貨紀錄</div>';
  return rows;
}

// ---------- 修改庫存（盤點）：填實際數量，差異開一張其他入庫／其他出庫（跟電腦版「調整即時庫存」同一種做法） ----------
export function adjustStock(g, done) {
  const C = calc(); const whs = store.list('warehouses'); const wt0 = +g.wt > 0 ? +g.wt : ''; const est = wt0 === '' ? estWeight(g) : 0;
  const el = document.createElement('div'); el.className = 'sheet'; el.dataset.gid = g.id;   // data-gid：平板計算機「公斤換支數」抓單重用
  el.innerHTML = `<div class="sheet-hd"><button class="link" data-x>取消</button><b>盤點庫存</b><span style="width:40px"></span></div>
    <div class="card"><b>${esc(g.name)}</b><div class="muted mono">${esc(g.code)}${g.cntAt ? `・上次盤點 ${esc(slash(g.cntAt))}` : ''}</div></div>
    <div class="note" style="text-align:left">在「實際數量」填點到的數量，差異會自動開一張其他入庫或其他出庫補平，電腦版「庫存 › 出入庫」查得到。沒填的倉庫不調整。</div>
    <div class="card list">${whs.map(w => { const q = (C.stock[g.id] || {})[w.id] || 0; return `<div class="row"><div class="gm"><b>${esc(w.name)}</b><small>系統 ${fmtQ(q)} ${esc(g.unit || '')}・<span data-d="${w.id}">差異 —</span></small></div><input class="inl adjq" data-w="${w.id}" data-sys="${q}" inputmode="decimal" placeholder="${fmtQ(q)}" enterkeyhint="next" style="width:110px;border:1px solid var(--line);border-radius:10px;padding:8px 10px"></div>`; }).join('')}</div>
    <p style="margin:10px 0 0"><button type="button" class="btn ghost" id="calcT" style="width:100%">計算機（加總、公斤換支數）</button></p>
    <div class="card" id="calcB" hidden style="margin-top:8px;padding:10px;touch-action:manipulation;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none">
      <div id="calcE" class="mono" style="height:22px;line-height:22px;text-align:right;white-space:nowrap;overflow:hidden;direction:rtl;color:var(--muted)"></div>
      <div id="calcR" style="text-align:right;font-size:28px;font-weight:700;height:36px;line-height:36px;white-space:nowrap;overflow:hidden">0</div>
      <div id="calcK" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:8px">${['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '⌫', '＋'].map(k => `<button type="button" data-k="${k}" style="height:48px;font-size:20px;touch-action:manipulation;border:1px solid var(--line);border-radius:10px;background:var(--surface, transparent);color:inherit">${k}</button>`).join('')}
        <button type="button" data-k="C" style="height:48px;font-size:17px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--bad, #c00)">清除</button>
        <button type="button" data-k="kg" style="height:48px;font-size:15px;grid-column:span 2;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit">公斤 → 支數</button>
        <button type="button" data-k="=" style="height:48px;font-size:20px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit">＝</button></div>
      <div class="muted" id="calcN" style="font-size:13px;margin-top:6px;height:36px;line-height:18px;overflow:hidden"></div>
      <p style="margin:8px 0 0"><button type="button" class="btn" id="calcF">填入</button></p>
    </div>
    <div class="f" style="margin-top:10px"><label for="adw">單重 g／支（可以改，會存回商品資料）</label><input id="adw" inputmode="decimal" enterkeyhint="done" value="${esc(wt0)}" placeholder="${est ? '還沒登錄，自動估算約 ' + est : '還沒有單重，例如 2.5'}"></div>
    <div class="f" style="margin-top:10px"><label for="adn">原因（選填）</label><input id="adn" placeholder="例如：盤點、破損、樣品"></div>
    <div class="err" id="ade"></div>
    <p><button class="btn" id="ado">確認修改</button></p>`;
  document.body.append(el); document.body.classList.add('noscroll');
  const close = () => { el.remove(); document.body.classList.remove('noscroll'); };
  el.querySelector('[data-x]').onclick = close;
  const diffOf = t => t.value.trim() === '' ? null : Math.round(((+t.value.replace(/,/g, '') || 0) - (+t.dataset.sys || 0)) * 1000) / 1000;
  el.addEventListener('input', ev => { const t = ev.target; if (!t.classList.contains('adjq')) return; const d = diffOf(t); const sp = el.querySelector(`[data-d="${t.dataset.w}"]`); sp.textContent = d === null ? '差異 —' : `差異 ${d > 0 ? '+' : ''}${fmtQ(d)}`; sp.className = d > 0 ? 'good' : d < 0 ? 'bad' : ''; });
  // 計算機：一箱一箱加總（5000×7＋2873），或把秤到的公斤換成支數（× 1000 ÷ 單重）；算好按「填入」放進剛才點的那個倉庫
  { let expr = '', fresh = false, tgt = el.querySelector('.adjq'); const q = s => el.querySelector(s);
    const val = () => { let s = expr.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/＋/g, '+').replace(/[-+*/.]+$/, ''); if (!s || !/^[\d.+\-*/]+$/.test(s)) return null; try { const v = Function('"use strict";return (' + s + ')')(); return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null; } catch (e) { return null; } };
    const show = msg => { const v = val(); q('#calcE').textContent = '‎' + expr; q('#calcR').textContent = v === null ? '0' : fmtQ(v); q('#calcN').textContent = msg || ''; const w = whs.find(x => x.id === tgt?.dataset.w); q('#calcF').textContent = `填入 ${w ? w.name : ''}${v === null ? '' : '：' + fmtQ(v)}`; };
    el.addEventListener('focusin', ev => { if (ev.target.classList.contains('adjq')) { tgt = ev.target; show(); } });
    q('#calcT').onclick = () => { const b = q('#calcB'); b.hidden = !b.hidden; if (!b.hidden) { document.activeElement?.blur(); show(); b.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
    q('#calcB').addEventListener('dblclick', ev => ev.preventDefault()); let lastT = 0; q('#calcB').addEventListener('touchend', ev => { const n = Date.now(); if (n - lastT < 350 && ev.target.closest('button')) { ev.preventDefault(); ev.target.closest('button').click(); } lastT = n; }, { passive: false });
    q('#calcK').addEventListener('click', ev => { const k = ev.target.closest('[data-k]')?.dataset.k; if (!k) return; let msg = '';
      const wasFresh = fresh; fresh = false; if (wasFresh && /[\d.]/.test(k)) expr = '';   // 剛按過＝或換算：再按數字是重新算，按＋−×÷是接著算
      if (k === 'C') expr = '';
      else if (k === '⌫') expr = expr.slice(0, -1);
      else if (k === '=') { const v = val(); if (v !== null) { expr = String(v); fresh = true; } }
      else if (k === 'kg') { const v = val(); const w = +q('#adw').value.replace(/,/g, '') || est; if (v === null) msg = '先輸入秤到的公斤數'; else if (!(w > 0)) msg = '沒有單重，先在下面填單重 g／支'; else { const n = Math.round(v * 1000 / w); msg = `${fmtQ(v)} 公斤 × 1000 ÷ 單重 ${w} g ＝ ${fmtQ(n)} 支`; expr = String(n); fresh = true; } }
      else if ('÷×−＋'.includes(k)) { if (expr) expr = expr.replace(/[÷×−＋.]+$/, '') + k; }
      else if (k === '.') { if (!/\.\d*$/.test(expr)) expr += /\d$/.test(expr) ? '.' : '0.'; }
      else expr += k;
      show(msg); });
    q('#calcF').onclick = () => { const v = val(); if (v === null || !tgt) { show('先算出數字'); return; } tgt.value = String(v); tgt.dispatchEvent(new Event('input', { bubbles: true })); q('#calcB').hidden = true; tgt.scrollIntoView({ block: 'center', behavior: 'smooth' }); }; }
  el.querySelector('#ado').onclick = async ev => {
    const note = el.querySelector('#adn').value.trim(); const d0 = today(); const ops = []; const made = []; let filled = false;
    const wraw = el.querySelector('#adw').value.trim().replace(/,/g, '');
    if (wraw !== '' && !(+wraw > 0)) { el.querySelector('#ade').textContent = '單重要填大於 0 的數字（不知道就留空白）'; return; }
    const wtCh = wraw !== String(wt0);
    for (const t of el.querySelectorAll('.adjq')) {
      if (t.value.trim() !== '') filled = true;
      const d = diffOf(t); if (!d) continue;
      if (t.value.trim() !== '' && isNaN(+t.value.replace(/,/g, ''))) { el.querySelector('#ade').textContent = '數量要填數字'; return; }
      const type = d > 0 ? 'IN' : 'OUT'; const no = nextNo(type, d0, [...store.list('bills'), ...ops.map(o => o.data)]);
      ops.push({ col: 'bills', id: uid('b'), data: { type, no, date: d0, wid: t.dataset.w, lines: [{ gid: g.id, qty: Math.abs(d), price: 0 }], note: `盤點調整（手機）${note ? '：' + note : ''}`, createdAt: Date.now(), updatedAt: Date.now(), createdBy: store.user.id } });
      made.push(`${TYPES[type].name} ${no}（${d > 0 ? '+' : ''}${fmtQ(d)}）`);
    }
    if (!filled && !wtCh) { el.querySelector('#ade').textContent = '請填實際數量'; return; }
    // 有填數量＝盤過了：商品記下盤點日（盤點表看進度用）；單重有改就一起存回商品
    const g0 = store.get('goods', g.id) || g; const g1 = { ...plain(g0), updatedAt: Date.now() }; if (wtCh) g1.wt = wraw === '' ? '' : +wraw; if (filled) g1.cntAt = d0;
    ops.push({ col: 'goods', id: g.id, data: g1 });
    ev.target.disabled = true;
    try { await store.batch(ops); } catch (e) { el.querySelector('#ade').textContent = '儲存失敗：' + e.message; ev.target.disabled = false; return; }
    if (made.length) store.log('新增', `${made.join('、')}｜${g.name} 盤點調整（手機）`); else if (filled) store.log('修改', `${g.code} ${g.name} 盤點：數量相符（手機）`);
    if (wtCh) store.log('修改', `${g.code} ${g.name} 單重 ${wt0 === '' ? '（空白）' : wt0} → ${wraw === '' ? '（空白）' : wraw}（盤點，手機）`);
    close(); const t = document.getElementById('toast'); t.textContent = made.length ? '已修改庫存：' + made.join('、') : filled ? '數量相符，已記錄盤點' + (wtCh ? '，單重已更新' : '') : '單重已更新'; t.hidden = false; setTimeout(() => t.hidden = true, 3000); done();
  };
  // 數量按 Enter 跳到下一格（最後一格跳到單重），單重按 Enter 就儲存
  el.addEventListener('keydown', ev => { if (ev.key !== 'Enter') return; const t = ev.target;
    if (t.classList.contains('adjq')) { ev.preventDefault(); const all = [...el.querySelectorAll('.adjq')]; (all[all.indexOf(t) + 1] || el.querySelector('#adw')).focus(); }
    else if (t.id === 'adw') { ev.preventDefault(); t.blur(); el.querySelector('#ado').click(); } });
  setTimeout(() => el.querySelector('.adjq')?.focus(), 50);
}
