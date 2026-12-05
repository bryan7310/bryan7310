// 圖面繪製 › 一句話出圖：把「頭型＋規格＋長度＋材質」送到伺服器（/api/screwdraw），
// 由主機上的螺絲繪圖程式（D:\AI\螺絲繪圖）出 PNG／PDF／DXF；下面嵌互動版，可以用滑鼠拖紅點調尺寸再重畫。
import { esc } from '../core/util.js';
import { api } from '../core/api.js';
import { toast } from '../core/ui.js';

const HEADS = ['六角螺絲', '圓柱頭內六角', '皿頭內六角', '圓頭內六角', '圓頭十字', '皿頭十字', '大扁頭十字', '六角鐵板牙', '六角華司面鐵板牙'];
const SIZES = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', 'M18', 'M20', 'M22', 'M24', '1/4', '5/16', '3/8', '7/16', '1/2', '5/8', '3/4', '7/8', '1'];
const st = { text: '', style: 'A', no: '', cust: '', client: '', step: false, res: null, busy: false, err: '' };
// 匯入圖檔（客戶圖面、手繪圖）：本機辨識抓出圖上的數字，點數字填進欄位；或按「用 AI 讀」（圖會傳到外部 AI）
const IMP_F = [['L', '長度'], ['dk', '頭徑'], ['k', '頭高'], ['s', '對邊／六角孔'], ['t', '孔深'], ['b', '牙長'], ['dc', '華司面直徑']];
const imp = { url: '', w: 0, h: 0, items: [], busy: false, ai: false, msg: '', act: 'L', f: {} };
let box = null;

window.addEventListener('message', ev => {      // 互動版按「用這個尺寸重畫正式圖」
  if (ev.origin !== location.origin || !ev.data || typeof ev.data.zrScrew !== 'string' || !box || !box.isConnected) return;
  st.text = ev.data.zrScrew.slice(0, 200); run();
});

export function drawScrew(el) { box = el; draw(); }

const fileUrl = (f, dl) => `/api/screwdraw/file?id=${st.res.id}&f=${f}${dl ? '&dl=1' : ''}`;
const DL = [['pdf', 'PDF'], ['png', 'PNG 圖片'], ['dxf', 'DXF（AutoCAD）'], ['lc', 'DXF（LibreCAD）'], ['step', '3D（STEP）']];

