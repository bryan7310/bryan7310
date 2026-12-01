// 外框：登入、導覽、路由、全站搜尋、同步狀態
import { $, $$, esc, ls, debounce, money, qTerms, matchQ } from './core/util.js';
import { api } from './core/api.js';
import { store } from './core/store.js';
import { toast, icon, ICONS, modal, isTouch } from './core/ui.js';
import { MODULES } from './modules/index.js';
import { calc, goodsLabel, cdisp } from './core/calc.js';
import { preloadHist } from './modules/_bills.js';
import { watchVersion } from './core/newver.js';

let view = $('#view');
let current = null, currentMod = null, unsub = null;

// ---------- 主題 ----------
const theme = ls.get('zr.theme', 'auto');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
if (ls.get('zr.skin', 'desk') === 'desk') document.documentElement.dataset.skin = 'desk';   // 風格：desk＝工作台（預設）、ios＝經典

// ---------- 啟動 ----------
async function boot() {
  let st;
  try { st = await api.status(); } catch (e) { return showLogin('連不到伺服器，請確認伺服器程式有開著。'); }
  if (st.needSetup) return showSetup();
  try { await store.boot(); } catch (e) { if (e.status === 401) return showLogin(); return showLogin('載入資料失敗：' + e.message); }
  if (String(store.user?.login || '').toLowerCase() === 'tcl') { location.replace('/m/'); return; }   // 打包區平板帳號：只用平板版（/m/）
  $('#app').hidden = false;
  renderNav(); renderMe(); paintSync();
  store.subscribe(onChange);
  window.addEventListener('hashchange', route);
  route();
  setTimeout(() => preloadHist().then(() => store.emit(new Set(['hist']))), 1500);   // 舊系統進貨載好後成本會變：總覽毛利重算
}
function showLogin(msg) {
  $('#app').hidden = true;
  const el = document.createElement('div'); el.className = 'login'; el.id = 'login';
  el.innerHTML = `<form class="card" id="loginForm"><h1><span class="logo"></span>志瑞螺絲智能ERP</h1>
    ${msg ? `<div class="banner">${esc(msg)}</div>` : ''}
    <div class="f"><label for="lg">帳號</label><input id="lg" name="login" autocomplete="username" autofocus required></div>
    <div class="f"><label for="pw">密碼</label><input id="pw" name="pw" type="password" autocomplete="current-password" required></div>
    <div id="lgErr" class="muted" style="color:var(--bad)"></div>
    <button class="btn pri" type="submit" style="justify-content:center;padding:10px">登入</button></form>`;
  document.body.prepend(el);
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api.login($('#lg').value, $('#pw').value); el.remove(); await store.clearCache(); boot(); }
    catch (err) { $('#lgErr').textContent = err.message; }
  });
}
function showSetup() {
  $('#app').hidden = true;
  const el = document.createElement('div'); el.className = 'login'; el.id = 'login';
  el.innerHTML = `<form class="card" id="setupForm"><h1><span class="logo"></span>第一次使用</h1>
    <p class="muted" style="margin:0">伺服器還沒有任何帳號。請建立第一個帳號（管理者），之後可在「設定備份 → 帳號」新增其他人。</p>
    <div class="f"><label for="sn">姓名</label><input id="sn" name="name" required autofocus></div>
    <div class="f"><label for="sl">帳號（登入用，英數字）</label><input id="sl" name="login" autocomplete="username" required></div>
    <div class="f"><label for="sp">密碼（至少 8 碼）</label><input id="sp" name="pw" type="password" autocomplete="new-password" required minlength="8"></div>
    <div id="suErr" style="color:var(--bad)"></div>
    <button class="btn pri" type="submit" style="justify-content:center;padding:10px">建立並登入</button></form>`;
  document.body.prepend(el);
  $('#setupForm').addEventListener('submit', async e => {
    e.preventDefault();
    try { await api.setup($('#sn').value, $('#sl').value, $('#sp').value); el.remove(); boot(); }
    catch (err) { $('#suErr').textContent = err.message; }
  });
}

