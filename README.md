# NTU FUN — 臺大學生群眾募資平台

115-1 資料庫管理期末專案 · Group 15（b13705017 Chiu Chin-Yu、b13705045 Yeh Chang I、b13705053 Hsu Chin-Cheng）

每位臺大學生每學期會獲得 1000 點，可以用點數支持同學的夢想：社團成發、創業點子、公益服務隊、一場追夢旅程。發起人可以設定里程碑與支持者等級、發布進度動態、邀請團隊成員；支持者可以贊助、留言、檢舉不當活動；平台管理員負責審核檢舉、發放學期點數，並透過數據分析掌握平台營運狀況。

- **前端**：React + Tailwind CSS + shadcn/ui（`src/web`）
- **後端**：Cloudflare Workers + Hono（`src/worker`），登入使用 better-auth（臺大信箱驗證碼或通行金鑰，無密碼）
- **關聯式資料庫**：PostgreSQL（正式環境為 Neon，透過 Hyperdrive 連線）
- **NoSQL 資料庫**：MongoDB（瀏覽與搜尋行為紀錄），經由 Durable Object 寫入
- **圖片**：Cloudflare R2（募資活動圖片、大頭貼），由 Worker 的 `/api/images/:key` 提供
- **金流**：統一金流 PAYUNi UPP（沙盒）

系統設計細節請見 [`sql/README.md`](sql/README.md)（資料表與提案的差異）、[`docs/implementation-notes.md`](docs/implementation-notes.md)（十個主要功能的 SQL、交易與併行控制、NoSQL 設計）與 [`docs/benchmark.md`](docs/benchmark.md)（索引效能比較）。

## AI 使用聲明

本專案實作部分使用 Claude AI 協作生成。

## 本機安裝與執行

需要 Node.js 22 以上與 Docker（Docker Desktop 或 OrbStack）。

```bash
npm install
cp .dev.vars.example .dev.vars        # 本機設定（PayUNi 測試金鑰可先用範例值）
npm run db:up                         # 啟動 PostgreSQL (port 54329) 與 MongoDB (port 27017)
```

接著二選一載入資料：

```bash
# A. 從備份還原（最快，與報告中的數據一致）
docker compose exec -T postgres pg_restore -U ntufun -d ntufun --no-owner --clean --if-exists < db/backup/ntufun.dump
docker compose exec -T mongo mongorestore --gzip --archive --drop < db/backup/mongo.archive.gz
npm run db:migrate                    # 套用備份之後新增的 migration

# B. 重新產生（約 1 分鐘；--small 為開發用小資料集）
npm run db:migrate -- --only 001,003,004,005,007,008
npm run db:seed
npm run mongo:seed
```

兩種方式都要再載入範例圖片（40 張封面、20 張大頭貼，約 1 分鐘）。圖片存在本機模擬的 R2（`.wrangler/state`），不在資料庫備份裡：

```bash
npm run images:seed
```

啟動開發伺服器（Vite + 本機 Workers runtime）：

```bash
npm run dev                           # http://localhost:5173
```

### 示範帳號

沒有密碼：在登入頁輸入 Email（或學號）並按「寄送驗證碼」，再輸入 6 位數驗證碼即可。本機開發時不會真的寄信，驗證碼會印在 `npm run dev` 的終端機（`[email] supporter@ntu.edu.tw · NTU FUN 驗證碼 123456`）。登入後可在「帳號設定」新增通行金鑰，之後不必收信就能登入。

| 帳號                   | 身分                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| `admin@ntufun.tw`      | 平台管理員（檢舉審核、使用者停權、學期點數發放、數據分析）            |
| `organizer@ntu.edu.tw` | 發起人，管理三個熱門募資活動                                          |
| `supporter@ntu.edu.tw` | 一般學生，有剩餘點數可以贊助                                          |
| `<學號>@ntu.edu.tw`    | 其餘七萬名模擬學生（110-1 起入學或在學），例如 `b15408001@ntu.edu.tw` |

註冊時只需填學號與基本資料：系統會把 6 位數驗證碼寄到「學號@ntu.edu.tw」，輸入驗證碼即完成註冊並登入（同時證明你擁有該臺大信箱），之後才能領取學期點數。驗證碼 5 分鐘內有效，最多輸入錯誤 3 次。