function draw() {
  const r = st.res, g0 = box.querySelector('#sdImp');
  if (g0 && g0.querySelector('#siHead')) keepF2(g0);
  box.innerHTML = `<div class="panel" style="display:grid;gap:10px">
      <div class="f"><label for="sdText">一句話：頭型＋規格×長度＋材質／強度／表面處理</label>
        <input id="sdText" value="${esc(st.text)}" placeholder="例如：皿頭內六角 M4x19 白鐵　或　圓柱頭內六角 M6x50 12.9級 鍍黑鋅" autocomplete="off"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
        <div class="f" style="margin:0"><label for="sdHead">頭型</label><select id="sdHead"><option value="">（選）</option>${HEADS.map(h => `<option>${h}</option>`).join('')}</select></div>
        <div class="f" style="margin:0"><label for="sdSize">規格</label><select id="sdSize"><option value="">（選）</option>${SIZES.map(s => `<option>${s}</option>`).join('')}</select></div>
        <div class="f" style="margin:0;width:110px"><label for="sdLen">長度（公制 mm／英制吋）</label><input id="sdLen" inputmode="decimal" placeholder="50"></div>
        <div class="f" style="margin:0;flex:1;min-width:140px"><label for="sdMat">材質／強度／表面處理</label><input id="sdMat" placeholder="白鐵、12.9級 鍍黑鋅…"></div>
        <button class="btn" id="sdFill" type="button">↑ 填到上面</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
        <div class="f" style="margin:0"><label for="sdStyle">樣式</label><select id="sdStyle"><option value="A"${st.style === 'A' ? ' selected' : ''}>A 標準版</option><option value="B"${st.style === 'B' ? ' selected' : ''}>B 手機版（字大＋立體圖）</option></select></div>
        <div class="f" style="margin:0;width:130px"><label for="sdNo">圖號</label><input id="sdNo" value="${esc(st.no)}"></div>
        <div class="f" style="margin:0;width:150px"><label for="sdCust">客戶料號</label><input id="sdCust" value="${esc(st.cust)}"></div>
        <div class="f" style="margin:0;width:130px"><label for="sdClient">客戶</label><input id="sdClient" value="${esc(st.client)}"></div>
        <label style="display:flex;gap:4px;align-items:center;padding-bottom:8px"><input type="checkbox" id="sdStep"${st.step ? ' checked' : ''}>加 3D 檔</label>
        <span class="sp" style="flex:1"></span>
        <button class="btn pri" id="sdGo" type="button"${st.busy ? ' disabled' : ''}>${st.busy ? '畫圖中…（約 10 秒）' : '出圖'}</button>
      </div>
      <div class="muted small">特殊尺寸直接寫在句子裡：「頭5.8 頭高1.6 孔1.6 孔深1.2」（六角頭用「對邊17」）；「全牙」或「半牙 牙長30」。會畫：${HEADS.join('、')}。</div>
      ${st.err ? `<div class="banner">${esc(st.err).replace(/\n/g, '<br>')}</div>` : ''}
    </div>
    <div class="panel" id="sdImp" style="display:grid;gap:10px"></div>
    ${r ? `<div class="panel" style="display:grid;gap:10px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>${esc(r.name)}　${esc(r.spec)}</b><span class="muted">${r.full ? '全牙' : '半牙，牙長 ' + r.b}${r.ov && r.ov.length ? '・指定尺寸：' + esc(r.ov.join('、')) : ''}</span>
        <span class="sp" style="flex:1"></span>${DL.filter(([k]) => r.files.includes(k)).map(([k, n]) => `<a class="btn sm" href="${fileUrl(k, 1)}">下載 ${n}</a>`).join('')}</div>
      <a href="${fileUrl('png')}" target="_blank" rel="noopener" title="點一下開大圖"><img src="${fileUrl('png')}" alt="工程圖" style="width:100%;max-width:1100px;border:1px solid var(--line);background:#fff;display:block"></a>
      <div class="muted small">尺寸是照 ISO／DIN／JIS 整理的標稱值，公差是通則（ISO 4759-1 A 級），正式給客戶前請核對。圖只在主機保留一天，要留請下載。</div>
      ${r.files.includes('html') ? `<b>用滑鼠調整</b><span class="muted small">拖紅點改長度、頭徑、頭高、牙長；調好按右邊「用這個尺寸重畫正式圖」。</span>
      <iframe src="${fileUrl('html')}" title="互動調整" style="width:100%;height:560px;border:1px solid var(--line);border-radius:8px;background:#fff"></iframe>` : ''}
    </div>` : ''}`;
  const $ = id => box.querySelector('#' + id);
  const keep = () => { st.text = $('sdText').value; st.style = $('sdStyle').value; st.no = $('sdNo').value; st.cust = $('sdCust').value; st.client = $('sdClient').value; st.step = $('sdStep').checked; };
  $('sdFill').onclick = () => {
    const h = $('sdHead').value, s = $('sdSize').value, L = $('sdLen').value.trim();
    if (!h || !s || !L) return toast('頭型、規格、長度都要選');
    $('sdText').value = `${h} ${s}x${L} ${$('sdMat').value.trim()}`.trim();
  };
  $('sdGo').onclick = () => { keep(); run(); };
  $('sdText').onkeydown = e => { if (e.key === 'Enter') { keep(); run(); } };
  drawImp();
}

