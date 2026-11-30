"""志瑞列印小幫手：在伺服器電腦的桌面執行（登入後自動啟動），把手機版排好的列印工作印出來（例如中一刀出貨單印到 LQ-310）。

流程：每 3 秒問伺服器有沒有待列印 → 出貨單 HTML 用 Edge 轉 PDF → 每頁轉成黑白圖片 → 依紙張大小印到指定印表機 → 回報結果。
平台伺服器在背景（系統帳號）執行，不方便直接列印，所以跟傳真小幫手一樣由桌面上的這支程式負責。
傳真小幫手（fax_helper.py）完全不動，只借用它連線伺服器的設定（data/fax_helper.json 的 token）。
用法：pythonw server/print_helper.py（--once 只處理一張；--tofile <檔名> 測試：印到檔案、不出紙）
"""
import ctypes
import glob
import os
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from ctypes import wintypes

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fax_helper as fh   # noqa: E402  用 call()（連伺服器）、EDGE 路徑、edge_pdf（安全地把稿件轉成 PDF）

LOG = os.path.join(fh.LOGDIR, 'print_helper.log')
TOFILE = fh._arg('--tofile')


def log(*a):
    line = time.strftime('%m-%d %H:%M:%S ') + ' '.join(str(x) for x in a)
    try:
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except Exception:
        pass
    if sys.stdout:
        try:
            print(line, flush=True)
        except Exception:
            pass


def html_to_pngs(html, work, dpi=180):
    """HTML → PDF（Edge，依 @page 的紙張大小）→ 每頁一張黑白 PNG；回傳 [(檔名, 寬mm, 高mm)]"""
    pdf = os.path.join(work, 'doc.pdf')
    # 列印稿（中一刀）要用行內腳本排欄寬，所以准行內腳本；讀本機檔案、連外、內嵌其他頁面一樣擋掉（見 fax_helper.edge_pdf）
    fh.edge_pdf(html, work, pdf, allow_script=True, extra=('--virtual-time-budget=3000',))
    t0 = time.time()   # Edge 可能先結束、PDF 晚一點才寫好
    while time.time() - t0 < 60 and not (os.path.exists(pdf) and os.path.getsize(pdf) > 0):
        time.sleep(0.5)
    time.sleep(0.5)
    if not os.path.exists(pdf):
        raise RuntimeError('列印稿轉 PDF 失敗')
    import pymupdf
    doc = pymupdf.open(pdf)
    out = []
    lut = bytes(0 if v < 160 else 255 for v in range(256))   # 轉純黑白：點陣印表機印起來比較清楚
    for i, page in enumerate(doc):
        pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
        bw = pymupdf.Pixmap(pymupdf.csGRAY, pix.width, pix.height, bytes(pix.samples).translate(lut), False)
        fn = os.path.join(work, 'p%02d.png' % i)
        bw.save(fn)
        out.append((fn, page.rect.width / 72 * 25.4, page.rect.height / 72 * 25.4))
    doc.close()
    if not out:
        raise RuntimeError('列印稿是空的')
    return out