## 示範流程

1. **瀏覽與搜尋**：首頁可依「進行中／已結束」與「最新／熱門／募得最多／即將結束」篩選，或搜尋「吉他」、「服務隊」。
2. **贊助（併行控制示範）**：用兩個瀏覽器（或一般視窗＋無痕視窗）分別登入 `supporter@ntu.edu.tw` 與任一學生帳號，打開同一個募資活動，同時按下贊助。兩邊的募得金額與贊助紀錄會在 5 秒內同步更新，餘額不會變成負數。也可以直接執行壓力測試：
   ```bash
   npm run race          # 兩位使用者同時送出 60 筆贊助，驗證餘額與總額一致
   ```
3. **發起與管理**：以 `organizer@ntu.edu.tw` 登入 →「我的募資」→「管理」，可編輯內容、里程碑與支持者等級、發布動態、邀請成員（輸入對方 Email 或學號）、查看支持者與其等級。
4. **儲值**：「點數錢包」→「前往付款」會導向 PAYUNi 付款頁。本機無法接收 PAYUNi 的背景通知，可用模擬器驗證整個流程（加解密、notify／return、重送、竄改）：
   ```bash
   npm run payuni:sim
   ```
5. **管理後台**：以 `admin@ntufun.tw` 登入 → 右上角選單「管理後台」：處理檢舉（駁回或下架）、停權使用者、發放學期點數，以及「數據分析」頁的各項分析（SQL 與 MongoDB）。

## 常用指令

| 指令                                             | 說明                                                                    |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| `npm run dev`                                    | 開發伺服器（前端＋Worker）                                              |
| `npm run build` / `npm run typecheck`            | 建置／型別檢查                                                          |
| `npm run db:migrate`                             | 套用 `sql/` 下尚未執行的 migration                                      |
| `npm run db:seed [-- --small] [-- --no-indexes]` | 產生 PostgreSQL 資料                                                    |
| `npm run mongo:seed`                             | 依 PostgreSQL 資料產生 MongoDB 行為紀錄（最近 180 天，與保留期限相同）  |
| `npm run db:benchmark`                           | 有／無索引的查詢效能比較，輸出 `docs/benchmark.md`                      |
| `npm run db:backup`                              | 匯出 `db/backup/`（pg_dump＋mongodump）                                 |
| `npm run images:seed [-- --remote]`              | 把範例圖片放進 R2（預設本機），並把資料庫中仍是外部網址的圖片改指向它們 |
| `npm run race`                                   | 併行贊助測試                                                            |
| `npm run payuni:sim`                             | PAYUNi 回呼模擬測試                                                     |

## 部署到 Cloudflare（Neon + MongoDB Atlas）

以下步驟會建立雲端資源，請自行執行。

1. **Neon**：建立專案，取得連線字串（direct / unpooled），載入資料（dump 約 55 MB，還原後約 571 MB）：
   ```bash
   pg_restore --no-owner --no-privileges --clean --if-exists -d "$NEON_DIRECT_URL" db/backup/ntufun.dump
   # 或：DATABASE_URL="$NEON_DIRECT_URL" npm run db:migrate && DATABASE_URL="$NEON_DIRECT_URL" npm run db:seed
   ```
2. **MongoDB Atlas**：建立 M0 叢集，Network Access 允許 `0.0.0.0/0`（Workers 沒有固定 IP），載入資料：
   ```bash
   mongorestore --uri "$ATLAS_URI" --gzip --archive=db/backup/mongo.archive.gz --drop
   ```
3. **R2**：建立圖片 bucket（名稱需與 `wrangler.toml` 的 `[[r2_buckets]]` 一致），放入範例圖片：
   ```bash
   npx wrangler r2 bucket create ntu-fundraiser-images
   npm run images:seed -- --remote
   ```
   `images:seed` 也會改寫 `DATABASE_URL` 指向的資料庫，但 `db/backup/ntufun.dump` 已經是改寫後的網址，重跑也不會有影響。bucket 不需要公開，圖片一律經由 Worker 提供。
4. **Hyperdrive**：
   ```bash
   npx wrangler hyperdrive create ntufun-db --connection-string="$NEON_DIRECT_URL"
   ```
   把輸出的 id 填入 `wrangler.toml` 的 `[[hyperdrive]]` 區塊 `id`。
