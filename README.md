<h1 align="center">DUSKRAIN · 网页版沙二</h1>

<a href="https://cs2.duskrain.cn/"><img width="100%" src="docs/images/duskrain-cover.jpg" alt="DUSKRAIN 在线版宣传图 · 网页版沙二，手机电脑一起玩"></a>

<p align="center">
  <a href="https://cs2.duskrain.cn/"><img src="docs/images/play.svg" width="24%" alt="官网联机"></a>
  <a href="https://www.bilibili.com/toy/duskrain/index.html"><img src="docs/images/toy.svg" width="24%" alt="B 站九图人机"></a>
  <a href="https://github.com/ETO-ze/duskrain-releases"><img src="docs/images/pack.svg" width="24%" alt="下载开服套件"></a>
  <a href="https://space.bilibili.com/647139390"><img src="docs/images/up.svg" width="24%" alt="B 站作者空间"></a>
</p>

<div align="center">

**在浏览器里约一局。电脑开房，手机点开链接就能加入。** 一间房最多 10 人，没到齐的席位可以交给人机。

[进入联机大厅](https://cs2.duskrain.cn/)　·　[去 B 站单人试玩](https://www.bilibili.com/toy/duskrain/index.html)　·　[下载与安装](https://github.com/ETO-ze/duskrain-releases)　·　[反馈问题](https://github.com/ETO-ze/dust2-web/issues)

</div>

## 第一次开房

**已经收到邀请的朋友**，复制完整网址，用手机或电脑的浏览器打开。核对房间号和地图，再选阵营。房间码只在开房的那台主机上有意义，单发房间码给另一台服务器的玩家，双方就找不到彼此。

| 场景 | 房主怎么做 | 朋友怎么进 |
| --- | --- | --- |
| 想马上玩 | 打开[官网大厅](https://cs2.duskrain.cn/)，选地图和模式，创建房间 | 点邀请链接。只用浏览器就可以 |
| 只想练习 | 进入 [B 站 Toy](https://www.bilibili.com/toy/duskrain/index.html)，在「设置」旁切全屏，选择难度和人机人数 | 单人模式。第一次加载地图和装备时需要联网 |
| 周末临时约局 | 在 Windows 上装好[开服套件](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md)，用 `Start-Relay.cmd` 开房 | 等房主看到「公网邀请已就绪」再打开链接。房主保持电脑和服务在线 |
| 想有固定网址 | 用[雨云从零开服教程](docs/RAINYUN.md)配置自己的子域名，或把[网站网关](docs/SELF-HOST-WEB.md)接到已有反代 | 收藏自己的大厅网址。每次新建房间，发当次邀请链接 |

### 在 Windows 上开第一局

1. 安装 [Node.js](https://nodejs.org/zh-cn/download)。推荐 Windows x64 配合 Node.js 22.x，版本至少为 22.12。这个组合支持内置的备用公网线路。打开新的 PowerShell，运行 `node -v` 确认版本。
2. 下载 [DUSKRAIN-Setup.zip](https://github.com/ETO-ze/duskrain-releases/releases/download/v1.4.0-perf.8/DUSKRAIN-Setup.zip)，全部解压到独立文件夹，例如 `D:\Dusk`。自动安装预留至少 6 GB。
3. 双击 `Start-Setup.cmd`。首次安装下载约 3.29 GB，逐卷校验装备包并解压主机。已有 7.3 完整装备包时，把 `DUSKRAIN-Equipment.zip` 放在 `setup.mjs` 旁边，验证通过就只需下载约 688 MB 的新版主机。网络中断时在原目录重新运行，保留 `.partial` 文件。
4. 打开 `Game`，先双击 `Start-Local.cmd`，确认[本机大厅](http://127.0.0.1:33470/)能打开。想邀请异地朋友时，关闭该进程，再运行 `Start-Relay.cmd`，从[开房大厅](http://127.0.0.1:33469/)创建房间。
5. 选择地图和模式。想先试联机，可以把人机数量设为「关闭」，再点「创建并进入」。把准备好的公网链接或二维码发给朋友。玩完先关闭分享，再按 `Ctrl+C` 停掉主机。

> [!TIP]
> 下载中心的 **[Windows 安装、断点续传和常见问题](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md)** 里有目录示意、手动分卷、安卓加入方法和校验命令。装备包保持 ZIP 状态，和 `Game` 文件夹并排放置。

在本机大厅里也可以手动开启公网邀请。主线路遇到限流时，支持备用线路的电脑会自动尝试切换。等页面确认连接成功，再分享新的完整链接。详见[房间邀请组件](docs/ROOM-LINKS.md)。

### 想让电脑关机后，朋友也能玩？

[![用自己的域名部署联机大厅](docs/images/server-path.svg)](docs/RAINYUN.md)

**[跟着雨云实机教程开服](docs/RAINYUN.md)**　·　[已有服务器怎么接](docs/SELF-HOST-WEB.md)　·　[部署脚本源码](https://github.com/ETO-ze/duskrain-releases/blob/main/web/duskrain.sh)

教程从选机房、系统镜像和公网地址讲起。先用本机健康检查确认九图能够启动，再给子域名添加 A 记录、启用 HTTPS，最后让另一台设备进房。雨云 CLI 用于查看实例，游戏通过 SSH 部署。有自己的空闲服务器也能跟着做。

临时公网地址和常驻网站都会提供游戏接口、地图及装备下载，可能产生流量费用。普通网页房间会出现在这台主机的「联机大厅」里，其他访客也可能看到昵称并加入。准备公开站点前，请确认资源的使用和分发权限。

## 从沙二出发

九张地图都可以在**高画质**和**低画质**之间切换。下面的头图由游戏引擎以 4K 渲染，点图查看适合网页的高清版本。在大厅点「光影对比」，可以拖动分界线，查看同一机位下墙面、阴影和金属反射的差别。

| [![炙热沙城 II](scripts/maps/mode-previews/de_dust2-2c81faae4358-tile.webp)](scripts/maps/mode-previews/de_dust2-90a414ae13a6-cover.webp)<br>**炙热沙城 II** | [![荒漠迷城](scripts/maps/mode-previews/de_mirage-bbd34b589f04-tile.webp)](scripts/maps/mode-previews/de_mirage-ae30826d9e69-cover.webp)<br>**荒漠迷城** | [![炼狱小镇](scripts/maps/mode-previews/de_inferno-3385a00b9dc9-tile.webp)](scripts/maps/mode-previews/de_inferno-31547094f74a-cover.webp)<br>**炼狱小镇** |
| :---: | :---: | :---: |
| [![核子危机](scripts/maps/mode-previews/de_nuke-134732167352-tile.webp)](scripts/maps/mode-previews/de_nuke-4040b6846741-cover.webp)<br>**核子危机** | [![远古遗迹](scripts/maps/mode-previews/de_ancient-205ffdaf607c-tile.webp)](scripts/maps/mode-previews/de_ancient-9d7b22c0353e-cover.webp)<br>**远古遗迹** | [![阿努比斯](scripts/maps/mode-previews/de_anubis-d5d7c04772bd-tile.webp)](scripts/maps/mode-previews/de_anubis-d466985b2376-cover.webp)<br>**阿努比斯** |
| [![死城之谜](scripts/maps/mode-previews/de_cache-9d4d171ad129-tile.webp)](scripts/maps/mode-previews/de_cache-ec91f8ad71c4-cover.webp)<br>**死城之谜** | [![列车停放站](scripts/maps/mode-previews/de_train-f9c45b9983d8-tile.webp)](scripts/maps/mode-previews/de_train-97e61a4d3def-cover.webp)<br>**列车停放站** | [![殒命大厦](scripts/maps/mode-previews/de_vertigo-444a0c0bfacd-tile.webp)](scripts/maps/mode-previews/de_vertigo-c82af896a691-cover.webp)<br>**殒命大厦** |

### 怎么选画质

<p align="center">
  <a href="docs/screenshots/perf8-train.png"><img src="docs/screenshots/perf8-train.png" alt="列车停放站 · 手机横屏选图" width="49%"></a>
  <a href="docs/screenshots/perf8-settings.png"><img src="docs/screenshots/perf8-settings.png" alt="低画质与分辨率设置" width="49%"></a>
</p>

- **桌面端**可选高画质，保留固定日光、动态人物投影和材质反射。帧率不够时，先降低分辨率，再切低画质。
- **手机和低配置电脑**首次进入优先低画质。保留自动分辨率，或在「设置 → 画面」中选固定分辨率或渲染比例。降低分辨率只影响 3D 场景，按钮和文字保持原尺寸。
- **地图资源**单独选择。炙热沙城 II、荒漠迷城和炼狱小镇另有高清材质包。队友可以使用不同画面设置进入同一个房间。[查看光照与性能说明](docs/SCENE-LIGHTING.md)

| 想玩一场完整比赛 | 只有几分钟 | 想自己练习 |
| :--- | :--- | :--- |
| 竞技爆破先到 13 胜，12 比 12 进入加时 | 团队死斗率先达到 100 次击杀获胜 | 在训练中心查看反应时间和瞄准角度，或在回合复盘里拖动时间轴 |

<details>
<summary><b>查看早期实景和制作过程</b>　·　地图、光照与天空</summary>

![九张地图实景](docs/screenshots/nine-map-paint.webp)

九图还包括核子危机、远古遗迹、阿努比斯、死城之谜、列车停放站和殒命大厦。每局按需加载当前地图。墙板、金属、木材、灰泥和铺地分别调色，天空与静态光照按地图配置。

[材质对照](docs/screenshots/mirage-paint-comparison.webp) · [天空对照](docs/screenshots/map-skies.webp) · [场景标识](docs/screenshots/flat-site-markers.webp) · [早期 Blender 工程](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.6) · [材质流程](docs/FLAT-SURFACES.md) · [建模复核](scripts/maps/ATELIER.md)

</details>

## 选对你的版本

| 入口 | 使用场景 | 获取方式 |
| --- | --- | --- |
| 官网联机 | 常驻大厅，浏览器直接进入 | [cs2.duskrain.cn](https://cs2.duskrain.cn/) |
| 自建主机 `1.4.0-perf.8` | 九图、1,314 款外观、4 副手套、10 位探员、24 个音乐盒 | [开服套件与校验工具](https://github.com/ETO-ze/duskrain-releases) |
| Android | 手机浏览器可直接加入。独立预览版支持输入电脑邀请链接 | [安卓预览版下载](https://github.com/ETO-ze/duskrain-releases/releases/download/v1.4.0-perf.8/DUSKRAIN-Mobile-1.4.0-preview.apk) · [原正式版](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.2.0-cdn.1) |
| 旧版自建主机 `1.4.0-perf.7.1` | 继续使用此前的 TGZ 部署方式 | [原版教程](docs/LOCAL-HOST.md) · [原版附件](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.7.1) |

新版自建主机和官网分别更新。进房前会优先准备房间里用到的装备，浏览器后续优先读取缓存。首次下载、换站点或清理缓存后需要联网。手机可自定义按键布局、灵敏度和帧率上限。轻点眼睛图标就能检视枪械和刀具，开火或换武器会立即结束检视。

[探员仓库实拍](docs/screenshots/web-agent-library.jpg)　·　[手机画面设置](docs/screenshots/perf8-settings.png)　·　[独立离线版](https://github.com/ETO-ze/dust2-web/releases/tag/offline-v0.2.0)　·　[版本记录](CHANGELOG.md)

## 进房前后发生了什么？

- **朋友加入前**，客户端先向房间查询本局的外观清单，优先准备需要的皮肤、手套和探员。首次加载耗时取决于网络和缓存。
- **换设备或换站点时**，浏览器可能重新下载资源。官网、自己电脑的临时链接和常驻服务器分别管理房间。
- **手机操作**，先在设置里调整按键布局、灵敏度和帧率。遇到卡顿时可选「低画质」和 540p，仍然吃力可降至 360p。浏览器内打开链接受限时，把完整地址复制到系统浏览器。
- **房主排查问题**，先确认两边网址使用同一域名，再检查地图和房间号。自建网站还要检查长连接和资源下载。[按症状排查](docs/RAINYUN.md#trouble)

## 在 B 站找我

**你好，我是 [@-DTC_work-](https://space.bilibili.com/647139390)，DUSKRAIN 的作者。**

做这个项目时，我想解决朋友约局时常遇到的一件事。有人在电脑前，有人手边只有手机。我希望房主发一条链接，大家就能进同一张图，站到同一边，或者去对面分个高下。

想先看看手感，可以直接玩我发布的 [《网页版沙二｜DUSKRAIN 九图人机》](https://www.bilibili.com/toy/duskrain/index.html)。想看项目后续，欢迎来[我的 B 站空间](https://space.bilibili.com/647139390)。遇到问题，带上设备型号、浏览器、地图和复现步骤来[提交反馈](https://github.com/ETO-ze/dust2-web/issues)。

---

<details>
<summary><b>服务器托管与推广说明</b></summary>

公开联机服务运行在雨云云服务器（RainYun）上，负责房间、回合和人机运算。[查看九图网关说明](docs/NINE-MAPS-LOBBY.md) · [通过我的邀请链接访问雨云](https://www.rainyun.com/MjU3NjM=_)

雨云链接含邀请码 `MjU3NjM=`。通过链接注册并产生符合条件的消费后，作者可能获得推广奖励。优惠与适用条件以雨云页面为准。

</details>

**开源与鸣谢**　原创代码与文档采用 [MIT 许可证](LICENSE.md)。[商用请联系我](mailto:prdusk.com@gmail.com)，联系自愿，不影响 MIT 授予的权利。地图、音乐、美术与第三方组件保留各自权利，见[第三方声明](THIRD-PARTY-NOTICES.md)和[素材来源](docs/ASSETS.md)。

本项目由 GPT-6 参与开发。触控、离线运行与部分人机设计参考 [dust2-offline](https://github.com/henhaogame/dust2-offline)。这是玩家自制项目，与 Valve 无隶属关系。
