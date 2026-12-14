# 摸彩程式接手筆記

整理日期：2026-12-14（Ivy 接手盤點；後端原始碼已唯讀擷取進版控備份，尚未修改任何線上程式或資料）

## 線上位置

- 抽獎／後台：https://wengming-jimmy.github.io/lottery/
- 中獎查詢：https://wengming-jimmy.github.io/lottery/winners.html
- GitHub：https://github.com/wengming-jimmy/lottery （公開倉庫，GitHub Pages）
- 資料庫：Google 試算表「摸彩程式資料庫」
  https://docs.google.com/spreadsheets/d/1xrLvLwMlwlLTT_SP_QijcLzFesOhzYapfs5el8A2LrY/edit
- 後端 API：`config.js` 裡的 Apps Script Web App（`window.LOTTERY_API`）

## 倉庫檔案（main，最新 commit 23aa974「新增活動選單」，2026-11-10）

| 檔案 | 用途 |
|---|---|
| `index.html`（479 行） | 單檔前台：抽獎畫面＋後台設定＋中獎名單三頁，CSS/JS 全內嵌；魔法紫金風格、星空粒子、全螢幕、空白鍵抽獎 |
| `winners.html`（81 行） | 公開中獎查詢頁：依號碼／姓名查詢，每 30 秒自動更新 |
| `config.js`（1 行） | Apps Script API 網址 |
| `README.md` | 只有標題，尚無說明 |
| `apps-script/Code.gs` | 後端原始碼版控備份（2026-12-14 自線上專案擷取，僅整理縮排） |
| `apps-script/README.md` | 後端部署步驟與注意事項 |
| `HANDOVER.md` | 本接手筆記 |
| `tests/full-test.mjs` | 完整功能測試（本機隔離 mock 前後台，`--live` 加線上唯讀檢查） |
| `docs/architecture.png` | 部署架構圖卡（`docs/make-architecture-card.py` 產生） |

外部相依：SheetJS（xlsx 0.18.5，jsDelivr CDN）讀 Excel；離線時 Excel 匯入不可用，CSV／貼上仍可。

## 資料模型（前台狀態 S，整份存取）

```json
{
  "eventId": "uid",
  "eventName": "活動名稱",
  "allowRepeat": false,
  "participants": [{"no": "001", "name": "姓名", "title": "職稱"}],
  "prizes": [{"id": "uid", "award": "頭獎", "item": "品名", "qty": 1, "redraw": true}],
  "results": [{"id": "uid", "prizeId": "uid", "no": "001", "name": "姓名",
               "title": "職稱", "status": "won|void", "time": "2026/12/14 19:00:00"}]
}
```

- 本機備份：`localStorage['lottery_app_v1']`；管理密碼存 `localStorage['lottery_pw']`。
- 後台密碼門（2026-12-14 Jimmy 要求，防活動中誤按）：每次進「後台設定」都要輸管理密碼並向後端驗證，離開後台重新上鎖；離線時輸入與裝置已存密碼一致才放行。抽獎畫面與中獎名單不受影響。此為前台 UI 門，資料讀取仍免密碼（見已知風險 2）。
- 每次修改 `save()`：先寫 localStorage，再 debounce 400ms 整份 `saveAll` 同步試算表；同步中又有修改會排隊再送（pending）。
- 離線可繼續抽，恢復後下一次修改整份同步回去（最後寫入者贏，無版本衝突檢查）。

## 後端 API（Apps Script「摸彩程式後端」，綁定試算表，原始碼在 `apps-script/Code.gs`）

專案編輯器：https://script.google.com/home/projects/1ot_IkD5V70JYTVJsG_U7oSiHUQ056eMABduLxbM--y4pI1JMAyTj9geC/edit （帳號 300a2.office@gmail.com，專案內只有「程式碼.gs」一個檔案）

- `GET`（免密碼）：回 `{ok:true, data:{目前活動整份狀態, events:[{id,name,time}]}}`。
  winners.html 與 index.html 開啟時都靠這個載入。
- `POST`（JSON body 帶 `password`，Content-Type text/plain 避 CORS preflight）：
  - `{action:'check'}` 驗密碼
  - `{action:'saveAll', data:S}` 整份存檔，回傳可帶 `events`
  - `{action:'getEvent', id}` 切換活動、取該活動整份資料
  - `{action:'deleteEvent', id}` 刪除活動（不能刪目前活動，前台先擋）
  - 密碼錯誤回 `{ok:false, error:'auth'}`