5. **Secrets**：
   ```bash
   npx wrangler secret put MONGODB_URI          # Atlas 連線字串（含資料庫名稱 /ntufun）
   npx wrangler secret put BETTER_AUTH_SECRET   # 隨機長字串，例如 openssl rand -base64 32
   npx wrangler secret put BETTER_AUTH_URL      # 部署後的網址，例如 https://ntu-fundraiser.<account>.workers.dev
   npx wrangler secret put PAYUNI_MER_ID
   npx wrangler secret put PAYUNI_HASH_KEY
   npx wrangler secret put PAYUNI_HASH_IV
   npx wrangler secret put GMAIL_USER           # 寄送驗證碼的 Gmail 帳號，例如 ntufun.noreply@gmail.com
   npx wrangler secret put GMAIL_APP_PASSWORD   # 該帳號的應用程式密碼（需先開啟兩步驟驗證）
   ```
   應用程式密碼在 Google 帳戶 →「安全性」→「兩步驟驗證」開啟後 →「應用程式密碼」產生（16 碼）。未設定時不會寄信，驗證碼只會寫在 Worker log，使用者將無法登入或完成註冊。寄件人顯示名稱可用 `[vars]` 的 `MAIL_FROM_NAME` 調整（預設「NTU FUN」）；Gmail 一般帳號每天約可寄 500 封。
6. **部署**：`npm run build && npx wrangler deploy`
7. **PAYUNi 沙盒**：NotifyURL／ReturnURL 由系統依部署網址自動帶入（`/api/payuni/notify`、`/api/payuni/return`），在沙盒後台確認商店代號與金鑰一致即可測試信用卡儲值。正式環境請把 `wrangler.toml` 的 `PAYUNI_API_URL` 改為 `https://api.payuni.com.tw/api/upp`。

### 免費方案注意事項

- Workers 免費方案每個請求的 CPU 時間上限為 10 ms，因此不使用密碼（better-auth 預設的 scrypt 雜湊會超時）：登入改用寄到臺大信箱的驗證碼或通行金鑰，兩者都只需要 WebCrypto 原生運算。每次登入都要寄信，Gmail 每天約 500 封的上限也是登入次數的上限；鼓勵使用者新增通行金鑰可以減少寄信量。
- 資料量配合免費額度：PostgreSQL 約 571 MB（310 萬筆贊助；Neon 每個專案 1 GB），MongoDB 約 330 MB（原始事件保留 180 天，由 TTL 索引自動刪除；Atlas M0 512 MB），R2 範例圖片約 2 MB（免費 10 GB）。上傳的圖片會先在瀏覽器縮小並轉成 WebP（封面最長邊 1600 px、大頭貼 256 px），API 只接受 2 MB 以下的 JPEG／PNG／WebP。
- 使用者換掉或移除的圖片不會從 R2 刪除。

## 專案結構

```
src/web/        React 前端（pages/、components/、lib/）
src/worker/     Hono API（routes/）、better-auth、Durable Object（event-sink.ts）、PAYUNi
src/shared/     前後端與腳本共用（PAYUNi 加解密、學號格式）
sql/            schema、索引、分析查詢
scripts/        migration、資料產生、備份、效能與併行測試
db/backup/      資料庫備份
docs/           實作筆記與效能測試結果
report/         計畫書與報告
```

## Mock Payments

This system uses PAYUNi sandbox APIs. You may use the following card numbers to test it:

| Card number        | Brand | Result                                                                |
| ------------------ | ----- | --------------------------------------------------------------------- |
| `4147631000000001` | Visa  | payment succeeds                                                      |
| `3560511000000001` | JCB   | payment succeeds                                                      |
| `4147631000000002` | Visa  | payment fails (simulated 3D Secure mismatch, authorisation cancelled) |
| `3560511000000002` | JCB   | payment fails (simulated 3D Secure mismatch, authorisation cancelled) |

Any future expiry date (e.g. `12/28`) and any 3-digit CVC (e.g. `123`) are accepted. These cards only
work in the sandbox (`sandbox-api.payuni.com.tw`). No real money is charged. A failed payment leaves the
top-up in status `F`, and a successful one credits the points once PayUNi's notify/return arrives.
