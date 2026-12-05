# 志瑞螺絲智能ERP — 給 Claude 的工作說明

志瑞螺絲（螺絲買賣、委外加工）自己用的進銷存平台。正式在用，資料是真的。
**一律用繁體中文回覆**；使用者常用手機（Remote Control）操作，不在主機電腦前。

- 正式網址：http://10.0.0.19:8080（內網）、https://zhirui.tailabeaf1.ts.net（外網）；手機版 `/m/`
- 程式：`server/`（Python 標準函式庫，沒有框架）、`web/`（原生 JS 模組，沒有打包）
- 資料：`data/zhirui.db`（SQLite，docs 表存 col/id/JSON；舊系統歷史單據在 hist_bills／hist_lines）

## 使用者講的功能 → 程式在哪

使用者用的是畫面上的名稱。**名稱有好幾種可能時（例如「出貨單」），先確認是哪一個**：電腦版畫面、列印格式，還是 App。附截圖最準。

| 使用者會說 | 電腦版頁面（#網址） | 程式 |
|---|---|---|
| 出貨單、銷貨單、開單、銷貨退回 | 出貨銷貨 `#sales` | `web/js/modules/sales.js`（清單）＋ `_bills.js`（所有單據共用的編輯器、清單、期間鈕、單重欄、嘉里鈕） |
| 出貨單**列印**、中一刀、不含價格、出貨單格式 | 出貨銷貨 › 列印 | `web/js/modules/ship.js`（中一刀 241×140mm、主機直接列印、匯入豐餘 Excel：客料號、數量、採購單號，單重有填就改商品單重、出貨後庫存有填就調整即時庫存） |
| App 的出貨單、手機開單、最近的出貨單 | App `#bill` | `web/js/m/bill.js` |
| 進貨單、採購單、進貨退出、匯入進貨單 | 採購進貨 `#purchase` | `purchase.js`、`purchase_import.js` |
| App 的採購單、詢價單、報價單（傳真、存成 PDF）、進貨單（存檔就加庫存，不傳真；修改刪除在電腦版） | App `#po`、`#rfq`、`#quo`、`#pur` | `web/js/m/po.js`（四種共用，見 KINDS）；PDF 由伺服器 `/api/pdf` 交給列印小幫手轉 |
| 報價單、詢價單 | 報價詢價 `#quotes` | `quotes.js` |
| 客戶訂單、訂單匯入（豐餘 Excel）、傳真轉訂單、合併出貨（勾多張訂單轉一張銷貨單） | 客戶訂單 `#custorders` | `custorders.js`（mergeShip）、`so_import.js`、`order_in.js`；App `m/so.js`。合併出貨的銷貨單記 `fromSOs`（訂單 id 陣列），每一行的 `so` 記它是哪張訂單的；出貨進度看 `_bills.js` 的 soShipped |
| 委託加工、加工單 | 委託加工 `#processing` | `processing.js` |
| 訂貨排程 | `#orders` | `orders.js` |
| 包裝螺絲排程（商品、數量、預交日期、客戶；勾包裝中／已完成） | 包裝螺絲 `#packs` | `packs.js`（資料存 packs 集合；同客戶 10 筆以上先縮成一列、勾選多筆標包裝中／已完成／導入豐餘標籤）、`packs_import.js`（匯入 Excel，含豐餘未交貨報表）；單重／一包幾支／幾包／尾數 `core/packbom.js` 的 packInfo（App、平板在 `m/packlist.js` 改；管理者 App 首頁快捷「包裝排程」`#packs`，可登記這次包的數量、同商品合併）；平板送豐餘標籤並直接印 `core/fylabel.js`（版面跟 `labels.js` 的 printFy 一樣，要一起改） |
| 打包區平板（帳號 tcl：印標籤、盤點、計算機、公斤換支數） | App `/m/`（tcl 登入自動進） | `web/js/m/pad.js`（外殼＋計算機）；內容用 `m/staff.js`、`m/count.js` |
| 庫存、出入庫、調撥；App 的查商品、盤點 | 庫存數量 `#stock` | `stock.js`；App 查商品 `m/stock.js`（盤點模式、新增商品）、`m/goodsedit.js` |
| 盤點表、ABC 分類、盤點標籤（50×40，QR＋品名＋單重）、掃碼盤點 | 庫存數量 › 盤點表 `#stock/count`；App `#count`（員工版首頁「盤點」） | `core/abc.js`（分類、客戶篩選 abcCustomers）、`stock.js` 的 drawCount（電腦版盤點表、印盤點標籤）、`m/count.js`（清單、標籤、列印）、`m/stock.js` 的 adjustStock（盤點表單：數量、單重、盤點日 cntAt） |
| 應收帳款、收款沖帳、未收、應收月份 | 應收帳款 `#receivables` | `receivables.js`；App `m/ar.js` |
| 應付帳款 | `#payables` | `payables.js` |
| 收款單、付款單、帳戶 | 收款登記 `#money` | `money.js` |
| 支票（收到的客票／開出的支票） | `#checks-in`、`#checks-out` | `checks_in.js`、`checks_out.js` |
| 發票、發票套印（主機直接印到發票機 WP-103s） | 發票作業 `#invoices` | `invoices.js`；套印的列印視窗 `core/hostprint.js`（印表機記在 settings › invoice_print.printer） |
| 報表、應收帳款明細、客戶對帳單、銷售利潤、未知成本明細 | 報表明細 `#reports` | `reports.js`；App 經營報表 `m/report.js` |
| 總覽、首頁數字、留言板／交辦事項 | 總覽 `#home` | `home.js`、`memos.js`；App 首頁 `m/app.js` |
| 門市銷售、門市年度彙總 | `#retail` | `retail.js` |
| 商品、客戶、供應商、倉庫、名稱對應、檢查重複、合併 | 基本資料 `#master` | `master.js` |
| 料號、品名規則、自動料號 | — | `web/js/core/codegen.js` |
| 成本、毛利、加工成本（黑身＋電鍍＋熱處理）、阡阡牌價 | 商品資料的「自動成本」；設定 › 加工成本 | `web/js/core/calc.js`（costOf）、`core/proccost.js` |
| 螺絲查價、牌價、特殊品估價 | `#pricing`（`#pricing/estimate`） | `pricing.js`、`core/pricing.js`；特殊品估價 `pricing_est.js`、`core/estimate.js`（參考資料在 settings › quoteRef） |
| 單重、規格解析 | — | `core/spec.js` |
| 嘉里託運 | `#kerry` | `kerry.js`（前端）、`server/kerry.py`（代登入送單） |
| 標籤（豐餘標籤、一般標籤） | 標籤列印 `#labels` | `labels.js`；App `m/label.js`（佳博 50×40） |
| 郵寄掛號、地址標籤 | `#mail` | `mail.js` |
| 傳真（發出／收到） | `#faxes`、`#faxin` | `faxes.js`、`faxin.js`；`server/fax_helper.py` |
| 電子信箱 | `#email` | `email.js`、`server/zrmail.py`；App `m/email.js` |
| AI 助理、拍照辨識、AI 費用 | `#assistant`；App 上傳 | `assistant.js`、`m/upload.js`；`server/app.py` |
| 圖面繪製（原「螺絲圖面」）：一句話出圖（DXF／PDF／PNG、滑鼠拖曳調尺寸）、手動繪圖 | `#drawing`、`#drawing/manual` | `drawing.js`（分頁＋舊的手動繪圖 `legacy/drawing.html`）、`screwdraw.js`（一句話出圖）；伺服器 `/api/screwdraw` 呼叫主機上的 `D:\AI\螺絲繪圖\螺絲繪圖.py`（自己的 venv，不在這個 repo；規格表、設定、互動範本都在那裡），圖放暫存資料夾保留一天 |
| 常用網站 | `#links` | `links.js` |
| 設定、備份、外觀、帳號、操作日誌 | 設定備份 `#settings` | `settings.js` |
| 改前改後、異動紀錄、誰改了什麼 | 設定備份 › 操作日誌 › 改前改後（只有管理者） | `modules/audit.js`；伺服器 `db.py` 的 `_audit`／`audit_diff`（每次存檔比對新舊，存 audit 表，不進同步；刪除留整份舊資料）、`/api/audit` |
| 每週檢查、電腦狀態、硬碟健康度、備份還原演練 | 設定備份 › 每週檢查 `#settings/health`；總覽上的摘要 | `health.js`；`tools/weekly_check.py`、`tools/restore_drill.py`；伺服器 `weekly_loop`、`/api/health` |
| 確認寫入頁 | `#apply?f=<名稱>` | `apply.js`（讀 `web/pending/<名稱>.json`） |
| 崧泉平台、崧泉採購單匯入、崧泉出貨單、崧泉出貨標籤 | 客戶訂單 `#custorders` 最上面的「崧泉平台」那一塊 | `server/b2b_helper.py`（崧泉小幫手，在主機桌面執行，控制專用 Edge 視窗；說明見 `崧泉小幫手說明.md`）、`custorders.js` 的 b2bBox（讀 `web/pending/b2b_status.json`） |