# 依 PDF 頁面大小設定紙張（印表機已有相近尺寸的紙張就用它，否則自訂），從紙張左上角開始印
PS_PRINT = r'''param([string]$Printer, [string]$List, [double]$Wmm, [double]$Hmm, [int]$Copies = 1, [string]$ToFile = '', [int]$Dpi = 0)
Add-Type -AssemblyName System.Drawing
$files = @(Get-Content -LiteralPath $List -Encoding UTF8 | Where-Object { $_ })
$pd = New-Object System.Drawing.Printing.PrintDocument
$pd.PrinterSettings.PrinterName = $Printer
if (-not $pd.PrinterSettings.IsValid) { Write-Output ('NO_PRINTER ' + $Printer); exit 2 }
if ($ToFile) { $pd.PrinterSettings.PrintToFile = $true; $pd.PrinterSettings.PrintFileName = $ToFile }
$pd.PrinterSettings.Copies = [int16][Math]::Max(1, $Copies)
$w = [int][Math]::Round($Wmm / 25.4 * 100); $h = [int][Math]::Round($Hmm / 25.4 * 100)
$paper = $null
foreach ($p in $pd.PrinterSettings.PaperSizes) { if ([Math]::Abs($p.Width - $w) -le 8 -and [Math]::Abs($p.Height - $h) -le 8) { $paper = $p; break } }
if (-not $paper) { $paper = New-Object System.Drawing.Printing.PaperSize('zhirui', $w, $h) }
$pd.DefaultPageSettings.PaperSize = $paper
$pd.DefaultPageSettings.Landscape = $false
$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
$pd.DocumentName = 'zhirui print'
$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$script:i = 0
$pd.add_PrintPage({
  param($s, $e)
  $img = [System.Drawing.Image]::FromFile([string]$files[$script:i])
  if ($Dpi -gt 0 -and [Math]::Abs($e.Graphics.DpiX - $Dpi) -lt 1.5 -and [Math]::Abs($e.Graphics.DpiY - $Dpi) -lt 1.5) {
    # 圖片已經照印表機的解析度轉好：一個點對一個點直接畫，不縮放（標籤機的字才不會有鋸齒）
    $e.Graphics.PageUnit = [System.Drawing.GraphicsUnit]::Pixel
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $px = [int][Math]::Round(- $e.PageSettings.HardMarginX / 100.0 * $e.Graphics.DpiX); $py = [int][Math]::Round(- $e.PageSettings.HardMarginY / 100.0 * $e.Graphics.DpiY)
    $e.Graphics.DrawImage($img, (New-Object System.Drawing.Rectangle($px, $py, $img.Width, $img.Height)), 0, 0, $img.Width, $img.Height, [System.Drawing.GraphicsUnit]::Pixel)
  } else {
    $x = - $e.PageSettings.HardMarginX; $y = - $e.PageSettings.HardMarginY
    $e.Graphics.DrawImage($img, [single]$x, [single]$y, [single]$w, [single]$h)
  }
  $img.Dispose()
  $script:i++
  $e.HasMorePages = ($script:i -lt $files.Count)
})
$pd.Print()
Write-Output ('PRINTED ' + $files.Count + ' paper=' + $paper.PaperName + ' ' + $paper.Width + 'x' + $paper.Height)
'''


def printer_dpi(printer):
    """印表機的解析度（dpi）；查不到回 0。標籤機（203 dpi）照這個解析度轉圖，印出來才清楚"""
    ps = ("Add-Type -AssemblyName System.Drawing; $d = New-Object System.Drawing.Printing.PrintDocument; $d.PrinterSettings.PrinterName = $env:ZR_PRINTER; "
          "if ($d.PrinterSettings.IsValid) { $r = $d.DefaultPageSettings.PrinterResolution; Write-Output ('DPI ' + $r.X + ' ' + $r.Y) }")
    try:
        r = subprocess.run(['powershell', '-NoProfile', '-Command', ps], capture_output=True, timeout=40, creationflags=0x08000000, env=dict(os.environ, ZR_PRINTER=printer))
        out = (r.stdout or b'').decode('utf-8', 'replace')
        if 'DPI' in out:
            x, y = [int(v) for v in out.split('DPI', 1)[1].split()[:2]]
            return x if x == y else 0
    except Exception:
        pass
    return 0


class DOC_INFO_1(ctypes.Structure):
    _fields_ = [('pDocName', wintypes.LPWSTR), ('pOutputFile', wintypes.LPWSTR), ('pDatatype', wintypes.LPWSTR)]


def raw_print(printer, data, name='zhirui label'):
    """原始指令（例如標籤機的 TSPL）直接交給 Windows 列印佇列，不經過驅動程式排版"""
    ws = ctypes.WinDLL('winspool.drv', use_last_error=True)
    ws.OpenPrinterW.argtypes = [wintypes.LPWSTR, ctypes.POINTER(wintypes.HANDLE), ctypes.c_void_p]
    ws.StartDocPrinterW.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(DOC_INFO_1)]
    ws.WritePrinter.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
    for f in ('StartPagePrinter', 'EndPagePrinter', 'EndDocPrinter', 'ClosePrinter'):
        getattr(ws, f).argtypes = [wintypes.HANDLE]
    h = wintypes.HANDLE()
    if not ws.OpenPrinterW(printer, ctypes.byref(h), None):
        raise RuntimeError('找不到印表機：' + printer)
    try:
        di = DOC_INFO_1(name, None, 'RAW')
        if not ws.StartDocPrinterW(h, 1, ctypes.byref(di)):
            raise RuntimeError('印表機不接受列印工作（錯誤 %d）' % ctypes.get_last_error())
        try:
            ws.StartPagePrinter(h)
            buf = ctypes.create_string_buffer(data, len(data))
            n = wintypes.DWORD(0)
            if not ws.WritePrinter(h, buf, len(data), ctypes.byref(n)) or n.value != len(data):
                raise RuntimeError('送資料到印表機失敗（只送出 %d / %d bytes）' % (n.value, len(data)))
            ws.EndPagePrinter(h)
        finally:
            ws.EndDocPrinter(h)
    finally:
        ws.ClosePrinter(h)


