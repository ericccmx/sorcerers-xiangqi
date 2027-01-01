<p align="center"><img src="game/public/icons/icon-512.png" alt="巫师 · 象棋 图标：红帅劈碎敌将" width="200"></p>

<h1 align="center">巫师 · 象棋</h1>

<p align="center"><a href="README.md">English</a> · <b>中文</b></p>

在一座幽暗的哥特式拱顶大殿中，以高耸的石像作为棋子，在巨大的棋盘上对弈中国象棋。大殿由火光与月光照亮：棋子在石板上磨地而行，被吃的石像当场碎裂，将死时败方的将帅轰然炸开，殿中烈火随之咆哮。游戏直接在浏览器中运行，支持电脑、平板和手机，可与电脑对弈、同一设备双人对战，或开设可分享链接的在线房间。

**立即游玩：** https://chess.ericccmx.com

| 棋盘 | 近观棋子 | 将死 |
|---|---|---|
| ![整个棋盘](docs/board.jpg) | ![展示台上的石像](docs/showcase.jpg) | ![败将碎裂](docs/finale.jpg) |

技术上使用 three.js（渲染、GPU 流体模拟火焰、后期特效）、自行编写的象棋规则引擎和在 Web Worker 中运行的 alpha-beta 电脑棋手、用 Blender 处理模型的流程，以及用于在线房间的 Cloudflare Worker + Durable Objects。源代码公开，可免费用于非商业用途（见[许可](#许可)）。

## 运行

```bash
cd game && npm install
npx wrangler dev --port 8787     # 房间服务器（需先在 dist/ 构建：npx vite build）
npm run dev                      # 客户端位于 http://127.0.0.1:5181，/api 转发到 :8787
```

模式（“对局”按钮）：与电脑对弈，共五个难度（入门 … 大师），可选红方或黑方 · 同一设备双人对战（镜头会转向轮到走棋的一方） · 在线房间：“建立房间”会生成 5 个字母的房号和链接（`/?room=房号`）；最先进入的两人对弈，其他人观战，再战时双方交换颜色，刷新页面即可回到房间。

默认为英文；可通过按钮栏、加载画面或“对局”菜单切换为中文（每台设备会记住选择）。亮度和音效设置同样会记住；网址加上 `?mute` 可强制静音。

操作：点击棋子，再点击发光的落点 · 默认视角显示整个棋盘，并会缓缓左右摆动，直到你移动镜头为止——拖动可旋转和倾斜棋盘，滚轮／双指／触控板双指可缩放，双指左右滑动或方向键可旋转 · `V` 切换低角度电影视角 · `R` 回到全局视角 · 按“观”再点击任一棋子（红黑皆可；或将鼠标指向棋子按 `F`，触屏设备长按棋子）即可让该石像单独立于暗色展示台上，并显示其走法：拖动旋转（松手后会继续转动一点，闲置时缓慢自转），滚轮／双指缩放，方向键也可以，‹ › 或 `[` `]` 切换到下一种棋子，`Esc`／“返回棋盘”离开。电脑上的展示台会加载完整细节模型。

棋盘上的石像模型已简化为每座约 2–2.9 万个三角形（展示台用的完整细节版本在 `game/public/models/hi/`，原始模型在 `game/assets-src/models/`），阴影贴图只在有东西移动时才重绘。手机和平板会加载 `public/models/m/`（模型相同；颜色贴图最大 1024 px、细节贴图 512 px：显存中的贴图约 240 MB，而不是约 1.1 GB——后者会让 iOS 关闭页面），以 1.5–2 倍分辨率渲染，并支持双指缩放和长按棋子近观。修改任何模型后请重新生成：`npm run assets:mobile`。可用 `?q=low`／`?q=high` 强制使用任一模式。

## 部署

```bash
cd game && npx vite build && npx wrangler deploy
```

`wrangler.jsonc` 会部署一个 Worker（`xiangqi-grand`）：以静态资源提供 `dist/`，将 `/api/room/:code` 转交给 `Room` Durable Object（保存权威的棋步记录，用同一套规则引擎验证，使用 WebSocket 休眠，闲置 14 天的房间会自动删除），并绑定自定义域名 chess.ericccmx.com。

安全性：`public/_headers` 会发送严格的 CSP（只允许同源和 Cloudflare Web Analytics，不允许内联脚本，为 Draco 解码器开放 `wasm-unsafe-eval`）、HSTS、`X-Frame-Options: DENY`、nosniff、`Referrer-Policy: no-referrer`、COOP/CORP，以及严格限制的 Permissions-Policy。Worker 只接受 `GET`，要求 socket 的 `Origin` 必须是本站，会验证房号和客户端 ID，并限制每个地址每分钟最多 30 次房间连接（`CONNECT_LIMIT` 速率限制绑定）。每个房间最多 40 个连接、单条消息 512 字节、每个连接每 10 秒最多 30 条消息（超量或刷屏的连接会被关闭），每一步棋的字段类型和范围都会在交给规则引擎前检查，超过 600 步的对局判为和棋。客户端在显示任何来自网络的内容前都会先转义。

## 部署你自己的版本

1. 在 GitHub 上 fork 本仓库，然后运行 `cd game && npm install`。
2. 在 `game/wrangler.jsonc` 中修改 `name`，并把 `routes` 换成你自己的域名（或删除它，改用 `*.workers.dev` 地址）。
3. 在 `game/public/_headers` 的 `connect-src` 中，把 `wss://chess.ericccmx.com` 换成你的域名。
4. 运行 `npx vite build && npx wrangler deploy`（需要 Cloudflare 账号；Durable Objects 和速率限制绑定在免费套餐中即可使用）。

## 原始模型（Git LFS）

高面数的原始模型（`assets/source/`，约 670 MB）和简化前的棋子模型（`game/assets-src/models/`）用 [Git LFS](https://git-lfs.com) 存放。运行或部署游戏不需要它们——`game/public/models/` 中的优化模型是普通文件。如需下载：克隆前先运行 `git lfs install`，或克隆后运行 `git lfs pull`。Blender 工作文件（`blender/work/`）是脚本可重建的缓存，不在仓库中。

## 目录结构

```
assets/source/        原始 GLB（未修改）
blender/scripts/      Blender 处理流程（运行方式：blender -b --python <脚本> -- <参数>）
  process.py          每枚棋子：减面 → 修整 → 切除旧底座 → 阵营配色 → Draco/WebP GLB
  surgery.py          个别棋子的修正（黑士移除柱子、兵的面甲 + 红缨、红士红缨、黑车宝珠／龙）
  texgrade.py         烘焙 PBR 贴图的阵营调色（红：黑钢／深红／金；黑：黑曜石／枪铁灰）；
                      `metalize` 把石质棋子（相）变成铸铁，`cloth` 在 UV 重叠时让披风使用独立材质
  pedestal.py         两方共用的底座（红方取自帅，黑方取自黑炮）
  castle.py           城堡场景缩放为米，中庭地面在 y=0
  hall.py             程序化生成的哥特式大殿（柱、肋拱、尖窗、玫瑰窗、石砌贴图，
                      以及烘焙在顶点色中的 AO 和火炬光）→ game/public/models/hall.glb
  preview.py, ortho.py   转台／测量用正交预览渲染
blender/work/         .blend 输出和减面缓存（dec_*.blend）
blender/previews/     预览渲染图
game/                 Vite + three.js 客户端
  public/models/      导出的 GLB
  src/engine/         规则引擎、电脑棋手（alpha-beta、worker）、测试：`npm test`
  src/                渲染、棋盘、棋子、特效、音效、游戏控制、在线客户端（net.js）
  src/fire.js         GPU 流体模拟火焰（平流、浮力、涡度、压力求解、黑体着色）
  worker/index.js     Cloudflare Worker + 在线对局用的 Room Durable Object
```

重建单个棋子（按 `assets/source/` 中的文件名，例如兵）：`cd blender/scripts && blender -b --python process.py -- 兵`（删除 `blender/work/dec_<id>.blend` 可强制重新减面）。

## 许可

可在**非商业**用途下自由使用、研究、修改和分享。

- **代码**（JavaScript、着色器、HTML/CSS、Worker、Blender 脚本、构建工具）：[PolyForm Noncommercial 1.0.0](LICENSE)。
- **模型、贴图、图标和图片**（`assets/`、`game/assets-src/`、`game/public/models/`、`game/public/icons/`、`blender/previews/`、`docs/`）：[CC BY-NC 4.0](LICENSE-ASSETS)。署名：“Sorcerer's Xiangqi by ericccmx”。
- **第三方：** `game/public/draco/` 中的 Draco 解码器属于 Google，采用 [Apache License 2.0](https://github.com/google/draco/blob/main/LICENSE)。npm 依赖包（three.js、Vite、Wrangler 等）沿用各自的许可。

**商业用途**（销售、营利运营、用于付费产品、投放广告等）需要另行获得许可。请[提交一个 issue](https://github.com/ericccmx/sorcerers-xiangqi/issues) 咨询。

以上中文说明仅供参考，许可条款以 `LICENSE` 和 `LICENSE-ASSETS` 中的英文原文为准。
