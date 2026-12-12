# 維護工程與驗收

## 畫面範圍

家長沿用既有「最近檢查／更新詳情」：來源成功復原完整 XML 時顯示正常，格式修復說明留在來源紀錄；零筆、筆數驟降、超過24小時未成功、抓取失敗仍提醒。歷史公告不會因來源失敗而清除。來源的最近成功時間與整體檢查時間分開。原始抓取錯誤留在維護報告，畫面使用簡短說明。

「基本資訊」底部的資料來源區顯示該校的聯絡資訊、開放資訊各自查核日期；超過各自週期（目前30天）時，在該區摘要及對應日期旁顯示「待重新查核」。開啟燈箱會依當天重新判斷，離線或未重新部署也會顯示到期狀態。沒有新增首頁卡片、按鈕或維護儀表板。

## 自動檢查與報告位置

| 檢查 | 時間／觸發 | 結果 |
| --- | --- | --- |
| RSS 每來源狀態與時段覆蓋 | 主排程10:30、16:30；備援11:40、17:40 | Update RSS data 的摘要及 `rss-health` artifact，保留30天；已取得資料則跳過抓取 |
| 主排程紀錄與逾時告警 | 預定12:13、18:13 | RSS schedule watchdog 的摘要及 `rss-watchdog` artifact；告警依GitHub既有Actions通知設定 |
| 快照新鮮度、逐校查核期限及正式站版本 | 每日08:15臺灣時間或手動 | Maintenance health 的摘要及 `maintenance-health` artifact |
| 教育部名錄／市府開放資料比對 | 每週一08:45臺灣時間或手動 | `school-source-comparison` artifact；不覆寫資料 |
| 瀏覽器操作 | PR 或手動 Project checks | Chromium、手機 WebKit，HTML報告、失敗截圖及trace保留14天 |
| 效能預算與回復相容性演練 | PR 或手動 Project checks | `performance` artifact及摘要 |
| 正式站發布檔案核對 | 每次Pages部署後 | `deploy-verification` artifact保留30天 |

