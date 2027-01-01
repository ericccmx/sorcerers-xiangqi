<p align="center"><img src="game/public/icons/icon-512.png" alt="巫師 · 象棋 圖示：紅帥劈碎敵將" width="200"></p>

<h1 align="center">巫師 · 象棋</h1>

<p align="center"><a href="README.md">English</a> · <b>中文</b></p>

在一座幽暗的哥德式拱頂大殿中，以高聳的石像作為棋子，在巨大的棋盤上對弈中國象棋。大殿由火光與月光照亮：棋子在石板上磨地而行，被吃的石像當場碎裂，將死時敗方的將帥轟然炸開，殿中烈火隨之咆哮。遊戲直接在瀏覽器中執行，支援電腦、平板與手機，可與電腦對弈、同一裝置雙人對戰，或開設可分享連結的線上房間。

**立即遊玩：** https://chess.ericccmx.com

| 棋盤 | 近觀棋子 | 將死 |
|---|---|---|
| ![整個棋盤](docs/board.jpg) | ![展示台上的石像](docs/showcase.jpg) | ![敗將碎裂](docs/finale.jpg) |

技術上使用 three.js（渲染、GPU 流體模擬火焰、後製特效）、自行撰寫的象棋規則引擎與在 Web Worker 中執行的 alpha-beta 電腦棋手、以 Blender 處理模型的流程，以及用於線上房間的 Cloudflare Worker + Durable Objects。原始碼公開，可免費用於非商業用途（見[授權](#授權)）。

## 執行

```bash
cd game && npm install
npx wrangler dev --port 8787     # 房間伺服器（需先在 dist/ 建置：npx vite build）
npm run dev                      # 用戶端位於 http://127.0.0.1:5181，/api 轉發至 :8787
```

模式（「對局」按鈕）：與電腦對弈，共五個難度（入門 … 大師），可選紅方或黑方 · 同一裝置雙人對戰（鏡頭會轉向輪到走棋的一方） · 線上房間：「建立房間」會產生 5 個字母的房號與連結（`/?room=房號`）；最先進入的兩人對弈，其他人觀戰，再戰時雙方交換顏色，重新整理頁面即可回到房間。

預設為英文；可從按鈕列、載入畫面或「對局」選單切換為中文（每台裝置會記住選擇）。亮度與音效設定同樣會記住；網址加上 `?mute` 可強制靜音。

操作：點選棋子，再點發光的落點 · 預設視角顯示整個棋盤，並會緩緩左右擺動，直到你移動鏡頭為止——拖曳可旋轉與傾斜棋盤，滾輪／雙指／觸控板雙指可縮放，雙指左右滑動或方向鍵可旋轉 · `V` 切換低角度電影視角 · `R` 回到全局視角 · 按「觀」再點任一棋子（紅黑皆可；或游標指向棋子按 `F`，觸控裝置長按棋子）即可讓該石像單獨立於暗色展示台上，並顯示其走法：拖曳旋轉（放手後會繼續轉動一點，閒置時緩慢自轉），滾輪／雙指縮放，方向鍵亦可，‹ › 或 `[` `]` 切換到下一種棋子，`Esc`／「返回棋盤」離開。電腦上的展示台會載入完整細節模型。

棋盤上的石像模型已簡化為每座約 2–2.9 萬個三角形（展示台用的完整細節版本在 `game/public/models/hi/`，原始模型在 `game/assets-src/models/`），陰影貼圖只在有東西移動時才重繪。手機與平板會載入 `public/models/m/`（模型相同；顏色貼圖最大 1024 px、細節貼圖 512 px：GPU 貼圖記憶體約 240 MB，而非約 1.1 GB——後者會讓 iOS 關閉分頁），以 1.5–2 倍解析度渲染，並支援雙指縮放與長按棋子近觀。修改任何模型後請重新產生：`npm run assets:mobile`。可用 `?q=low`／`?q=high` 強制使用任一模式。

## 部署

```bash
cd game && npx vite build && npx wrangler deploy
```

`wrangler.jsonc` 會部署一個 Worker（`xiangqi-grand`）：以靜態資源提供 `dist/`，將 `/api/room/:code` 轉交給 `Room` Durable Object（保存權威的棋步紀錄，以同一套規則引擎驗證，使用 WebSocket 休眠，閒置 14 天的房間會自動刪除），並綁定自訂網域 chess.ericccmx.com。

安全性：`public/_headers` 會送出嚴格的 CSP（只允許同源與 Cloudflare Web Analytics，不允許內嵌腳本，為 Draco 解碼器開放 `wasm-unsafe-eval`）、HSTS、`X-Frame-Options: DENY`、nosniff、`Referrer-Policy: no-referrer`、COOP/CORP，以及嚴格限制的 Permissions-Policy。Worker 只接受 `GET`，要求 socket 的 `Origin` 必須是本站，會驗證房號與用戶端 ID，並限制每個位址每分鐘最多 30 次房間連線（`CONNECT_LIMIT` 速率限制綁定）。每個房間最多 40 個連線、單則訊息 512 位元組、每個連線每 10 秒最多 30 則訊息（超量或洗版的連線會被關閉），每一步棋的欄位型別與範圍都會在交給規則引擎前檢查，超過 600 步的對局判為和棋。用戶端在顯示任何來自網路的內容前都會先跳脫處理。

## 架設你自己的版本

1. 在 GitHub 上複製（fork）本儲存庫，然後執行 `cd game && npm install`。
2. 在 `game/wrangler.jsonc` 中修改 `name`，並把 `routes` 換成你自己的網域（或刪除它，改用 `*.workers.dev` 網址）。
3. 在 `game/public/_headers` 的 `connect-src` 中，把 `wss://chess.ericccmx.com` 換成你的網域。
4. 執行 `npx vite build && npx wrangler deploy`（需要 Cloudflare 帳號；Durable Objects 與速率限制綁定在免費方案中即可使用）。

## 原始模型（Git LFS）

高面數的原始模型（`assets/source/`，約 670 MB）與簡化前的棋子模型（`game/assets-src/models/`）以 [Git LFS](https://git-lfs.com) 存放。執行或部署遊戲不需要它們——`game/public/models/` 中的最佳化模型是一般檔案。若要下載：複製前先執行 `git lfs install`，或複製後執行 `git lfs pull`。Blender 工作檔（`blender/work/`）是腳本可重建的快取，不在儲存庫中。

## 目錄結構

```
assets/source/        原始 GLB（未修改）
blender/scripts/      Blender 處理流程（執行方式：blender -b --python <腳本> -- <參數>）
  process.py          每枚棋子：減面 → 修整 → 切除舊底座 → 陣營配色 → Draco/WebP GLB
  surgery.py          個別棋子的修正（黑士移除柱子、兵的面甲 + 紅纓、紅士紅纓、黑車寶珠／龍）
  texgrade.py         烘焙 PBR 貼圖的陣營調色（紅：黑鋼／深紅／金；黑：黑曜石／槍鐵灰）；
                      `metalize` 把石質棋子（相）變成鑄鐵，`cloth` 在 UV 重疊時讓披風使用獨立材質
  pedestal.py         兩方共用的底座（紅方取自帥，黑方取自黑炮）
  castle.py           城堡場景縮放為公尺，中庭地面在 y=0
  hall.py             程序化生成的哥德式大殿（柱、肋拱、尖窗、玫瑰窗、石砌貼圖，
                      以及烘焙在頂點色中的 AO 與火炬光）→ game/public/models/hall.glb
  preview.py, ortho.py   轉檯／量測用正交預覽渲染
blender/work/         .blend 輸出與減面快取（dec_*.blend）
blender/previews/     預覽渲染圖
game/                 Vite + three.js 用戶端
  public/models/      匯出的 GLB
  src/engine/         規則引擎、電腦棋手（alpha-beta、worker）、測試：`npm test`
  src/                渲染、棋盤、棋子、特效、音效、遊戲控制、線上用戶端（net.js）
  src/fire.js         GPU 流體模擬火焰（平流、浮力、渦度、壓力求解、黑體著色）
  worker/index.js     Cloudflare Worker + 線上對局用的 Room Durable Object
```

重建單一棋子：`cd blender/scripts && blender -b --python process.py -- 兵`（刪除 `blender/work/dec_<id>.blend` 可強制重新減面）。

## 授權

可在**非商業**用途下自由使用、研究、修改與分享。

- **程式碼**（JavaScript、著色器、HTML/CSS、Worker、Blender 腳本、建置工具）：[PolyForm Noncommercial 1.0.0](LICENSE)。
- **模型、貼圖、圖示與圖片**（`assets/`、`game/assets-src/`、`game/public/models/`、`game/public/icons/`、`blender/previews/`、`docs/`）：[CC BY-NC 4.0](LICENSE-ASSETS)。標示來源：「Sorcerer's Xiangqi by ericccmx」。
- **第三方：** `game/public/draco/` 中的 Draco 解碼器屬於 Google，採用 [Apache License 2.0](https://github.com/google/draco/blob/main/LICENSE)。npm 相依套件（three.js、Vite、Wrangler 等）沿用各自的授權。

**商業用途**（販售、營利營運、用於付費產品、投放廣告等）需另行取得授權。請[開一個 issue](https://github.com/ericccmx/sorcerers-xiangqi/issues) 洽詢。

以上中文說明僅供參考，授權條款以 `LICENSE` 與 `LICENSE-ASSETS` 中的英文原文為準。