# 文字直接印（發票套印）：不轉圖片，用印表機自己的解析度畫字（點陣印表機才清楚）。
#   job['texts'] = { w, h（紙張 mm）, row（一行高 mm）, font, size（pt）, bold, gap（mm）, pages: [[{ x, y, t, a: l|c|r, id, before, after }]] }
#   before＝要在那一格的左邊前面結束（放不下就橫向壓窄）；after＝要在那一格的右邊後面開始（靠右的字，放不下就壓窄）
PS_TEXT = r'''param([string]$Printer, [string]$Job, [int]$Copies = 1, [string]$ToFile = '', [string]$Preview = '')
Add-Type -AssemblyName System.Drawing
$j = Get-Content -LiteralPath $Job -Raw -Encoding UTF8 | ConvertFrom-Json
$pages = @($j.pages)
function Draw-Page($g, $items, [single]$offX, [single]$offY) {
  $g.PageUnit = [System.Drawing.GraphicsUnit]::Millimeter
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::SingleBitPerPixelGridFit
  $sf = New-Object System.Drawing.StringFormat([System.Drawing.StringFormat]::GenericTypographic)
  $sf.FormatFlags = $sf.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces -bor [System.Drawing.StringFormatFlags]::NoWrap
  $style = [System.Drawing.FontStyle]::Regular; if ($j.bold) { $style = [System.Drawing.FontStyle]::Bold }
  $font = New-Object System.Drawing.Font([string]$j.font, [single]$j.size, $style, [System.Drawing.GraphicsUnit]::Point)
  $lh = $font.GetHeight($g); $gap = [single]$j.gap; $row = [single]$j.row
  $R = @{}; $list = @()
  foreach ($it in @($items)) {
    $t = [string]$it.t; if (-not $t) { continue }
    $w = $g.MeasureString($t, $font, 2000, $sf).Width
    $x = [single]$it.x; $left = $x; if ($it.a -eq 'c') { $left = $x - $w / 2 } elseif ($it.a -eq 'r') { $left = $x - $w }
    $o = @{ it = $it; t = $t; w = $w; left = $left; right = $left + $w; sx = 1.0 }
    if ($it.id) { $R[[string]$it.id] = $o }
    $list += $o
  }
  foreach ($o in $list) {   # 靠右的字（單價）不能蓋到前一格
    if ($o.it.after -and $R.ContainsKey([string]$o.it.after)) { $av = $o.right - ($R[[string]$o.it.after].right + $gap); if ($av -gt 0 -and $o.w -gt $av) { $o.sx = $av / $o.w; $o.left = $o.right - $av } }
  }
  foreach ($o in $list) {   # 品名不能蓋到後一格
    if ($o.it.before -and $R.ContainsKey([string]$o.it.before)) { $av = $R[[string]$o.it.before].left - $gap - $o.left; if ($av -gt 0 -and $o.w -gt $av) { $o.sx = $av / $o.w } }
  }
  foreach ($o in $list) {
    $st = $g.Save()
    $g.TranslateTransform([single]($o.left - $offX), [single]([single]$o.it.y + ($row - $lh) / 2 - $offY))
    $g.ScaleTransform([single]$o.sx, 1)
    $g.DrawString($o.t, $font, [System.Drawing.Brushes]::Black, 0, 0, $sf)
    $g.Restore($st)
  }
  $font.Dispose()
}
if ($Preview) {   # 測試：畫成圖片看版面，不出紙
  $dpi = 144; $bw = [int]([double]$j.w / 25.4 * $dpi); $bh = [int]([double]$j.h / 25.4 * $dpi)
  $bmp = New-Object System.Drawing.Bitmap($bw, $bh); $bmp.SetResolution($dpi, $dpi)
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::White)
  Draw-Page $g $pages[0] 0 0
  $g.Dispose(); $bmp.Save($Preview, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  Write-Output ('PRINTED preview ' + $bw + 'x' + $bh); exit 0
}
$pd = New-Object System.Drawing.Printing.PrintDocument
$pd.PrinterSettings.PrinterName = $Printer
if (-not $pd.PrinterSettings.IsValid) { Write-Output ('NO_PRINTER ' + $Printer); exit 2 }
if ($ToFile) { $pd.PrinterSettings.PrintToFile = $true; $pd.PrinterSettings.PrintFileName = $ToFile }
$pd.PrinterSettings.Copies = [int16][Math]::Max(1, $Copies)
$w = [int][Math]::Round([double]$j.w / 25.4 * 100); $h = [int][Math]::Round([double]$j.h / 25.4 * 100)
$paper = $null
foreach ($p in $pd.PrinterSettings.PaperSizes) { if ([Math]::Abs($p.Width - $w) -le 8 -and [Math]::Abs($p.Height - $h) -le 8) { $paper = $p; break } }
if (-not $paper) { $paper = New-Object System.Drawing.Printing.PaperSize('zhirui', $w, $h) }
$pd.DefaultPageSettings.PaperSize = $paper
$pd.DefaultPageSettings.Landscape = $false
$pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
$pd.DocumentName = 'zhirui print'
$pd.PrintController = New-Object System.Drawing.Printing.StandardPrintController
$script:i = 0
$pd.add_PrintPage({
  param($s, $e)
  Draw-Page $e.Graphics $pages[$script:i] ([single]($e.PageSettings.HardMarginX * 0.254)) ([single]($e.PageSettings.HardMarginY * 0.254))
  $script:i++
  $e.HasMorePages = ($script:i -lt $pages.Count)
})
$pd.Print()
Write-Output ('PRINTED ' + $pages.Count + ' paper=' + $paper.PaperName + ' ' + $paper.Width + 'x' + $paper.Height)
'''