GitHub排程可能延遲；本表是排程時間，並非準時完成保證。頁面使用「預定檢查」並以上方最近檢查時間為準；手動執行成功與排程為active，不等於已驗證自動排程準時。追蹤排程時須看Actions中event為schedule的實際執行紀錄，並與預定時段分開記錄。官方限制見[GitHub排程說明](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。來源比對只比較兩份官方CSV；校方PDF、電話及不同版本時段的採用依據仍須人工核對，不會把「下載成功」當成「人工確認正確」。

### RSS主排程、備援與告警

2026/11/18 16:50檢查時尚無該下午的自動執行紀錄；後續在18:25觀察到event=schedule的更新，3,803筆原始公告、44來源、0來源錯誤，並接續部署成功。這證明自動觸發與發布可以運作；舊紀錄未保存對應cron，不能斷言這次一定對應16:30或推定GitHub內部延遲的確切原因。

主排程保留每日10:30／16:30；備援每天各一次，預定11:40／17:40，由原本更新工作流程執行。所有排程明確使用 `timezone: Asia/Taipei`，cron直接寫臺灣時間；判斷器只接受工作流程目前宣告的cron，`tests/test_workflows.py`會核對兩邊一致。這是明確時區設定，並非已證實先前所有延遲都由時區造成。`scripts/rss_schedule.py --gate`以臺灣日期對應原始時段，檢查快照時間及每來源最近成功時間。全部涵蓋該時段便跳過抓取與提交；部分來源失敗仍可由備援再試一次。沒有新公告不當成漏跑。晚到的主排程若已被備援或明確手動讀取覆蓋，也會跳過。跨日延遲採該cron最近一次應執行的日期計算；無法由事件建立時間還原超過一天的原始排隊日期。

四個cron事件共用 `rss-update-main` 排隊；每次排到後才checkout最新main並判斷，避免主排程和備援同時重複抓取。備援只增加每時段一次預定機會，不做無限重試。原有全來源失敗保留歷史、資料契約、正常push及部署權限規則沿用。跳過來源抓取的成功工作流程仍可能接續既有部署核對。

執行名稱保留 `RSS · schedule · <cron>` 或 `RSS · workflow_dispatch · <mode>`。主排程、備援cron與手動執行可以分辨。手動介面的 `manual` 是明確重新讀取；`fallback-check`只演練同一個備援判斷，資料完整時跳過，紀錄仍標為手動，不作為原生排程證據。各次執行的 `rss-update-plan.json`／Markdown會記錄時段、實際判斷及是否抓取，保存在原本的 `rss-health` artifact。

唯讀watchdog預定12:13／18:13執行，分別檢查10:30／16:30時段；即使延遲到另一時段，也按原cron檢查對應時段，手動檢查則看當下最近時段。90分鐘後仍缺主排程、未成功或延遲啟動，分別保留 `primary-run-missing`、`primary-run-incomplete`、`primary-start-delayed` 時序警告。警告不會被當成原生準時成功，但若目前資料已完整取得且發布一致，也不將已恢復的延遲誤報為全站更新失敗。

報告分開列 `errors`、`warnings` 及 `status`。只有目前仍存在的資料逾時、發布落後／不一致，或檢查不可用，才以非零退出造成失敗告警；時序警告使用GitHub warning annotation及摘要，檢查流程成功退出。遲到且資料尚未恢復時仍會失敗，並同時保留延遲警告。手動或備援補上資料不會消除主排程警告，也不會變成原生排程準時的證據。報告另列run_attempt與run_started_at，讓手動重跑能與原始事件建立時間分辨。執行名稱未含cron的紀錄不會被當成主排程。

原先失敗紀錄44528509724／44593488105均為資料已恢復且正式版本一致，唯一錯誤為 `primary-start-delayed`。這兩個真實案例已納入回歸測試，避免已恢復的歷史延遲再次觸發「All jobs have failed」信件。

正式資料與checkout不同時，給新快照20分鐘發布寬限。等時間但內容不同會告警；正式資料比這次checkout更新則不誤判為落後。API或正式站無法檢查也會失敗並留下 `check-unavailable` 報告。每個預定時段只安排一次watchdog檢查，以免同一漏跑狀態每小時重複通知。

告警使用GitHub工作流程失敗狀態與既有通知偏好，沒有寄送其他服務的訊息，也沒有新增憑證或issue。watchdog只有contents／actions讀取權限，不會抓學校RSS、提交資料、觸發補跑或自建循環。它與備援同屬GitHub：GitHub整體排程延遲或中斷時，兩者都可能晚到，這不是獨立平台備援或準時保證。

來源分類共用 `news-health.mjs`。首次失敗為warning；已提交的來源連續失敗達3次、或失敗且上次成功超過24小時為error。零筆及大幅減少為warning。修復後完整驗證通過的XML屬正常。`consecutiveFailures` 自新版本開始計算，來源恢復時歸零；全來源失敗不發布快照，因此全失敗嘗試只留在Actions報告，次數不跨這類失敗累計。超過24小時未成功仍會升級。既有版本沒有次數時不虛構歷史。

健康檢查只對維護工作標記失敗，不會撤下仍可用的公告。RSS流程保留健康報告但繼續發布通過契約驗證的部分成功結果；全來源失敗仍保留全部公開檔案。沒有自動開issue或寄送額外通知；提醒依GitHub既有Actions通知設定。原始錯誤在 `feed-attempt.json`，健康分類在 `health.json`。

午餐使用瀏覽器直接讀官方API，發布的備援菜單日期不能代表即時瀏覽器狀態。GitHub伺服器被官方拒絕時，不推論家長端故障，也不啟用雲端午餐抓取排程。

## 本機與CI

CI固定使用Node26、Python3.12，定義在 `.github/actions/setup/action.yml`；只鎖大版本，每次執行自動取用該系列最新的小版本（含安全修正）。本機版本寫在 `.nvmrc`（Node大版本）與 `.python-version`；Node以 `nvm install` 安裝或更新到26系列最新版，`nvm use` 切換。`check_project.py` 遇到較舊的Python會直接停止並說明。網站執行不依賴npm套件；只有瀏覽器測試需安裝鎖定版本的開發依賴。Dependabot每月提供npm與Actions更新PR，仍須通過檢查再合併。

```sh
python3 scripts/build_site.py
python3 scripts/check_project.py
python3 scripts/build_site.py --output dist
npm ci --ignore-scripts
npx playwright install chromium webkit
npm run test:browser
node scripts/health_report.mjs
node scripts/performance_budget.mjs
node scripts/measure_performance.mjs
node scripts/recovery_drill.mjs
```

一般瀏覽器案例停用worker，攔截官方API並使用固定資料；PWA離線案例才啟用worker，不呼叫官方API。涵蓋預設分類、多選、搜尋／分頁分享及重載、燈箱Escape／返回／前進、焦點、背景鎖定與捲動還原、菜色展開、錯校／錯日、320／390px及離線重開。HTML報告另附公告可操作與午餐顯示的等待基線；這是本機伺服器、測試資料及自動化等待的量測，不是實體手機的網路效能。這些是自動瀏覽器驗證，不替代iPhone／iPad Safari實機手勢及輔助使用驗收。

午餐與基本資訊共用 `dialog-controller.mjs` 管理返回、鎖住背景捲動、焦點循環及關閉；資料讀取／取消仍由午餐模組負責。焦點排除收合details內的隱藏連結，避免WebKit落入不可見內容。

`performance-baseline.json`記錄打包後JS／CSS、離線預載（含五校HTML及圖片）、逐校資料位元組。程式與離線檔案允許15%加1KiB成長；逐校資料按公告數同比成長並加20%與16KiB餘裕，另有10MB原始／2MBgzip上限。gzip是估算壓縮大小，實際傳輸視主機設定。Node處理時間獨立記錄，不當手機速度門檻。新增功能確需改預算時，先檢查原因，再執行 `node scripts/performance_budget.mjs --record` 並審查baseline差異。

## 程式寫法規則

`tests/code-rules.test.mjs` 掃描所有原始碼目錄（含日後新增的目錄），以下寫法違反時檢查會失敗：

- HTML 跳脫只用 `format.mjs` 的 `esc`。
- 台北時區日期格式只用 `taipeiFormat`／`taipeiDay`；一天的毫秒數只用 `DAY`。
- SHA-256 雜湊只用 `sha256Hex`；請求逾時只用 `withDeadline`。
- Python 發布資料時，逐檔替換與失敗回復只用 `scripts/atomic_files.py` 的 `replace_files`。
- Python 台北時區只用 `scripts/taipei_time.py` 的 `TAIPEI`；解析 ISO 時間直接用 `datetime.fromisoformat`，不手動把 `Z` 換成 `+00:00`（因此需要 Python 3.11 以上，專案固定 3.12）。
- 不得新增零延遲計時器補時序，也不得加入忽略檢查的標記。

## 發布與回復

發布時由實際 `dist/` 記錄每個公開檔案的SHA-256與位元組數，並保存建置的精確commit。部署後由唯讀job核對正式站的所有公開檔案（`.nojekyll`除外），含頁面、版本、分校資料、午餐備援、樣式與模組；最多6次重試，容許CDN傳播。舊頁、缺檔、內容不同或HTTP錯誤都算失敗，原始碼成功建置不等於已部署驗證成功。不自動回退，避免恢復程式時連帶覆蓋更新的公告。

回復演練會在暫存目錄載入 `maintenance/recovery-baseline.json` 指定的已知舊版讀取程式，逐校驗證它可讀取目前線上資料及相同的離線快照；不切換工作目錄、不寫入正式站。CI保留Git歷史供演練使用。這驗證讀取格式相容性，並未在正式站切換版本。worker清理／跨版本快取另外由既有單元測試驗證。

正式故障處理：

1. 保存失敗的部署驗證報告，先判斷CDN傳播、檔案缺少、資料契約或畫面問題。
2. 從最新main開修復分支；回復有問題的程式、模板、樣式，保留目前一致的 `data/`。若資料schema真的不相容，先做遷移／相容性修復，不套用單檔回退。
3. 重新產生頁面、shell與manifest，執行完整離線、瀏覽器、效能及回復演練。
4. PR檢查通過後合併，由正常Pages流程部署，等部署核對成功。不要直接重跑一個舊artifact覆蓋較新資料。
