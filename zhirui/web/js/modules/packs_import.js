// 包裝螺絲排程：從 Excel 匯入（2026-11-30 加）。
// 欄位用表頭名稱自動找：預交日期、客戶、料號／品名、數量、單位、備註；商品用料號、客料號、廠商料號、品名、同義品名去對，
// 也吃客戶給的未交貨報表（例如豐餘：採購文件、物料、短文、仍待交貨〈數量〉）：檔案沒有預交日期、客戶欄時，用匯入視窗裡填的那一個套用到整份；採購單號會寫進備註。
// 對不到的照樣匯入（當成自己打的品名，之後可以在排程裡改）。同一個商品、預交日期、數量、客戶已經有進行中的排程，預設不重複匯入。
import { esc, fmtQ, slash, today, toHalf, uid } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast, combo } from '../core/ui.js';
import { customers, cshort } from '../core/calc.js';
import { loadXlsx } from './purchase_import.js';

const COLS = {
  due: ['預交日期', '預交日', '交貨日期', '交期', '進廠日', '進廠日期', '出貨日期', '出貨日', '結關日', '日期'],
  cust: ['客戶', '客戶名稱', '客戶簡稱'],
  code: ['料號', '商品料號', '客料號', '客戶料號', '品號', '產品編號', '物料', '物料號碼', '料件編號'],
  name: ['商品', '品名', '品名規格', '商品名稱', '螺絲包', '機種', '短文', '物料說明', '說明'],
  qty: ['仍待交貨〈數量〉', '仍待交貨', '未交數量', '待交數量', '數量', '包數', '訂購數量', '排程數量', '需求數量'],
  unit: ['單位'],
  note: ['備註', '說明事項', '注意事項'],
  po: ['採購文件', '採購單號', '採購單', '訂單號碼', '訂單編號', 'PO'],
};
const H = s => toHalf(String(s ?? '')).replace(/\s+/g, '').replace(/[〈〉<>()（）:：]/g, '').toUpperCase();
const N = s => toHalf(String(s ?? '')).replace(/\s+/g, '').toUpperCase();
function findCols(head) {
  const hs = head.map(H); const out = {};
  for (const [k, names] of Object.entries(COLS)) {
    let i = -1;
    for (const n of names) { i = hs.findIndex((h, j) => h === H(n) && !Object.values(out).includes(j)); if (i >= 0) break; }
    if (i < 0) for (const n of names) { i = hs.findIndex((h, j) => h && h.includes(H(n)) && !Object.values(out).includes(j)); if (i >= 0) break; }
    if (i >= 0) out[k] = i;
  }
  return out;
}
const pad = n => String(n).padStart(2, '0');
/** Excel 的日期（Date、序號、2026/12/14、115/12/14、12/14）→ 2026-12-14 */
function toDate(v) {
  if (v instanceof Date && !isNaN(v)) { const d = new Date(v.getTime() + 12 * 3600 * 1000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  if (typeof v === 'number' && v > 30000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400 * 1000)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
  const s = toHalf(String(v ?? '')).trim(); let m = /^(\d{2,4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/.exec(s);
  if (m) { let y = +m[1]; if (y < 200) y += 1911; return `${y}-${pad(+m[2])}-${pad(+m[3])}`; }
  m = /^(\d{1,2})[\/\-.月](\d{1,2})日?$/.exec(s);
  if (m) { const t = today(); let y = +t.slice(0, 4); const d = `${y}-${pad(+m[1])}-${pad(+m[2])}`; return d < t.slice(0, 8) + '01' && +m[1] < +t.slice(5, 7) - 1 ? `${y + 1}-${pad(+m[1])}-${pad(+m[2])}` : d; }   // 沒寫年：已經過去兩個月以上的月份當成明年
  return '';
}
const num = v => typeof v === 'number' ? v : parseFloat(toHalf(String(v ?? '')).replace(/,/g, '')) || 0;

function goodsIndex() {
  const by = new Map(); const put = (k, g) => { k = N(k); if (k && !by.has(k)) by.set(k, g); };
  const gs = store.list('goods');
  for (const g of gs) put(g.code, g);
  for (const g of gs) { put(g.spec, g); put(g.spec2, g); put(g.vcode, g); for (const c of g.oldCodes || []) put(c, g); }
  for (const g of gs) put(g.name, g);
  for (const g of gs) for (const a of String(g.alias || '').split(/[,，、]/)) put(a, g);
  return by;
}
function custIndex() {
  const list = customers(true); const norm = s => N(s).replace(/股份有限公司|有限公司|\(股\)公司|公司|企業社|實業|企業|工業/g, '');
  return txt => { const k = norm(txt); if (!k) return null; return list.find(c => N(c.name) === N(txt) || N(c.short) === N(txt) || N(c.code) === N(txt)) || list.find(c => norm(c.name) === k || norm(c.short) === k || (c.aliases || []).some(a => norm(a) === k)) || list.find(c => norm(c.name).includes(k) || (norm(c.short) && k.includes(norm(c.short)))) || null; };
}

export async function packTemplateXlsx() {
  const XLSX = await loadXlsx();
  const ws = XLSX.utils.aoa_to_sheet([['預交日期', '客戶', '料號', '品名', '數量', '單位', '備註'], ['2026/12/14', '新能', 'Z21_C4MVJ', 'C4MVJ/C4MAC螺絲包13種(加強包裝含U)', 2500, '包', '新能 PO 202610.3-006'], ['2026/12/22', '新能', '', '螺絲包3種 (新款U型50MM)', 2029, '包', '料號可以不填，用品名對']]);
  ws['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 40 }, { wch: 9 }, { wch: 6 }, { wch: 34 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '包裝排程'); XLSX.writeFile(wb, '包裝螺絲排程匯入範本.xlsx');
}

export function importPacks() {
  let rows = [];
  modal({
    title: '匯入包裝螺絲排程（Excel）', width: 980,
    body: `<div style="display:grid;grid-template-columns:1fr 200px;gap:10px"><div class="f"><label for="pkiCust">① 客戶（選了就整份都算這個客戶；不選就看檔案裡的客戶欄）</label><div class="combo"><input id="pkiCust" placeholder="打字找客戶，例如 豐餘" autocomplete="off"></div><div class="od-vs" id="pkiChips" style="margin-top:6px"></div></div>
        <div class="f"><label for="pkiDue">② 預交日期（檔案沒有這一欄時用）</label><input type="date" id="pkiDue"></div></div>
      <div class="f" style="margin-top:10px"><label for="pkiFile">③ 選 Excel 檔（.xlsx／.xls／.csv）</label><input type="file" id="pkiFile" accept=".xlsx,.xls,.csv"></div>
      <p class="muted small" style="margin:6px 0 0">表頭要有：<b>數量</b>，以及<b>料號</b>（也可以是客料號）或<b>品名</b>；預交日期、客戶、單位、備註、採購單號可有可無，欄位順序不限。客戶給的未交貨報表（採購文件、物料、短文、仍待交貨數量）也可以直接匯。 <button type="button" class="link" id="pkiTpl">下載範本</button></p>
      <div id="pkiBody" style="margin-top:10px"></div>`,
    footer: '<span class="muted small" id="pkiSum"></span><span class="sp"></span><button class="btn" data-close>取消</button><button class="btn pri" id="pkiGo" disabled>匯入</button>',
    onOpen: (el, close) => {
      const $ = q => el.querySelector(q); const body = $('#pkiBody'); let defCid = '', defCtxt = '', parse = null;
      combo($('#pkiCust'), { items: () => customers().map(c => ({ id: c.id, label: c.short || c.name, sub: c.name, text: [c.code, c.name, c.short, ...(c.aliases || [])].join(' ') })), allowFree: true, onPick: it => { defCid = it.id; defCtxt = $('#pkiCust').value; chips(); parse && parse(); } });
      $('#pkiCust').addEventListener('change', () => { if ($('#pkiCust').value.trim() !== defCtxt.trim()) { defCid = ''; defCtxt = $('#pkiCust').value; chips(); } parse && parse(); });
      $('#pkiDue').addEventListener('change', () => parse && parse());
      // 常用客戶快選：排程裡出現過的客戶（多的排前面），加上豐餘
      const chips = () => {
        const cnt = {}; for (const o of store.list('packs')) if (o.cid && store.get('contacts', o.cid)) cnt[o.cid] = (cnt[o.cid] || 0) + 1;
        for (const c of customers()) if (/豐餘/.test(c.name) && !cnt[c.id]) cnt[c.id] = 0;
        const ids = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 8);
        $('#pkiChips').innerHTML = ids.map(id => `<button type="button" class="od-v${id === defCid ? ' on' : ''}" data-cc="${esc(id)}">${esc(cshort(id))}</button>`).join('') + (defCid ? '<button type="button" class="od-v" data-cc="">不指定</button>' : '');
        $('#pkiChips').querySelectorAll('[data-cc]').forEach(b => b.onclick = () => { defCid = b.dataset.cc; defCtxt = defCid ? cshort(defCid) : ''; $('#pkiCust').value = defCtxt; chips(); parse && parse(); });
      };
      chips();
      $('#pkiTpl').onclick = () => packTemplateXlsx().catch(e => toast('範本產生失敗：' + e.message));
      const draw = () => {
        body.innerHTML = rows.length ? `<div class="tw" style="max-height:52vh;overflow:auto"><table><thead><tr><th style="width:34px"></th><th>預交日期</th><th>客戶</th><th>商品</th><th class="n">數量</th><th>備註</th><th>狀態</th></tr></thead><tbody>${rows.map((r, i) => `<tr${r.err ? ' class="muted"' : ''}>
          <td>${r.err ? '' : `<input type="checkbox" data-i="${i}" ${r.on ? 'checked' : ''} aria-label="匯入這一筆">`}</td><td class="nowrap">${esc(r.due ? slash(r.due) : '')}</td><td>${esc(r.cid ? cshort(r.cid) : r.cust)}${r.cust && !r.cid ? ' <span class="pill warn">沒對到客戶</span>' : ''}</td>
          <td>${esc(r.g ? r.g.name : r.prod)}${r.g ? `<div class="muted small mono">${esc(r.g.code || '')}</div>` : ''}</td><td class="n nowrap">${r.qty ? fmtQ(r.qty) : ''} ${esc(r.unit)}</td><td class="small">${esc(r.note)}</td>
          <td class="nowrap">${r.err ? `<span class="pill bad">${esc(r.err)}</span>` : r.dup ? '<span class="pill warn">已經有這筆排程</span>' : r.g ? '<span class="pill ok">新增</span>' : '<span class="pill warn">沒對到商品，照品名匯入</span>'}</td></tr>`).join('')}</tbody></table></div>` : '';
        body.querySelectorAll('[data-i]').forEach(cb => cb.onchange = () => { rows[+cb.dataset.i].on = cb.checked; sum(); });
        sum();
        function sum() { const n = rows.filter(r => r.on && !r.err).length; $('#pkiSum').textContent = rows.length ? `檔案 ${rows.length} 筆・要匯入 ${n} 筆${rows.some(r => r.err) ? `・${rows.filter(r => r.err).length} 筆有問題不會匯入` : ''}${rows.some(r => r.dup) ? `・${rows.filter(r => r.dup).length} 筆已經有了（預設不勾）` : ''}` : ''; $('#pkiGo').disabled = !n; }
      };
      let sheets = null;
      $('#pkiFile').onchange = async ev => {
        const f = ev.target.files[0]; if (!f) return; rows = []; sheets = null; body.innerHTML = '<div class="muted">讀取中…</div>';
        try {
          const XLSX = await loadXlsx(); const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
          sheets = wb.SheetNames.map(n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
          parse();
        } catch (e) { body.innerHTML = `<div class="banner warn">讀不了這個檔案：${esc(e.message || String(e))}</div>`; }
      };
      parse = () => {
        if (!sheets) return; const keepOff = new Set(rows.filter(r => !r.on).map(r => r.key)); rows = [];
        try {
          let aoa = null, hi = -1, col = null;
          for (const sh of sheets) { for (let i = 0; i < Math.min(sh.length, 15); i++) { const c = findCols(sh[i] || []); if (c.qty !== undefined && (c.code !== undefined || c.name !== undefined)) { aoa = sh; hi = i; col = c; break; } } if (aoa) break; }
          if (!aoa) { body.innerHTML = '<div class="banner warn">找不到表頭：前 15 列裡要有一列同時有「數量」，以及「料號」或「品名」。可以按上面的「下載範本」看格式。</div>'; $('#pkiGo').disabled = true; $('#pkiSum').textContent = ''; return; }
          const GI = goodsIndex(); const findCust = custIndex(); const cell = (r, k) => col[k] === undefined ? '' : r[col[k]];
          const act = store.list('packs').filter(o => !(o.steps || {}).done);
          let lastCust = ''; const dDue = $('#pkiDue').value, dCust = $('#pkiCust').value.trim(); let k = 0;
          for (const r of aoa.slice(hi + 1)) {
            const code = String(cell(r, 'code') ?? '').trim(), name = String(cell(r, 'name') ?? '').trim(); if (!code && !name && !num(cell(r, 'qty'))) continue;
            let cust = String(cell(r, 'cust') ?? '').trim(); if (cust) lastCust = cust; else cust = col.cust !== undefined ? lastCust : '';   // 客戶欄合併儲存格：空白沿用上一列
            if (col.cust === undefined || defCid) cust = dCust;
            const g = GI.get(N(code)) || GI.get(N(name)) || null; const c = defCid ? store.get('contacts', defCid) : cust ? findCust(cust) : null;
            const due = (col.due !== undefined && toDate(cell(r, 'due'))) || dDue, qty = num(cell(r, 'qty')); const po = String(cell(r, 'po') ?? '').trim();
            const o = { due, qty, unit: String(cell(r, 'unit') ?? '').trim() || g?.unit || '', note: [po ? '採購單 ' + po : '', String(cell(r, 'note') ?? '').trim()].filter(Boolean).join('｜'), g, key: k++, prod: name || code, cid: c?.id || '', cust: c ? c.name : cust, on: true };
            o.err = !(code || name) ? '沒有料號和品名' : !(qty > 0) ? '數量不對' : !due ? (col.due === undefined ? '請先在上面填預交日期' : '預交日期看不懂') : '';
            o.dup = !o.err && act.some(x => (g ? x.gid === g.id : !x.gid && N(x.prod) === N(o.prod)) && x.due === due && num(x.qty) === qty && (x.cid || '') === o.cid && (!po || String(x.note || '').includes(po)));
            if (o.dup || keepOff.has(o.key)) o.on = false;
            rows.push(o);
          }
          if (!rows.length) body.innerHTML = '<div class="banner warn">表頭下面沒有資料。</div>';
          draw();
        } catch (e) { body.innerHTML = `<div class="banner warn">讀不了這個檔案：${esc(e.message || String(e))}</div>`; }
      };
      $('#pkiGo').onclick = async ev => {
        const list = rows.filter(r => r.on && !r.err); if (!list.length) return;
        ev.target.disabled = true;
        const now = new Date().toISOString();
        const ops = list.map(r => ({ col: 'packs', id: uid('pk'), data: { gid: r.g?.id || '', prod: r.g ? r.g.name : r.prod, qty: String(r.qty), unit: r.unit, due: r.due, cid: r.cid, cust: r.cust, note: r.note, date: today(), steps: {}, logs: [], created: now, src: 'excel' } }));
        try { await store.batch(ops); } catch (e) { ev.target.disabled = false; return toast('匯入失敗：' + (e.message || e)); }
        store.log('包裝螺絲', `Excel 匯入排程 ${list.length} 筆（${list.slice(0, 3).map(r => (r.g ? r.g.name : r.prod).slice(0, 14) + ' ' + fmtQ(r.qty)).join('、')}${list.length > 3 ? '…' : ''}）`);
        toast(`已匯入 ${list.length} 筆排程`); close();
      };
    },
  });
}
