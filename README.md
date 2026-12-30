# HK Live Transit · 香港实时交通路线与到站时间仪表板

响应式（Desktop + Mobile Browser + PWA）香港实时交通 Web 应用，整合 **10 个香港政府 DATA.GOV.HK 实时及空间开放数据集**，并支援 **FCM (Firebase Cloud Messaging) + PWA 到站推送通知**。

## 核心功能

1. **统一搜寻（巴士站名 / 路线编号 / 港铁 / 轻铁 / 小巴 / 渡轮）**
   - 支援繁体中文、简体中文及英文搜寻（如输入 `1A`、`968`、`A21`、`720`、`荃湾`、`旺角`、`Central`、`505`、`16`、`榕树湾`）。
   - 支援 GPS **「附近车站」** 一键定位 900 米内所有交通工具站点。
2. **实时交互地图（Leaflet + 真实道路轨迹）**
   - **巴士 / 专线小巴**：自动贴合香港真实道路网络绘制行驶路线，标注全部沿线编号车站，支援一键切换往返方向与班次变体，并根据官方实时 ETA 在路线上估算显示即将到站的车辆指示牌。
   - **港铁（10 条主干线）/ 轻铁（11 条路线）**：内置全港铁官方色彩路网底图与 97 个港铁站 + 68 个轻铁站，点击任意站点即可查看上下行/月台实时列车班次（`ttnt` 分钟倒数、目的地、月台号、延误提示）。
   - **港九小轮（HKKF）**：显示航线轨迹及中环 ↔ 榕树湾 / 索罟湾 / 坪洲 / 喜灵洲实时船期 ETA。
   - **实时路况与侦速摄影机图层**：可自由开关香港主要干道实时车速探测器（畅顺 / 缓慢 / 挤塞 km/h、流量、占用率）及运输署官方侦察车速摄影机箱（SEC）位置。
3. **Mobile Browser 响应式 + PWA + FCM 到站推送通知**
   - 桌面端采用左侧浮动控制面板 + 全屏地图；手机浏览器采用底部三段式可展开面板（地图优先 / 半屏 / 全屏）+ 底部导航栏，适配 iOS / Android 安全区（`viewport-fit=cover`）。
   - 内置 `manifest.webmanifest` 与统一 Root Scope Service Worker（`public/firebase-messaging-sw.js`），支援安装至手机主画面（PWA）。
   - 支援在任意车站设定 **「提前 3 / 5 / 10 分钟到站提醒」**：后端每 30 秒轮询香港政府实时 ETA，到达阈值后透过 **FCM HTTP v1**（配置 Service Account 时支援关屏后台推送）及 **PWA Service Worker Notification / SSE** 实时触发通知。

## 已接入的香港政府开放数据集（DATA.GOV.HK）

| # | 数据集 | 接入方式 |
|---|---|---|
| 1 | Real-time MTR train information | `rt.data.gov.hk/v1/transport/mtr/getSchedule.php` |
| 2 | Real time Arrival Data of KMB & Long Win Bus | `data.etabus.gov.hk/v1/transport/kmb/*` |
| 3 | Traffic Data of Strategic / Major Roads | `traffic_speed_volume_occ_info.csv` + `rawSpeedVol-all.xml` |
| 4 | Real-time arrival data of green minibuses (GMBs) | `data.etagmb.gov.hk/*` |
| 5 | Real-time Light Rail train information | `rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule` |
| 6 | HKKF Ferry Timetables, Faretables & ETA | `hkkfeta.com/opendata/*` |
| 7 | Routes and fares of public transport (GeoJSON) | `static.data.gov.hk/td/routes-fares-geojson/JSON_*.json` |
| 8 | Real-time "Next Bus" arrival time of Citybus | `rt.data.gov.hk/v2/transport/citybus/*` |
| 9 | Locations of Speed Enforcement Camera housing | `td.gov.hk/.../locations_of_sec.kmz`（含 HK1980→WGS84 转换） |
| 10 | Road Network (2nd Generation) / IRN | `irnAvgSpeed-all.xml` + 道路速度段统计 |

## 快速启动

```bash
npm install
# 开发模式（前端 Vite :5173 + 后端 Express API :3001）
npm run dev

# 生产模式构建与启动（单端口 :3001 同时提供 PWA 前端与 API）
npm run build
npm start
```

## 启用 FCM (Firebase Cloud Messaging) 推送设置

1. 在 [Firebase Console](https://console.firebase.google.com/) 建立或打开专案 → **Project Settings → Cloud Messaging**。
2. 取得 Web App 的 `apiKey`, `projectId`, `messagingSenderId`, `appId` 以及 **Web Push certificates (VAPID Key)**。
3. 可直接在网页右上角 **「FCM / 到站推送」→「Firebase Web / FCM VAPID 密钥设定」** 中填入并储存，或复制到 `.env`（参见 `.env.example`）。
4. 如需在手机关闭网页标签后仍由服务器后台发送真实 FCM 推送，可在 `.env` 中配置 `FIREBASE_SERVICE_ACCOUNT_PATH`（Firebase Service Account JSON 路径）。
5. **iOS 手机用户**：请使用 Safari 打开网站，点击底部 **「分享」→「加入主画面」** 安装为 PWA 后再开启，即可正常接收 Web Push / FCM 通知。