試算表分頁（後端維護，前台不直接讀寫試算表）：

| 分頁 | 內容 |
|---|---|
| 設定 | 目前活動 eventName／allowRepeat／eventId，以及 adminPassword（明文） |
| 活動庫 | 每個活動一列：eventId、活動名稱、最後更新、整份 JSON（前綴 `~`） |
| 名單 | 目前活動名單鏡像：號碼、姓名、職稱 |
| 獎項 | 目前活動獎項鏡像：id、獎項名稱、品名、數量、可重抽 |
| 中獎紀錄 | 目前活動紀錄鏡像：id、prizeId、獎項、品名、號碼、姓名、職稱、時間、狀態 |

## 抽獎邏輯

- 一個獎項一次抽出剩餘全部名額：按「點擊施法」開始滾號碼（55ms 換號），再按停止才用 `crypto.getRandomValues` 洗牌（Fisher-Yates）定案。
- 排除規則 `excludedNos()`：不在場作廢（void）者永遠排除；`allowRepeat=false` 時已中獎者也排除；允許重複中獎時中獎者可再中。
- 個別重抽：獎項 `redraw=true` 才顯示「不在場・重抽」；原紀錄標 void 保留，新中獎人插在原紀錄後，滾動 1.5 秒後才存檔。
- 名單匯入：Excel／CSV／貼上（欄位 號碼、姓名、職稱；標題列自動略過；CSV 支援 Big5 fallback）；以號碼（無號碼用姓名）去重。
- 匯出：中獎名單 CSV（BOM，Excel 可開）、全部設定 JSON 備份／還原。
- 活動選單：新增（可沿用名單＋獎項、不帶中獎紀錄）、切換（先存目前活動）、刪除。

## 2026-12-14 19:10 盤點時的資料狀態

活動庫共 3 個活動：

1. **登山暨視障登山感恩餐會**（目前活動，12/14 19:06 更新）：名單 0 人、獎項為預設頭／二／三獎（品名空白）、中獎紀錄 0、不允許重複中獎。
2. **GST 八大志業嘉年華**（12/14 19:02 更新）：名單 45 人、獎項 4 項共 33 名、紀錄 24 筆（中獎 23、不在場 1）、允許重複中獎。
3. **視障登山健行暨歌唱比賽摸彩活動**（11/10 更新）：名單 45 人、獎項 4 項共 53 名、紀錄 0、允許重複中獎。

## 已知風險／待改清單（尚未動工，等 Jimmy 指示）

1. ~~後端原始碼不在版控~~ 已解決（2026-12-14 擷取進 `apps-script/Code.gs`）；部署新版本仍須在 Apps Script 編輯器操作，部署的執行身分／存取權設定未確認、重部署時勿改動。
2. **GET 免密碼**：API 網址公開在 config.js，任何人可讀目前活動完整名單／獎項／中獎紀錄（winners 查詢頁就是這樣運作）。若名單不想公開，需改後端回傳範圍。
3. **整份覆寫、無衝突檢查**：後端有 LockService 鎖避免同時寫入交錯，但兩台電腦同時操作仍是後存的蓋掉先存的。
4. **管理密碼明文**存在試算表「設定」分頁；有試算表權限的人都看得到。
5. 備份 JSON 還原只驗 JSON 格式、不驗欄位結構，壞檔可能讓畫面異常。
6. `cryptoRand` 用 `% n` 有極輕微模偏差，實務可忽略；要更嚴謹可做 rejection sampling。
7. 已有自動化測試 `tests/full-test.mjs`（2026-12-14 首跑 71 項全過，含線上唯讀檢查）；改版前先跑測試再推 GitHub（推送前給 Jimmy 確認）。Excel 上傳走 SheetJS CDN、動畫／全螢幕視覺不在自動測試範圍。

## 開發方式（沿用 Jimmy 既有流程）

- 本機工作副本：`~/workspace/lottery`（git clone 自公開倉庫）。
- 前台修改：改完本機測試 → 給 Jimmy 看內容／確認 → 推 GitHub → GitHub Pages 自動更新。
- 後端修改：改 Code.gs → Jimmy 貼回 Apps Script 部署新版本（網址不變）→ 線上實測。
- 資料修改：直接改試算表前先重讀現況；活動庫 JSON 勿手動改。