function loadImg(file) {      // 縮到長邊 2000 以內、轉成 JPEG
  return new Promise((ok, no) => {
    const rd = new FileReader();
    rd.onerror = () => no(new Error('讀不到檔案'));
    rd.onload = () => {
      const im = new Image();
      im.onerror = () => no(new Error('這個檔不是圖片（請用 JPG、PNG；PDF 請先截圖）'));
      im.onload = () => {
        const m = Math.max(im.width, im.height), k = m > 2000 ? 2000 / m : 1;
        const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        ok({ url: c.toDataURL('image/jpeg', 0.9), w: c.width, h: c.height });
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(file);
  });
}

const nums = t => (String(t).replace(/[０-９．]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).match(/\d+(?:\.\d+)?/g) || []);

function impSentence() {
  const f = imp.f, hexHead = /^六角/.test(f.head || '');
  if (!f.head || !f.size || !f.L) return '';
  const kw = { dk: '頭', k: '頭高', s: hexHead ? '對邊' : '孔', t: '孔深', b: '牙長', dc: '華司面' };
  let t = `${f.head} ${f.size}x${f.L}`;
  if (f.mat) t += ' ' + f.mat;
  for (const k of ['dk', 'k', 's', 't', 'dc']) if (f[k] && !(k === 'dk' && hexHead)) t += ` ${kw[k]}${f[k]}`;
  if (f.full === '全牙') t += ' 全牙'; else if (f.b) t += ` 半牙 牙長${f.b}`;
  return t;
}

function drawImp() {
  const el = box && box.querySelector('#sdImp'); if (!el) return;
  const f = imp.f, chips = [];
  imp.items.forEach((it, i) => nums(it.text).forEach(n => chips.push([n, i])));
  el.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><b>匯入圖檔重畫</b><span class="muted small">客戶圖面或手繪圖（JPG／PNG，手機可以直接拍）</span>
      <span class="sp" style="flex:1"></span><input type="file" id="siFile" accept="image/*" style="max-width:240px"></div>
    ${imp.msg ? `<div class="banner">${esc(imp.msg)}</div>` : ''}
    ${imp.url ? `<div style="display:grid;grid-template-columns:minmax(0,3fr) minmax(240px,2fr);gap:12px;align-items:start" id="siGrid">
      <div><div style="position:relative;border:1px solid var(--line);background:#fff;line-height:0"><img src="${imp.url}" alt="匯入的圖" style="width:100%;display:block">
        ${imp.items.map((it, i) => { const xs = it.box.map(p => p[0]), ys = it.box.map(p => p[1]); if (!nums(it.text).length) return '';
          const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
          return `<button type="button" data-it="${i}" title="${esc(it.text)}" style="position:absolute;left:${(x / imp.w * 100).toFixed(2)}%;top:${(y / imp.h * 100).toFixed(2)}%;width:${(w / imp.w * 100).toFixed(2)}%;height:${(h / imp.h * 100).toFixed(2)}%;min-width:14px;min-height:14px;border:2px solid #e11d48;background:rgba(225,29,72,.12);border-radius:3px;padding:0;cursor:pointer"></button>`; }).join('')}</div>
        <div class="muted small" style="line-height:1.5;margin-top:6px">${imp.busy ? '本機辨識中…（約 5～20 秒）' : chips.length ? '先點右邊要填的欄位，再點圖上的紅框（或下面的數字）：' : '沒有抓到數字（手繪圖常常這樣），請看著圖自己填右邊，或按「用 AI 讀」。'}</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${chips.map(([n, i]) => `<button type="button" class="btn sm" data-n="${esc(n)}" title="${esc(imp.items[i].text)}">${esc(n)}</button>`).join('')}</div></div>
      <div style="display:grid;gap:6px">
        <div class="f" style="margin:0"><label for="siHead">頭型</label><select id="siHead"><option value="">（選）</option>${HEADS.map(h => `<option${f.head === h ? ' selected' : ''}>${h}</option>`).join('')}</select></div>
        <div style="display:flex;gap:6px"><div class="f" style="margin:0;flex:1"><label for="siSize">規格</label><input id="siSize" value="${esc(f.size || '')}" placeholder="M6、1/4"></div>
          <div class="f" style="margin:0;flex:1"><label for="siFull">牙</label><select id="siFull"><option value="">照規則</option><option${f.full === '全牙' ? ' selected' : ''}>全牙</option><option${f.full === '半牙' ? ' selected' : ''}>半牙</option></select></div></div>
        ${IMP_F.map(([k, n]) => `<div class="f" style="margin:0;display:flex;gap:6px;align-items:center"><label for="si_${k}" style="width:92px;margin:0">${n}</label><input id="si_${k}" data-f="${k}" inputmode="decimal" value="${esc(f[k] || '')}" style="flex:1;${imp.act === k ? 'outline:2px solid #e11d48' : ''}"></div>`).join('')}
        <div class="f" style="margin:0"><label for="siMat">材質／強度／表面處理</label><input id="siMat" value="${esc(f.mat || '')}"></div>
        ${f.note ? `<div class="muted small">圖上其他的字：${esc(f.note)}</div>` : ''}
        <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn pri" id="siGo" type="button">用這些尺寸出圖</button>
          <button class="btn" id="siAi" type="button"${imp.ai ? ' disabled' : ''}>${imp.ai ? 'AI 讀圖中…' : '用 AI 讀（圖會傳到外部）'}</button></div>
        <div class="muted small">沒填的尺寸照標準畫。AI 讀的結果一定要核對；圖不留在主機。</div>
      </div></div>` : ''}`;
  const $ = id => el.querySelector('#' + id);
  const keepF = () => { if (!imp.url) return; f.head = $('siHead').value; f.size = $('siSize').value.trim(); f.full = $('siFull').value; f.mat = $('siMat').value.trim();
    IMP_F.forEach(([k]) => { f[k] = $('si_' + k).value.trim(); }); };
  const put = n => { keepF(); f[imp.act] = n; const i = IMP_F.findIndex(([k]) => k === imp.act); const nx = IMP_F.slice(i + 1).find(([k]) => !f[k]); if (nx) imp.act = nx[0]; drawImp(); };
  $('siFile').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try { Object.assign(imp, await loadImg(file), { items: [], msg: '', busy: true, f: {}, act: 'L' }); } catch (err) { imp.msg = err.message; return drawImp(); }
    drawImp();
    const url = imp.url;
    try { const r = await api.post('/api/vision', { image: url, mode: 'ocr' }); if (imp.url === url) imp.items = (r.items || []).filter(it => it.box && it.box.length === 4); }
    catch (err) { if (imp.url === url) imp.msg = '本機辨識不能用：' + err.message + '（可以看著圖自己填，或用 AI 讀）'; }
    if (imp.url !== url) return;
    imp.busy = false; const g = box && box.querySelector('#sdImp'); if (g) { const keepNow = g.querySelector('#siHead'); if (keepNow) keepF2(g); drawImp(); }
  };
  if (!imp.url) return;
  if (window.innerWidth < 760) $('siGrid').style.gridTemplateColumns = '1fr';
  el.querySelectorAll('input[data-f]').forEach(i => { i.onfocus = () => { if (imp.act !== i.dataset.f) { imp.act = i.dataset.f; el.querySelectorAll('input[data-f]').forEach(o => { o.style.outline = o === i ? '2px solid #e11d48' : ''; }); } }; });
  el.querySelectorAll('button[data-n]').forEach(b => { b.onclick = () => put(b.dataset.n); });
  el.querySelectorAll('button[data-it]').forEach(b => { b.onclick = () => { const n = nums(imp.items[+b.dataset.it].text); if (n.length) put(n[0]); }; });
  $('siGo').onclick = () => { keepF(); const t = impSentence(); if (!t) return toast('頭型、規格、長度一定要有');
    const k = box.querySelector('#sdText'); if (k) { st.style = box.querySelector('#sdStyle').value; st.no = box.querySelector('#sdNo').value; st.cust = box.querySelector('#sdCust').value; st.client = box.querySelector('#sdClient').value; st.step = box.querySelector('#sdStep').checked; }
    st.text = t; run(); };
  $('siAi').onclick = async () => {
    if (!confirm('這張圖會傳到外部 AI（Gemini 或 Claude）辨識。\n客戶圖面確定可以外傳再按「確定」。')) return;
    keepF(); imp.ai = true; imp.msg = ''; drawImp();
    const url = imp.url;
    try { const r = await api.post('/api/screwdraw/read', { image: url }); if (imp.url === url) { for (const [k, v] of Object.entries(r.fields || {})) if (v) imp.f[k] = k === 'head' && !HEADS.includes(v) ? '' : v; toast('AI 讀好了，請核對每一格'); } }
    catch (err) { if (imp.url === url) imp.msg = err.message; }
    imp.ai = false; drawImp();
  };
}

function keepF2(g) {      // 本機辨識回來前使用者已經先填的欄位，重畫前收起來
  const f = imp.f, v = id => { const e = g.querySelector('#' + id); return e ? e.value.trim() : ''; };
  f.head = v('siHead'); f.size = v('siSize'); f.full = v('siFull'); f.mat = v('siMat'); IMP_F.forEach(([k]) => { f[k] = v('si_' + k); });
}

async function run() {
  if (st.busy) return;
  if (!st.text.trim()) return toast('請先輸入一句話，例如：六角螺絲 M10x50 鍍鋅');
  st.busy = true; st.err = ''; draw();
  try { st.res = await api.post('/api/screwdraw', { text: st.text, style: st.style, no: st.no, cust: st.cust, client: st.client, step: st.step }); }
  catch (e) { st.err = e.message; }
  st.busy = false;
  if (box && box.isConnected) draw();
}
