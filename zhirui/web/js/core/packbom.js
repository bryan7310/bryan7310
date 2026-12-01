// 包裝排程 → 看這個螺絲包的配方（goods.bom）：每包幾個、這筆排程共需多少、還要用多少、零件庫存夠不夠。
// 電腦版「包裝螺絲」（modules/packs.js）和 App／平板「包裝排程」（m/packlist.js）共用。
import { store } from './store.js';
import { calc } from './calc.js';
import { fyCount } from './fylabel.js';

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

/** 品名中的數字：「盤頭內六角單階螺絲4*10 耐落」→ 4*10；「法蘭螺帽M3 白鐵」→ M3（跟標籤列印 labels.js 的 lblNum 一樣，放這裡給 App 用） */
function nameNum(name) {
  const s = String(name || '').replace(/[＊×xX]/g, '*').replace(/／/g, '/');
  const m = s.match(/\d+(?:\.\d+)?(?:\/\d+)?(?:-\d+(?:\/\d+)?)?(?:\s*\*\s*\d+(?:\.\d+)?(?:\/\d+)?(?:-\d+(?:\/\d+)?)?)+/);
  const r = m || s.match(/\d+(?:\.\d+)?(?:\/\d+)?/); if (!r) return '';
  return (/[MmＭｍ]/.test(s[r.index - 1] || '') ? 'M' : '') + r[0].replace(/\s+/g, '');   // 數字前面是 M 就留著（法蘭螺帽M3 → M3；2026-12-01 使用者要的）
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

// ---- 包裝登記（packs.logs）跟豐餘標籤佇列（labels，type fy）的對應 ----
//   登記紀錄有 id；標籤的 lid 記它是哪一次登記的。刪除／修改登記、退回要包裝時，標籤跟著刪掉或改數量（App／平板 m/packlist.js、電腦版 modules/packs.js 共用）。
/** 這張豐餘標籤是哪幾筆排程送的 */
export const fyIds = x => (x.packIds && x.packIds.length ? x.packIds : x.packId ? [x.packId] : []);
/** 這張標籤只屬於 ids 這幾筆排程（沒有混到別筆） */
export const fyOnly = (x, ids) => { const p = fyIds(x); return p.length > 0 && p.every(i => ids.includes(i)); };
/** 標籤資料缺什麼（缺了不能印）；齊全回傳空字串 */
export const fyBad = x => !(+x.qty > 0) ? '沒有數量' : !(+x.wt > 0) ? '沒有單重' : !(+x.pack > 0) ? '沒填一包幾支' : '';
/** 這幾筆排程送出去、還在佇列裡的豐餘標籤 */
export const fySent = ids => store.list('labels').filter(x => x.type === 'fy' && fyIds(x).some(i => ids.includes(i)));
/** 同一次登記（同一個 id；合併登記會分在幾張排程上）的數量合計。skip(p, i)：不算進去的那幾筆 */
export const lidSum = (lid, skip) => store.list('packs').reduce((a, p) => a + (p.logs || []).reduce((b, l, i) => b + (l.id === lid && !(skip && skip(p, i)) ? num(l.qty) : 0), 0), 0);
/** 登記改成合計 sum 以後，對到這次登記的標籤怎麼動：0＝刪掉，其他＝改數量（印過的要重印）。回傳 { ops, n, prN（已經印出去的張數） } */
export function labelSync(lid, sum, skipIds) {
  const L = lid ? store.list('labels').filter(x => x.type === 'fy' && x.lid === lid && !(skipIds && skipIds.has(x.id))) : [];
  const prN = fyCount(L.filter(x => x.printedAt));
  const ops = L.map(x => { if (!(sum > 0)) return { col: 'labels', id: x.id, delete: true }; const { id, printedAt, pj, pjAt, ...r } = x; return { col: 'labels', id: x.id, data: { ...r, qty: String(Math.round(sum)) } }; });
  return { ops, n: L.length, prN };
}
/** 「已完成」退回要包裝：登記紀錄全部撤回、只屬於這筆的豐餘標籤從佇列刪掉；合併標籤扣掉這筆的數量。回傳要寫入的 ops 和給使用者看的數字 */
export function undoPlan(o) {
  const logs = o.logs || []; const got = logs.reduce((a, l) => a + num(l.qty), 0);
  const mine = fySent([o.id]).filter(x => fyOnly(x, [o.id])); const mineIds = new Set(mine.map(x => x.id));
  const ops = mine.map(x => ({ col: 'labels', id: x.id, delete: true })); let sharedN = 0, sharedPr = 0;
  for (const lid of new Set(logs.map(l => l.id).filter(Boolean))) { const S = labelSync(lid, lidSum(lid, p => p.id === o.id), mineIds); ops.push(...S.ops); sharedN += S.n; sharedPr += S.prN; }
  const d = { ...o, logs: [], steps: { ...(o.steps || {}), done: false, pack: false } }; delete d.steps.doneAt; delete d.steps.doneTime; for (const k of ['bags', 'tail', 'gbags', 'gtail', 'id']) delete d[k];
  ops.unshift({ col: 'packs', id: o.id, data: d });
  return { ops, logsN: logs.length, got, mineN: mine.length, unN: mine.filter(x => !x.printedAt).length, prN: fyCount(mine.filter(x => x.printedAt)), sharedN, sharedPr };
}
/** 退回要包裝的確認文字（u：單位） */
export function undoText(name, P, u) {
  return [`「${name}」退回要包裝？`,
    P.logsN ? `・登記紀錄 ${P.logsN} 筆（共 ${P.got.toLocaleString()} ${u}）會一起撤回，已包數量歸零，包好再重新登記。` : '',
    P.unN ? `・還沒印的豐餘標籤 ${P.unN} 筆會從標籤佇列刪掉。` : '',
    P.prN ? `・豐餘標籤已印 ${P.prN} 張，請撕掉作廢（佇列裡那幾筆也會刪掉）。` : '',
    P.sharedN ? `・合併標籤 ${P.sharedN} 筆（含別張採購單）會扣掉這張的數量${P.sharedPr ? `，已印的 ${P.sharedPr} 張請撕掉重印` : ''}。` : ''].filter(Boolean).join('\n');
}
