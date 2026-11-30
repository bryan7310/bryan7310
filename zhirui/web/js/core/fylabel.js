// 豐餘標籤（50×40 mm）的排版：平板／App 的包裝排程直接印用。版面跟電腦版「標籤列印 › 豐餘標籤」（modules/labels.js 的 printFy）一樣，改版面時兩邊要一起改。
import { esc } from './util.js';

const kg = n => String(Math.round(n * 1000) / 1000);
/** 依每包數量拆成多張：28000 支、每包 3000 → 9 張 3000、1 張 1000 */
export function fySplit(it) { const q = Math.round(+it.qty || 0), p = Math.round(+it.pack || 0); if (q <= 0) return []; if (p <= 0 || p >= q) return [{ n: 1, q }]; const full = Math.floor(q / p), r = q - full * p; const out = [{ n: full, q: p }]; if (r > 0) out.push({ n: 1, q: r }); return out; }
export const fyCount = items => items.reduce((a, it) => a + fySplit(it).reduce((x, s) => x + s.n, 0), 0);
const FIT = `<script>window.addEventListener('load',()=>{document.querySelectorAll('.lb>div').forEach(r=>{const w=r.clientWidth,s=r.scrollWidth;if(s>w){r.style.overflow='visible';r.style.transform='scaleX('+(w/s).toFixed(3)+')';}});});<\/script>`;
/** items：labels 集合裡 type fy 的資料。回傳 { css, html, n }；有缺單重／每包數量／數量的回傳 { bad } */
export function fyDoc(items, { date, vendor }) {
  const bad = items.find(it => !(+it.wt > 0) || !(+it.pack > 0) || !(+it.qty > 0)); if (bad) return { bad };
  const md = String(date).split('-'); const d = `${+md[1]}/${+md[2]}`; let html = ''; let n = 0;
  for (const it of items) for (const s of fySplit(it)) for (let k = 0; k < s.n; k++) { n++; html += `<div class="lb"><div><b>廠商:</b><i class="red">${esc(vendor)}</i></div><div><b>交貨:</b><i class="red">${esc(d)}</i></div><div><b>單號:</b><i>${esc(it.po)}</i></div><div><b>數量:</b><i>${s.q}</i></div><div class="w"><b>料號:</b><i>${esc(it.pn)}</i></div><div class="w"><b>短文:</b><i>${esc(it.spec)}</i></div><div><b>單重(g):</b><i>${+it.wt}</i></div><div><b>檢驗日期:</b></div><div><b>總重(kg):</b><i>${kg(+it.wt * s.q / 1000)}</i></div><div><b>檢驗標章:</b></div></div>`; }
  const css = `@page{size:50mm 40mm;margin:0}*{box-sizing:border-box}body{margin:0;color:#000;font-family:"Microsoft JhengHei","微軟正黑體","PingFang TC","Noto Sans TC",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.lb{width:50mm;height:40mm;padding:2mm 1.6mm;display:grid;grid-template-columns:27.5mm 1fr;grid-template-rows:repeat(6,1fr);align-items:center;column-gap:.6mm;page-break-after:always;overflow:hidden;font-size:9.5pt;line-height:1}.lb:last-child,.lb:not(:has(~ .lb)){page-break-after:auto}
.lb>div{white-space:nowrap;overflow:hidden;transform-origin:left center}.lb .w{grid-column:1/3}.lb b{color:#e00;font-weight:900}.lb i{font-style:normal;color:#000;font-weight:bold;margin-left:.4mm;font-variant-numeric:tabular-nums;-webkit-text-stroke:.15pt #000}.lb i.red{color:#e00;-webkit-text-stroke:.15pt #e00}`;
  return { css, html: html + FIT, n };
}
/** 把每張標籤轉 90°（標籤機進紙方向是 40 mm 寬）：紙張寬高對調，每張外面包一層。rot：left／right／none */
export function rotatedDoc(css, bodyHtml, rot) {
  const pg = /@page\s*\{\s*size:\s*([\d.]+)mm\s+([\d.]+)mm/.exec(css);
  if (rot === 'none' || !pg) return [css, bodyHtml];
  const W = +pg[1], H = +pg[2];
  const tf = rot === 'left' ? `top:${W}mm;left:0;transform:rotate(-90deg)` : `top:0;left:${H}mm;transform:rotate(90deg)`;
  const c2 = css.replace(pg[0], `@page{size:${H}mm ${W}mm`) + `.zrrot{position:relative;width:${H}mm;height:${W}mm;overflow:hidden;page-break-after:always;break-after:page}.zrrot:last-of-type{page-break-after:auto;break-after:auto}.zrrot>*{position:absolute;${tf};transform-origin:0 0;margin:0!important;page-break-after:auto!important;break-after:auto!important}`;
  const t = document.createElement('template'); t.innerHTML = bodyHtml;
  for (const n of [...t.content.children]) { if (n.tagName === 'SCRIPT') continue; const w = document.createElement('div'); w.className = 'zrrot'; n.replaceWith(w); w.append(n); }
  return [c2, t.innerHTML];
}
