// 改前改後紀錄：伺服器每次存檔比對新舊資料（/api/audit），這裡顯示「哪張單、哪一欄、從什麼改成什麼」
import { esc } from '../core/util.js';
import { store } from '../core/store.js';
import { api } from '../core/api.js';
import { TYPES } from '../core/calc.js';

const COLS = { bills: '單據', goods: '商品', contacts: '客戶廠商', receivables: '應收', payables: '應付', invoices: '銷項發票', purch_invoices: '進項發票', checks_in: '客票', checks_out: '開出支票', orders: '訂貨排程', packs: '包裝排程', pricing: '查價', pricing_cats: '查價分類', settings: '設定', accounts: '帳戶', warehouses: '倉庫', labels: '標籤', mail: '郵寄', discounts: '折扣', drawings: '圖面' };
const ACT = { create: ['新增', 'ok'], update: ['修改', 'blue'], delete: ['刪除', 'bad'], restore: ['還原', 'ok'] };
const F = {
  no: '單號', date: '日期', cid: '客戶／廠商', note: '備註', memo: '備註', qty: '數量', price: '單價', gid: '商品', u: '單位', unit: '單位', wt: '單重', rate: '換算',
  txt: '品名文字', disc: '折扣', tax: '稅', wid: '倉庫', paid: '已付', aid: '帳戶', invNo: '發票號碼', noInv: '不開發票', type: '單據種類', deliv: '送貨',
  name: '名稱', code: '料號／代號', spec: '規格', cat: '分類', purPrice: '進價', salePrice: '售價', cost: '成本', safety: '安全庫存', pack: '一包幾支', alias: '同義品名',
  addr: '地址', phone: '電話', fax: '傳真', taxId: '統編', person: '聯絡人', short: '簡稱', payMethod: '付款方式', monthEnd: '整月結', inactive: '停用',
  ym: '月份', amt: '金額', recAmt: '收款金額', rec: '已收', recDate: '收款日', due: '到期日', pay: '付款', payDate: '付款日', dueDate: '到期日', method: '方式', chk: '支票',
  untaxed: '未稅', buyer: '買受人', void: '作廢', amount: '金額', bank: '銀行', acct: '帳號', closed: '結案', received: '已轉進貨', cpo: '客戶採購單號', attn: '收件人',
};
const goodsName = id => store.get('goods', id)?.name || id;
function label(r) {
  const d = store.get(r.col, r.id) || r.changes?._old || {};
  if (r.col === 'bills') return `${TYPES[d.type]?.name || '單據'} ${d.no || ''}${d.cid ? '｜' + (store.get('contacts', d.cid)?.name || '') : ''}`;
  if (r.col === 'goods') return d.name || r.id;
  if (r.col === 'contacts') return d.name || r.id;
  if (r.col === 'receivables') return `應收 ${d.ym || ''}｜${d.cust || store.get('contacts', d.cid)?.name || ''}`;
  if (r.col === 'payables') return `應付 ${d.ym || ''}｜${d.vendor || store.get('contacts', d.cid)?.name || ''}`;
  if (r.col === 'invoices' || r.col === 'purch_invoices') return `${COLS[r.col]} ${d.no || ''}${d.name || d.buyer ? '｜' + (d.name || d.buyer) : ''}`;
  return `${COLS[r.col] || r.col}${d.name || d.no ? ' ' + (d.name || d.no) : ''}`;
}
function fieldName(path) {   // lines[2].price → 第 3 行 單價
  return path.replace(/^(\w+)\[(\d+)\]\.?/, (m, k, i) => (k === 'lines' ? `第 ${+i + 1} 行 ` : `${F[k] || k} 第 ${+i + 1} 筆 `))
    .replace(/[A-Za-z_]\w*/g, k => F[k] || k);
}
const show = (k, v) => v === null || v === undefined || v === '' ? '（空）' : v === true ? '是' : v === false ? '否' : /(^|\.)gid$/.test(k) ? goodsName(v) : /(^|\.)cid$/.test(k) ? (store.get('contacts', v)?.name || v) : String(v);
function changesHtml(r) {
  if (r.action === 'create') return '<span class="muted">新增</span>';
  if (r.action === 'restore') return '<span class="muted">從刪除狀態還原</span>';
  if (r.action === 'delete') return '<span class="muted">刪除前的資料已保留，需要時可以救回</span>';
  return Object.entries(r.changes || {}).map(([k, [a, b]]) => `<div><b>${esc(fieldName(k))}</b>：<span style="color:var(--bad,#c33);text-decoration:line-through">${esc(show(k, a))}</span> → <span style="color:var(--ok,#282)">${esc(show(k, b))}</span></div>`).join('');
}
export async function auditPanel(box) {
  const st = { col: '', q: '', rows: [], total: 0 };
  box.innerHTML = `<div class="tools" style="flex-wrap:wrap;gap:6px"><select id="auCol"><option value="">全部資料</option>${Object.entries(COLS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><input id="auQ" placeholder="找單號、品名、客戶…" style="min-width:180px"><span class="sp"></span><span class="muted" id="auN"></span></div><p class="muted" style="margin:0">從這次更新開始記：每次存檔記下哪幾欄從什麼改成什麼（<s style="color:#c33">紅色</s>是改前、<span style="color:#282">綠色</span>是改後）；刪除的資料整份保留。</p><div class="tw" id="auBox"><p class="muted">載入中…</p></div>`;
  const $b = box.querySelector('#auBox');
  const draw = () => {
    const terms = st.q.trim().toLowerCase().split(/[\s,，]+/).filter(Boolean);
    const rows = st.rows.map(r => ({ r, lb: label(r) })).filter(({ r, lb }) => !terms.length || terms.every(t => (lb + ' ' + JSON.stringify(r.changes || '')).toLowerCase().includes(t)));
    box.querySelector('#auN').textContent = `最近 ${st.rows.length} 筆${st.total > st.rows.length ? `（共 ${st.total} 筆）` : ''}`;
    $b.innerHTML = `<table><thead><tr><th>時間</th><th>誰</th><th>動作</th><th>資料</th><th>改了什麼</th></tr></thead><tbody>${rows.map(({ r, lb }) => `<tr><td class="nowrap muted">${new Date(r.ts).toLocaleString('zh-TW', { hour12: false })}</td><td class="nowrap">${esc(store.users.find(u => u.id === r.uid)?.name || '')}</td><td><span class="pill ${ACT[r.action]?.[1] || ''}">${ACT[r.action]?.[0] || esc(r.action)}</span></td><td>${esc(lb)}</td><td>${changesHtml(r)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">還沒有紀錄</td></tr>'}</tbody></table>`;
  };
  const load = async () => {
    try { const j = await api.get('/api/audit?limit=500' + (st.col ? '&col=' + st.col : '')); st.rows = j.rows; st.total = j.total; draw(); }
    catch (e) { $b.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  };
  box.querySelector('#auCol').onchange = e => { st.col = e.target.value; load(); };
  box.querySelector('#auQ').oninput = e => { st.q = e.target.value; draw(); };
  await load();
}