// ---------- 導覽 ----------
// 使用者自訂選單順序：存在設定 nav_order（每個帳號各自一份）；只在同一區塊（常用／業務／倉儲／財務／管理）內調整上下
const navOrder = () => (store.setting('nav_order') || {})[store.user?.id] || null;
function orderedModules() {
  const vis = MODULES.filter(m => !m.hidden); const ord = navOrder(); if (!ord) return vis;
  const secs = []; for (const m of vis) { const k = m.group || ''; let s = secs.find(x => x.k === k); if (!s) secs.push(s = { k, items: [] }); s.items.push(m); }
  const idx = id => { const i = ord.indexOf(id); return i < 0 ? 1e6 : i; };
  return secs.flatMap(s => s.items.map((m, i) => ({ m, i })).sort((a, b) => idx(a.m.id) - idx(b.m.id) || a.i - b.i).map(x => x.m));
}
let navSig = '';
function renderNav() {
  let g = null, h = ''; const list = orderedModules(); navSig = list.map(m => m.id).join(',');
  for (const m of list) {
    if (m.group && m.group !== g) { g = m.group; h += `<div class="grp" data-g="${esc(g)}" role="button" tabindex="0" title="點一下收合／展開這一類"><span class="gt">${esc(g)}</span><span class="gc"></span><span class="ga"></span></div>`; }
    h += `<a href="#${m.id}" data-m="${m.id}" data-g="${esc(m.group || '')}">${icon(ICONS[m.icon] || ICONS.plus)}<span>${esc(m.name)}</span></a>`;
  }
  $('#nav').innerHTML = h;
  // 分類可以收合（記在這台電腦）；收合時目前所在的頁面還是會顯示
  $$('#nav .grp').forEach(el => { const tg = () => { const f = new Set(ls.get('zr.nav.fold', [])); if (f.has(el.dataset.g)) f.delete(el.dataset.g); else f.add(el.dataset.g); ls.set('zr.nav.fold', [...f]); refreshNav(); }; el.onclick = tg; el.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); tg(); } }; });
  refreshNav();
}
window.addEventListener('zr-nav', () => refreshNav());   // 模組（例如接收傳真）未讀數變了
function refreshNav() {
  for (const m of MODULES) {
    const a = $(`#nav a[data-m="${m.id}"]`); if (!a) continue;
    a.toggleAttribute('aria-current', false); a.removeAttribute('aria-current');
    if (current === m.id) a.setAttribute('aria-current', 'page');
    let s = null; if (m.badge) { try { s = m.badge(); } catch (e) {} }
    let el = a.querySelector('.cnt');
    if (s && s.cnt) { if (!el) { el = document.createElement('span'); el.className = 'cnt'; a.append(el); } el.textContent = s.cnt; el.classList.toggle('alert', !!s.alert); }
    else if (el) el.remove();
  }
  const fold = new Set(ls.get('zr.nav.fold', []));
  for (const a of $$('#nav a[data-m]')) a.hidden = fold.has(a.dataset.g) && a.getAttribute('aria-current') !== 'page';
  for (const gEl of $$('#nav .grp')) {   // 收合的分類：標題右邊顯示裡面的待辦數量加總
    const f = fold.has(gEl.dataset.g); gEl.classList.toggle('fold', f);
    const n = f ? $$('#nav a[data-m] .cnt').filter(c => c.closest('a').dataset.g === gEl.dataset.g).reduce((t, c) => t + (+c.textContent || 0), 0) : 0;
    gEl.querySelector('.gc').textContent = n ? n : ''; gEl.querySelector('.ga').textContent = f ? '▸' : '▾';
  }
}
function navOrderDialog() {
  let list = orderedModules().map(m => m.id); const byId = id => MODULES.find(m => m.id === id); const sec = id => byId(id).group || '';
  modal({
    title: '調整左側選單順序', width: 440,
    body: '<p class="muted small" style="margin-top:0">用 ↑ ↓ 在同一個區塊裡調整上下順序。只影響你這個帳號，換電腦登入也一樣。</p><div id="noList" class="no-list"></div>',
    footer: '<button class="btn" id="noReset">恢復預設</button><span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="noOk">儲存</button>',
    onOpen(el, close) {
      const draw = () => {
        let g = null, h = '';
        list.forEach((id, i) => {
          const m = byId(id), k = sec(id);
          if (k !== g) { g = k; h += `<div class="no-grp">${esc(k || '常用')}</div>`; }
          const up = i > 0 && sec(list[i - 1]) === k, dn = i < list.length - 1 && sec(list[i + 1]) === k;
          h += `<div class="no-row">${icon(ICONS[m.icon] || ICONS.plus)}<span>${esc(m.name)}</span><span class="sp"></span><button type="button" class="btn xs" data-up="${i}" ${up ? '' : 'disabled'} aria-label="${esc(m.name)} 往上">↑</button><button type="button" class="btn xs" data-dn="${i}" ${dn ? '' : 'disabled'} aria-label="${esc(m.name)} 往下">↓</button></div>`;
        });
        $('#noList', el).innerHTML = h;
      };
      $('#noList', el).addEventListener('click', ev => {
        const u = ev.target.closest('[data-up]'), d = ev.target.closest('[data-dn]');
        if (u) { const i = +u.dataset.up; [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); }
        if (d) { const i = +d.dataset.dn; [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); }
      });
      $('#noReset', el).onclick = () => { list = MODULES.filter(m => !m.hidden).map(m => m.id); draw(); };
      $('#noOk', el).onclick = async () => {
        const all = { ...store.setting('nav_order') }; delete all.id; all[store.user.id] = list;
        await store.saveSetting('nav_order', all); close(); renderNav(); toast('已儲存選單順序');
      };
      draw();
    },
  });
}
function renderMe() {
  const ver = (import.meta.url.match(/\/v([0-9a-f]+)\//) || [])[1] || 'dev';
  $('#me').innerHTML = `<span>${esc(store.user.name)}<small class="muted" style="margin-left:6px;font-size:10px" title="網頁程式版本${isTouch() ? '（觸控裝置）' : ''}">v${ver.slice(-4)}${isTouch() ? '・觸控' : ''}</small></span><span class="sp"></span><button type="button" id="navOrderBtn" title="調整左側選單的上下順序">選單排序</button><button type="button" id="logoutBtn">登出</button>`;
  $('#navOrderBtn').onclick = () => { document.body.classList.remove('open'); navOrderDialog(); };
  $('#logoutBtn').onclick = async () => { await api.logout().catch(() => {}); await store.clearCache(); location.reload(); };
}
export function paintSync() {
  const s = $('#sync'); const st = store.state;
  s.className = 'sync ' + (st === 'live' ? (store.pending ? 'busy' : 'ok') : st === 'error' ? 'err' : '');
  s.querySelector('span').textContent = st === 'live' ? (store.pending ? '儲存中…' : '已同步') : st === 'error' ? store.msg : '連線中…';
}
$('#menuBtn').addEventListener('click', () => document.body.classList.toggle('open'));
$('#scrim').addEventListener('click', () => document.body.classList.remove('open'));
$('#nav').addEventListener('click', () => document.body.classList.remove('open'));

// ---------- 路由：#module/sub?params ----------
export function parseHash() {
  const raw = (location.hash || '#home').slice(1);
  const [path, qs] = raw.split('?');
  const [id, ...rest] = path.split('/');
  return { id: id || 'home', sub: rest.join('/'), params: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export const go = (id, sub, params) => { location.hash = '#' + id + (sub ? '/' + sub : '') + (params ? '?' + new URLSearchParams(params) : ''); };
function route() {
  const { id, sub, params } = parseHash();
  const m = MODULES.find(x => x.id === id) || MODULES[0];
  if (unsub) { unsub(); unsub = null; }
  if (currentMod && currentMod.destroy) { try { currentMod.destroy(); } catch (e) {} }
  current = m.id; currentMod = m;
  document.body.classList.remove('open');
  $('#modals').innerHTML = ''; document.querySelectorAll('.combo-list').forEach(x => x.remove());
  $('#crumb').innerHTML = `${esc(m.name)}${m.sub ? `<small>${esc(m.sub)}</small>` : ''}`;
  document.title = m.name + '｜志瑞螺絲智能ERP';
  $('#topActions').innerHTML = '';
  // 換一個全新的畫面容器：上一頁掛在容器上的事件（例如分頁按鍵）不會留到這一頁
  const fresh = view.cloneNode(false); view.replaceWith(fresh); view = fresh; view.addEventListener('click', tabClick);
  view.scrollTop = 0; window.scrollTo(0, 0);
  try { m.render(view, { sub, params, go }); }
  catch (e) { console.error(e); view.innerHTML = `<div class="banner">這個頁面發生錯誤：${esc(e.message)}</div>`; }
  refreshNav();
}
function onChange(changed) {
  paintSync();
  if (changed.has('settings') && orderedModules().map(m => m.id).join(',') !== navSig) renderNav();   // 選單順序在別台電腦改了
  refreshNav();
  if (currentMod && currentMod.onChange) { try { currentMod.onChange(changed); } catch (e) { console.error(e); } }
}
// 畫面內的分頁按鈕、tabs 等共用事件
function tabClick(e) {
  const t = e.target.closest('[data-tabs] button');
  if (t) { const box = t.closest('[data-tabs]'); box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === t)); box.dispatchEvent(new CustomEvent('tab', { bubbles: true, detail: { key: box.dataset.tabs, val: t.dataset.val } })); }
}
view.addEventListener('click', tabClick);

// ---------- 全站搜尋 ----------
const gq = $('#gq'), gres = $('#gres');
function gsearch() {
  const q = qTerms(gq.value);
  if (!q.length) { gres.hidden = true; return; }
  const C = calc();
  const out = [];
  const cs = store.list('contacts').filter(c => matchQ([c.code, c.name, c.short, ...(c.aliases || []), c.phone].join(' '), q)).slice(0, 6);
  if (cs.length) out.push(['客戶／供應商', cs.map(c => ({ href: `#master/${c.kind === 'S' ? 'suppliers' : 'customers'}?id=${c.id}`, label: c.name, sub: (c.kind === 'S' ? '供應商' : '客戶') + (c.code ? ' ' + c.code : '') }))]);
  const gs = store.list('goods').filter(g => matchQ(goodsLabel(g) + ' ' + (g.alias || '') + ' ' + (g.custName || '') + ' ' + (g.spec2 || ''), q)).slice(0, 8);
  if (gs.length) out.push(['商品', gs.map(g => ({ href: `#master/goods?id=${g.id}`, label: goodsLabel(g), sub: money(Object.values(C.stock[g.id] || {}).reduce((a, b) => a + b, 0)) + ' ' + (g.unit || '') }))]);
  const bs = store.list('bills').filter(b => matchQ(b.no + ' ' + (C.ct[b.cid]?.name || '') + ' ' + (b.note || ''), q)).slice(0, 6);
  if (bs.length) out.push(['單據', bs.map(b => ({ href: `#${b.type === 'SALE' || b.type === 'SALE_RET' ? 'sales' : b.type === 'PUR' || b.type === 'PUR_RET' || b.type === 'PO' ? 'purchase' : b.type === 'QUO' || b.type === 'RFQ' ? 'quotes' : b.type === 'SO' ? 'custorders' : 'stock'}?open=${b.id}`, label: `${b.no}`, sub: `${b.date} ${cdisp(C.ct[b.cid])}` }))]);
  const ps = store.list('pricing').filter(p => matchQ([p.name, p.spec, p.sup, p.code].join(' '), q)).slice(0, 6);
  if (ps.length) out.push(['查價', ps.map(p => ({ href: `#pricing?q=${encodeURIComponent(gq.value)}`, label: `${p.name} ${p.spec || ''}`, sub: p.sup }))]);
  gres.innerHTML = out.length ? out.map(([h, items]) => `<div class="gh">${h}</div>` + items.map(i => `<a href="${i.href}">${esc(i.label)}<small>${esc(i.sub || '')}</small></a>`).join('')).join('') : '<div class="gh">找不到</div>';
  gres.hidden = false;
}
gq.addEventListener('input', debounce(gsearch, 150));
gq.addEventListener('focus', () => { if (gq.value) gsearch(); });
gq.addEventListener('blur', () => setTimeout(() => { gres.hidden = true; }, 150));
// 滑鼠按住結果時不讓搜尋框失焦（不然清單 0.15 秒後收起，按久一點放開就點不到）；點下去才收起並跳頁
gres.addEventListener('mousedown', e => { if (e.target.closest('a')) e.preventDefault(); });
gres.addEventListener('click', e => { if (e.target.closest('a')) { gres.hidden = true; gq.blur(); } });
gq.addEventListener('keydown', e => { if (e.key === 'Escape') { gres.hidden = true; gq.blur(); } if (e.key === 'Enter') { const a = gres.querySelector('a'); if (a) { location.hash = a.getAttribute('href'); gres.hidden = true; gq.blur(); } } });
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); gq.focus(); gq.select(); } });

// 主題切換（設定頁會呼叫）
export function setTheme(v) { ls.set('zr.theme', v); if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; }
export const getTheme = () => ls.get('zr.theme', 'auto');
export function setSkin(v) { ls.set('zr.skin', v); if (v === 'desk') document.documentElement.dataset.skin = 'desk'; else delete document.documentElement.dataset.skin; }
export const getSkin = () => ls.get('zr.skin', 'desk');

boot();
watchVersion();   // 平台改版後提醒這個分頁重新整理
