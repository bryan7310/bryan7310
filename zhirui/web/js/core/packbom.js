// 包裝排程 → 看這個螺絲包的配方（goods.bom）：每包幾個、這筆排程共需多少、還要用多少、零件庫存夠不夠。
// 電腦版「包裝螺絲」（modules/packs.js）和 App／平板「包裝排程」（m/packlist.js）共用。
import { store } from './store.js';
import { calc } from './calc.js';

const num = v => parseFloat(String(v ?? '').replace(/,/g, '')) || 0;
/** o：一筆包裝排程。回傳 { g, need, left, labor, rows: [{ gid, name, code, unit, per, total, rest, stock, cust, short }] }；沒有配方 rows 是空的 */
export function packBom(o) {
  const g = o.gid ? store.get('goods', o.gid) : null; const need = num(o.qty);
  const got = (o.logs || []).reduce((a, l) => a + num(l.qty), 0); const left = Math.max(0, +(need - got).toPrecision(10));
  const C = calc(); const r4 = v => +(+v).toPrecision(10);
  const rows = (g?.bom || []).map(x => {
    const p = x.gid ? store.get('goods', x.gid) : null; const per = +x.qty || 0; const st = C.stock[x.gid] || {};
    const stock = x.cust && g.cwid ? (st[g.cwid] || 0) : Object.values(st).reduce((a, b) => a + b, 0);
    const rest = r4(per * left);
    return { gid: x.gid, name: p?.name || '（零件已刪除）', code: p?.code || '', unit: p?.unit || '', per, total: r4(per * need), rest, stock, cust: !!x.cust, short: !(o.steps || {}).done && rest > 0 && stock < rest };
  });
  return { g, need, left, labor: +g?.labor || 0, rows };
}

/** 這筆排程的包裝資料：單重（g）、一包幾支、尾數。排程自己填過的優先，沒有就用商品資料的；尾數沒填過＝數量除以一包的餘數（電腦版導入豐餘標籤、App／平板包裝排程共用） */
export function packInfo(o) {
  const gg = (o.gid && store.get('goods', o.gid)) || {}; const need = parseFloat(String(o.qty ?? '').replace(/,/g, '')) || 0;
  const got = (o.logs || []).reduce((a, l) => a + (parseFloat(String(l.qty ?? '').replace(/,/g, '')) || 0), 0); const left = Math.max(0, +(need - got).toPrecision(10));   // 預設用「還沒包的」來算
  const own = k => o[k] != null && o[k] !== '';
  const wt = own('wt') ? +o.wt : +gg.wt > 0 ? +gg.wt : ''; const pack = own('pack') ? +o.pack : +gg.pack > 0 ? +gg.pack : '';
  // 幾包：沒填＝還沒包的全部（整包數）；現場可以改成這次要包的包數（例如今天只出 20 包），尾數沒另外填就當 0
  const bags = pack > 0 ? (own('bags') ? +o.bags : Math.floor(left / pack)) : 0;
  const tail = own('tail') ? +o.tail : pack > 0 ? (own('bags') ? 0 : +(left % pack).toPrecision(10)) : '';
  const total = pack > 0 ? +(bags * pack + (+tail || 0)).toPrecision(10) : left;
  return { wt, pack, bags, tail, full: bags, total, need, left, got };
}

/** 品名中的數字：「盤頭內六角單階螺絲4*10 耐落」→ 4*10（跟標籤列印 labels.js 的 lblNum 一樣，放這裡給 App 用） */
function nameNum(name) {
  const s = String(name || '').replace(/[＊×xX]/g, '*').replace(/／/g, '/');
  const m = s.match(/\d+(?:\.\d+)?(?:\/\d+)?(?:-\d+(?:\/\d+)?)?(?:\s*\*\s*\d+(?:\.\d+)?(?:\/\d+)?(?:-\d+(?:\/\d+)?)?)+/);
  if (m) return m[0].replace(/\s+/g, ''); const n = s.match(/\d+(?:\.\d+)?(?:\/\d+)?/); return n ? n[0] : '';
}
/** 排程備註裡的採購單號（匯入時寫成「採購單 3200086817」） */
export const packPo = o => (/採購單\s*([0-9A-Za-z\-]+)/.exec(String(o?.note || '')) || [])[1] || '';
/** 一筆豐餘標籤（labels 集合，type fy）的資料。mem：一筆排程，或合併一起包的幾筆（採購單號用預交日期最早那筆的，數量用合計） */
export function fyLabelData(mem, gtail) {
  const list = (Array.isArray(mem) ? mem : [mem]).slice().sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const first = list[0]; const g = store.get('goods', first.gid); if (!g) return null;
  const V = list.length > 1 ? { ...first, qty: String(list.reduce((a, o) => a + (parseFloat(String(o.qty ?? '').replace(/,/g, '')) || 0), 0)), tail: gtail ?? first.gtail, bags: first.gbags, logs: list.flatMap(o => o.logs || []) } : first;
  const P = packInfo(V);
  return { type: 'fy', gid: first.gid, billNo: '', packId: first.id, packIds: list.map(o => o.id), name: g.name, pn: String(g.spec || ''), spec: nameNum(g.name), po: packPo(list.find(o => packPo(o)) || first), qty: String(Math.round(P.total || 0)), wt: P.wt || '', pack: P.pack || '', at: Date.now() };
}
