# 户外地图 · Android 源码（v6.8）

一个离线优先的户外轨迹 App：记录轨迹、导入导出 GPX/KML/KMZ/TCX/FIT、离线地图、
离线路由与导航、照片与路点、心率带接入。

## 用 Android Studio 打开

1. 安装 Android Studio（Hedgehog 或更新）
2. `File → Open`，选择本目录
3. 等 Gradle 同步完成（会自动下载 AGP 8.5.2 和 SDK 35）
4. 插上手机，点运行；或 `Build → Build APK(s)`

命令行：

```bash
./gradlew assembleDebug      # 产物在 app/build/outputs/apk/debug/
./gradlew assembleRelease    # 用 debug 签名，仅测试用
```

> 本工程未使用 AndroidX，界面全部在 WebView 里，所以依赖只有一项：
> `app/libs/brouter-core.jar`（离线路由引擎，MIT 许可，已预编译）。

## 目录结构

```
app/
  AndroidManifest.xml      权限、Activity、前台服务
  src/com/dshgo/fieldmap/
    MainActivity.java      WebView 容器 + JS 桥（N.*）+ 相机/文件/分享/SAF
    GpsService.java        前台定位服务，采点、气压计、通知栏控制
    HRManager.java         蓝牙心率带（BLE 0x180D / 0x2A37）
    Router.java            BRouter 封装：经纬度进、路线 JSON 出
    Mbtiles.java           MBTiles 离线包读取
  assets/
    index.html             界面骨架
    app.css                全部样式（深/浅色主题变量在 :root 与 body.light）
    app.js                 全部交互逻辑（约 3500 行，单文件）
    geo.js                 坐标换算（WGS84↔GCJ02）、距离、GPX 生成
    db.js                  IndexedDB 封装
    vendor/leaflet/        Leaflet 1.9.4
    profiles/              BRouter 路由画像 + lookups.dat（必须一起打包）
  res/drawable-nodpi/      应用图标
  libs/brouter-core.jar    路由引擎
```

## 常改的地方

- **界面样式**：`app/assets/app.css`，顶部有 `:root` 变量（颜色、圆角、玻璃），
  浅色主题在 `body.light`
- **交互逻辑**：`app/assets/app.js`，按 `/* ---------- 模块 ---------- */` 分段
- **原生能力**：`app/src/.../MainActivity.java` 里的 `class Bridge`，新增方法后
  在 `app.js` 里用 `N.方法名()` 调用
- **版本号**：改 `app/build.gradle` 的 `versionName`，以及 `app/assets/app.js` 里
  搜 `户外地图 · 版本` 的显示文案

## 打包注意事项

- 调试安装用 debug 签名即可；要发布请自备 keystore 并改 `build.gradle` 的
  `signingConfig`
- 路由数据（`.rd5` 5°×5° 区块）不随包分发，App 运行时会从
  `http://brouter.de/brouter/segments4/` 下载，也可把文件放进
  `files/segments/` 目录
- `android:usesCleartextTraffic="true"` 是为了让上述 HTTP 下载可用，若改为
  HTTPS 源可以去掉

## 第三方

- Leaflet 1.9.4（BSD-2）
- BRouter core（MIT），路由数据来自 OpenStreetMap（ODbL）
- 地图瓦片：高德、OpenStreetMap、Esri、OpenTopoMap，各自遵循其使用条款


## v6.8 升级亮点（iOS 液态玻璃版）
- **iOS 26 液态玻璃视觉重装**：全面升级毛玻璃折射（`backdrop-filter: blur(28px) saturate(195%)`）、高光描边、微阴影与深浅色自适应主题，并修复桌面应用名中文乱码。
- **GitHub Actions 云端自动出包**：内置 `.github/workflows/build-apk.yml`，推送至 GitHub `main` 分支约 1 分钟即可在 **Actions** 页面下载 `FieldMap-v6.8-iOS-Glass.apk`。
- **本地 SRTM `.hgt` 离线 DEM 高程与坡度引擎**：右上角「+」直接导入 `.hgt` 文件，地图悬浮坐标芯片自动离线显示当前中心点海拔与地形坡度。
- **新增国内「天地图」底图**：内置天地图卫星与地形底图，在设置中填入免费申请的天地图 Token 即可零偏移使用。