def text_print(printer, texts, copies=1, preview=''):
    import json
    work = tempfile.mkdtemp(prefix='zrprint_')
    jf = os.path.join(work, 'texts.json')
    with open(jf, 'w', encoding='utf-8-sig') as f:
        json.dump(texts, f, ensure_ascii=False)
    ps = os.path.join(work, 'text.ps1')
    with open(ps, 'w', encoding='utf-8-sig') as f:
        f.write(PS_TEXT)
    args = ['powershell', '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', ps, '-Printer', printer, '-Job', jf, '-Copies', str(max(1, int(copies or 1)))]
    if preview:
        args += ['-Preview', preview]
    elif TOFILE:
        args += ['-ToFile', TOFILE]
    r = subprocess.run(args, capture_output=True, timeout=180, creationflags=0x08000000)
    out = (r.stdout or b'').decode('utf-8', 'replace').strip()
    if r.returncode != 0 or 'PRINTED' not in out:
        err = (r.stderr or b'').decode('utf-8', 'replace').strip()
        raise RuntimeError(('找不到印表機：' + printer) if 'NO_PRINTER' in out else ('列印失敗：' + (out or err)[-300:]))
    return '已印出 %d 頁（%s，文字直接印，紙張 %.0f×%.0f mm）' % (len(texts.get('pages') or []), printer, float(texts.get('w') or 0), float(texts.get('h') or 0))