App 版面慣例（2026-12-01）：底部選單的五頁（首頁、商品、信箱、帳款、上傳）沒有返回鍵；其他頁最上面一行 `<div class="hd bk"><a class="back">‹ 上一層</a></div>`，標題在下一行。首頁快捷分「銷貨／進貨／倉庫」三組（`m/app.js` 的 home）。

共用核心：`core/store.js`（資料同步）、`core/calc.js`（單據種類 TYPES、金額、庫存、成本）、`core/ui.js`、`core/util.js`。選單在 `modules/index.js`。

## 工作規則

- **網頁（web/）改了馬上生效**（使用者按 Ctrl+F5）。所以改完要立刻在測試主機打開相關頁面，確認沒有語法錯誤、模組有載入；改壞了正式系統會整個打不開。
- **每次改完 web/js 馬上跑 `python tools/jscheck.py`**（約 15 秒，確認 65 支 JS 都載得起來；11/18～11/19 有三次因為一行語法錯誤讓正式頁面打不開幾分鐘）。用 Python 產生 JS 時，字串裡的 `
` 要寫成真的反斜線 n，不能變成換行。
- **伺服器（server/*.py）改了要重新啟動**：請使用者按「設定備份 › 備份 › 重新啟動伺服器」。
- **測試**：在 scratchpad 複製一份資料，用 8090 埠啟動測試主機（`python server/app.py --port 8090 --host 127.0.0.1 --data <複製的資料夾>`），在內建瀏覽器測。**不要登入或操作正式主機**；查正式資料用唯讀：`sqlite3` 開 `file:data/zhirui.db?mode=ro`。
- **寫入正式資料**：只能做成 `web/pending/<名稱>.json`，給使用者 `#apply?f=<名稱>` 的連結，由使用者自己按「確認寫入」。寫入後檢查結果，並刪掉那個 json（裡面有價格，`web/` 是公開的；也不要 commit）。
- **帳號密碼**（嘉里、郵件、AI 金鑰等）一律由使用者自己輸入，不要經手。不要代寄 Email、傳真；寄送功能只用模擬模式測試。
- **不要改系統設定**（資料夾共用權限、印表機紙張格式等）：寫步驟請使用者自己做。
- **推送**：每次改完都推到 GitHub `bryan7310/bryan7310` 的 `claude/sleepy-thompson-pcuxb1` 分支（換行轉 LF；commit 訊息用中文）。
- 刪檔案、花 AI API 費用前先問。

## 業務規則（使用者定的）

- **月份一律 25 日結帳**：上月 26 日～本月 25 日（應收、應付、報表、總覽、App）。銷貨單可指定「應收月份」。發票照統一發票的日曆月。
  - **例外：豐民金屬工業是整月結**（每月 1 日～月底）。客戶資料勾「整月結」（contacts.monthEnd）；歸月一律用 `core/calc.js` 的 `saleYm(b)`，備註文字用 `monthEndNote`（應收、待開發票、App 都要標「整月結＋日期」）。
  - **待開發票**：照結帳月把同一客戶的銷貨單加總成一張（扣掉當月銷貨退回），一張發票可對多張銷貨單（invoices.billIds）。舊系統的銷貨單（2026-11 結帳月＝10/26 起）也列在待開（2026-11-25 使用者要的），發票號碼／不開記在那張歷史單據上（invNo／noInv，經 `/api/hist/save`）。
- **舊系統（Access `D:\BeeStation\backup\Data.Mdb`）匯入**：客戶代號跟平台不同，**一律用公司名稱對應**；金額一樣時日期、單號以新平台為準。新舊系統的銷貨單在應收、報表裡一起算。
- **關鍵字搜尋（全站＋App）**：空白或逗號隔開多個字，**每個字都要有**才列出，不分順序、大小寫、全形半形。前端一律用 `core/util.js` 的 `qTerms`／`matchQ`（`combo` 已內建）；伺服器端（舊單據 `db._hist_query`、信箱 `zrmail.listing*`）同樣規則。例外：同義字（止付＝無頭、鐵皮＝鐵板牙、耐落＝防鬆…）使用者確認要保留；使用者在「基本資料 › 同義字」(`#master/syn`) 自己維護，存 settings/syn.groups（每組 2～5 個字），沒設定過用 `util.js` 的預設 SYN。
- **料號／品名規則**：見 `core/codegen.js`。新商品用標準品名＋自動料號（stdGoods）。
- **進貨單價是牌價的供應商（久允、富邦、虹瑩、鑫城…）成本要乘折數**：折數在「螺絲查價」（pricing／pricing_cats，`core/pricing.js` 的 `supDisc`）；進貨單價跟查價牌價差不多就乘折數，跟「牌價×折數」差不多就當淨價。查價對不到的舊進貨單（例如富邦沒有牌價表）用那張單的實付金額反推（`calc.js` 的 `histDisc`）。
- **成本優先順序**（2026-11-30 使用者定）：銷貨單那一行自己填的成本（`l.cost`，成本單價欄可以直接改）→ 商品的手動成本（`goods.cost`，**優先於進貨單**）→ 進貨單 → 採購單 → 配方／加工成本 → 查價牌價（`calc.js` 的 costOf／costG／costAuto）。手動成本一律優先，差很多也照手動（差 3 倍以上時成本來源會提醒「請確認單位」）；手動成本是每 KG 的，商品資料要記 `costUnit: 'KG'`，賣支數時才不會被當成每支。
- **銷貨單「調整即時庫存」**（2026-11-30）：明細多一欄「盤點後庫存」，填的是**這張單扣完以後**實際點到的數量，儲存時庫存改成那個數字（差異開其他入庫／出庫單、記盤點日）；App 出貨單每一項也有（`_bills.js`、`m/bill.js` 的 applyCounts）。
- **加工品成本**：成品沒有進貨單時，用黑身／白皮（料號第 3 碼 D）＋熱處理（雙合鑫、金元達 H_ 料號）＋表面處理加工費（Z04…，對照在設定 › 加工成本），每 KG 乘單重。量少一批的低消（數量 1、單價 ≥100）不算單價。平華司沒有進價時，用阡阡牌價 × 倍數（預設 1.24）。
- **代工廠（隆勝等）進貨單記成品**（2026-11-24 使用者定）：線材＋製作費合併成一行成品（支數、每支單價＝線材金額＋製作費 ÷ 支數），單重＝線材 KG × 1000 ÷ 支數。原本的線材單價、工錢記在成品商品的 `mkWire`（線材 元／公斤）、`mkFee`（工錢 元／百支 H）。注意：`labor` 是螺絲包配方的「每包工錢」，跟 `mkFee` 不同。
- **勾「代工廠交黑身」（mkPlate）的商品**：不論進貨單是「線材＋製作費」分開，還是已經合併成一行成品，成本都自動加「表面處理每 KG × 單重」（calc.js 的 purIdx 會補上，lab 顯示「＋鍍鎳 26/KG」）。表面處理價格取 proccost.js plateFee（最近一次電鍍進貨）。
- **商品「同義品名」**（`goods.alias`，2026-11-25 使用者要的）：同一個商品的其他叫法（英制／公制、廠商品名、廠商代號），用逗號或頓號隔開，只用來搜尋（全站搜尋、基本資料、開單選商品、App、AI 助理），列印仍用品名。合併商品時，被併入那筆的品名和同義品名會自動加進保留那筆的同義品名（server/db.py merge_goods）。華司公制、英制通用，合併時保留公制。
- **公斤進貨、支數銷貨**（2026-11-25）：商品單位用 PCS，進貨單那行單位選 KG。換算用單重，來源依序：那一行填的「單重 g」→ 商品資料的單重 → 螺絲查價的單重參考（華司的「約 N 個/kg」，`core/pricing.js` 的 `refWt`）→ 依規格估算（`calc.js` 的 `goodsWt`／`wtSrc`／`lineRate`）。存檔時把換算倍數記在那行的 `rate`（湊成整數支）；進貨單填的單重會順手記回沒有單重的商品。沒有單重換不了時，編輯器標紅、存檔前提醒。成本：`purIdx` 會多放一筆換成商品單位的進貨單價（`conv`），賣支數才找得到公斤進貨的成本。
