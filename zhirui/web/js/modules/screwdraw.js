// 圖面繪製 › 一句話出圖：把「頭型＋規格＋長度＋材質」送到伺服器（/api/screwdraw），
// 由主機上的螺絲繪圖程式（D:\AI\螺絲繪圖）出 PNG／PDF／DXF；下面嵌互動版，可以用滑鼠拖紅點調尺寸再重畫。
import { esc } from '../core/util.js';
import { api } from '../core/api.js';
import { toast } from '../core/ui.js';

const HEADS = ['六角螺絲', '圓柱頭內六角', '皿頭內六角', '圓頭內六角', '圓頭十字', '皿頭十字', '大扁頭十字', '六角鐵板牙', '六角華司面鐵板牙'];
const SIZES = ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', 'M18', 'M20', 'M22', 'M24', '1/4', '5/16', '3/8', '7/16', '1/2', '5/8', '3/4', '7/8', '1'];
const st = { text: '', style: 'A', no: '', cust: '', client: '', step: false, res: null, busy: false, err: '' };
let box = null;

window.addEventListener('message', ev => {      // 互動版按「用這個尺寸重畫正式圖」
  if (ev.origin !== location.origin || !ev.data || typeof ev.data.zrScrew !== 'string' || !box || !box.isConnected) return;
  st.text = ev.data.zrScrew.slice(0, 200); run();
});

export function drawScrew(el) { box = el; draw(); }

const fileUrl = (f, dl) => `/api/screwdraw/file?id=${st.res.id}&f=${f}${dl ? '&dl=1' : ''}`;
const DL = [['pdf', 'PDF'], ['png', 'PNG 圖片'], ['dxf', 'DXF（AutoCAD）'], ['lc', 'DXF（LibreCAD）'], ['step', '3D（STEP）']];

function draw() {
  const r = st.res;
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