def print_job(job):
    printer = str(job.get('printer') or '').strip()
    if not printer:
        raise RuntimeError('沒有指定印表機')
    if job.get('raw'):   # 標籤機 TSPL 等原始指令：手機已經組好，直接送
        import base64
        data = base64.b64decode(job['raw'])
        if TOFILE:
            with open(TOFILE, 'wb') as f:
                f.write(data)
        else:
            raw_print(printer, data)
        return '已送出 %s（%s，%d bytes）%s' % (job.get('what') or '標籤', printer, len(data), '（測試：存到檔案）' if TOFILE else '')
    if isinstance(job.get('texts'), dict) and job['texts'].get('pages'):   # 發票套印：文字直接印，比轉成圖片清楚
        return text_print(printer, job['texts'], job.get('copies') or 1)
    work = tempfile.mkdtemp(prefix='zrprint_')
    dpi = 0
    if job.get('dpi') == 'auto' or job.get('type') == 'LABEL':   # 標籤：照標籤機的解析度轉圖、一點對一點印
        dpi = printer_dpi(printer)
        if not 150 <= dpi <= 600:
            dpi = 0
    pages = html_to_pngs(job.get('html') or '', work, dpi or 180)
    lst = os.path.join(work, 'pages.txt')
    with open(lst, 'w', encoding='utf-8-sig') as f:
        f.write('\n'.join(p[0] for p in pages))
    ps = os.path.join(work, 'print.ps1')
    with open(ps, 'w', encoding='utf-8-sig') as f:
        f.write(PS_PRINT)
    w, h = pages[0][1], pages[0][2]
    args = ['powershell', '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', ps, '-Printer', printer, '-List', lst,
            '-Wmm', '%.2f' % w, '-Hmm', '%.2f' % h, '-Copies', str(max(1, int(job.get('copies') or 1))), '-Dpi', str(dpi)]
    if TOFILE:
        args += ['-ToFile', TOFILE]
    r = subprocess.run(args, capture_output=True, timeout=180, creationflags=0x08000000)
    out = (r.stdout or b'').decode('utf-8', 'replace').strip()
    if r.returncode != 0 or 'PRINTED' not in out:
        err = (r.stderr or b'').decode('utf-8', 'replace').strip()
        raise RuntimeError(('找不到印表機：' + printer) if 'NO_PRINTER' in out else ('列印失敗：' + (out or err)[-200:]))
    return '已印出 %d 頁（%s，紙張 %.0f×%.0f mm%s）%s' % (len(pages), printer, w, h, '，%d dpi 一點對一點' % dpi if dpi else '', '（測試：印到檔案）' if TOFILE else '')


def make_pdf(html):
    """單據稿 HTML → PDF（base64）。不准腳本、不准連外（跟傳真稿一樣）"""
    import base64
    work = tempfile.mkdtemp(prefix='zrprint_')
    pdf = os.path.join(work, 'doc.pdf')
    fh.edge_pdf(html, work, pdf, allow_script=False)
    t0 = time.time()
    while time.time() - t0 < 30 and not (os.path.exists(pdf) and os.path.getsize(pdf) > 0):
        time.sleep(0.3)
    time.sleep(0.4)
    if not os.path.exists(pdf):
        raise RuntimeError('轉 PDF 失敗')
    with open(pdf, 'rb') as f:
        data = f.read()
    shutil.rmtree(work, ignore_errors=True)
    return base64.b64encode(data).decode('ascii')


def loop(once=False):
    last = 0
    log('列印小幫手啟動', 'pid', os.getpid(), 'tofile' if TOFILE else '')
    while True:
        try:
            r = fh.call('GET', '/api/print/helper/next?pdf=1')
            job = r.get('job')
            if job and job.get('pdf'):   # 單據存成 PDF（手機 App）：轉好交回伺服器，不列印
                try:
                    fh.call('POST', '/api/print/helper/pdf', {'id': job['id'], 'data': make_pdf(job.get('html') or '')})
                    log('pdf', job['id'])
                except Exception as e:
                    log('pdf failed', e)
                    fh.call('POST', '/api/print/helper/pdf', {'id': job['id'], 'err': str(e)})
                last = time.time()
                continue
            if job:
                log('job', job.get('id'), job.get('no'), job.get('printer'))
                try:
                    msg = print_job(job)
                    fh.call('POST', '/api/print/helper/report', {'id': job['id'], 'status': 'done', 'msg': msg})
                    log('done', msg)
                except Exception as e:
                    log('failed', e, traceback.format_exc()[-400:])
                    fh.call('POST', '/api/print/helper/report', {'id': job['id'], 'status': 'failed', 'msg': str(e)})
                if once:
                    return
                continue
        except Exception as e:
            log('poll error', e)
            time.sleep(7)
        finally:
            for d in glob.glob(os.path.join(tempfile.gettempdir(), 'zrprint_*')):   # 超過 1 小時的暫存檔清掉
                try:
                    if time.time() - os.path.getmtime(d) > 3600:
                        shutil.rmtree(d, ignore_errors=True)
                except Exception:
                    pass
        time.sleep(1 if time.time() - last < 60 else 3)   # 剛轉過 PDF：一分鐘內查勤一點，連續存幾張比較快


if __name__ == '__main__':
    k = ctypes.WinDLL('kernel32', use_last_error=True)
    k.CreateMutexW.restype = wintypes.HANDLE
    k.CreateMutexW(None, False, 'Local\\zhirui_print_helper' + ('_test' if TOFILE else ''))
    if ctypes.get_last_error() == 183:   # 同一時間只跑一個
        sys.exit(0)
    loop('--once' in sys.argv)
