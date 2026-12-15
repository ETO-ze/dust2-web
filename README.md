<h1 align="center">DUSKRAIN · 网页版沙二</h1>

<a href="https://cs2.duskrain.cn/"><img width="100%" src="docs/images/duskrain-cover.jpg" alt="DUSKRAIN 在线版宣传图 · 网页版沙二，手机电脑一起玩"></a>

<p align="center">
  <a href="https://cs2.duskrain.cn/"><img src="docs/images/play.svg" width="24%" alt="官网联机"></a>
  <a href="https://www.bilibili.com/toy/duskrain/index.html"><img src="docs/images/toy.svg" width="24%" alt="B 站九图人机"></a>
  <a href="https://github.com/ETO-ze/duskrain-releases"><img src="docs/images/pack.svg" width="24%" alt="下载开服套件"></a>
  <a href="https://space.bilibili.com/647139390"><img src="docs/images/up.svg" width="24%" alt="B 站作者空间"></a>
</p>

<div align="center">

**电脑开房，手机点开链接就能加入。** 一间房最多 10 人，没到齐的席位可以交给人机。

[进入联机大厅](https://cs2.duskrain.cn/)　·　[去 B 站单人试玩](https://www.bilibili.com/toy/duskrain/index.html)　·　[下载与安装](https://github.com/ETO-ze/duskrain-releases)　·　[反馈问题](https://github.com/ETO-ze/dust2-web/issues)

</div>

## 今晚怎么玩？

| 你想做什么 | 从这里开始 |
| --- | --- |
| 和朋友联机 | 打开[网页版](https://cs2.duskrain.cn/)，选地图开房，把完整邀请链接发给队友。手机和电脑能进同一局。 |
| 一个人练习 | 打开 [Bilibili Toy · 九图人机](https://www.bilibili.com/toy/duskrain/index.html)，在「设置」旁切换全屏，选好难度和人数后开始对战。第一次加载所选地图和装备需要联网。 |
| 用电脑当房主 | 前往[下载中心](https://github.com/ETO-ze/duskrain-releases)，获取 Windows 主机、安卓预览包和对应的装备分卷。只加入朋友的房间无需下载整套素材。 |
| 用自己的域名开服 | 阅读[网站部署指南](docs/SELF-HOST-WEB.md)。网站模式不自动申请临时公网地址。 |

## 从沙二出发

<p align="center">
  <a href="docs/screenshots/nine-map-selector.webp"><img src="docs/screenshots/nine-map-selector.webp" alt="地图选择与画面模式" width="49%"></a>
  <a href="docs/screenshots/nine-map-lobby.webp"><img src="docs/screenshots/nine-map-lobby.webp" alt="公开房间与玩家列表" width="49%"></a>
</p>

**官网提供九张高帧率地图。** 炙热沙城 II、荒漠迷城、炼狱小镇还可切换高画质。相同地图的两种画质可以同房，朋友用手机时可以各自选择合适的画面设置。

| 想玩一场完整比赛 | 只有几分钟 | 想自己练习 |
| :--- | :--- | :--- |
| 竞技爆破先到 13 胜，12 比 12 进入加时 | 团队死斗率先达到 100 次击杀获胜 | 在训练中心查看反应时间和瞄准角度，或在回合复盘里拖动时间轴 |

<details>
<summary><b>看九图实景和制作过程</b>　·　地图、光照与天空</summary>

![九张地图实景](docs/screenshots/nine-map-paint.webp)

九图还包括核子危机、远古遗迹、阿努比斯、死城之谜、列车停放站和殒命大厦。每局按需加载当前地图。墙板、金属、木材、灰泥和铺地分别调色，天空与静态光照按地图配置。

[材质对照](docs/screenshots/mirage-paint-comparison.webp) · [天空对照](docs/screenshots/map-skies.webp) · [场景标识](docs/screenshots/flat-site-markers.webp) · [早期 Blender 工程](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.6) · [材质流程](docs/FLAT-SURFACES.md) · [建模复核](scripts/maps/ATELIER.md)

</details>

## 选对你的版本

| 入口 | 使用场景 | 获取方式 |
| --- | --- | --- |
| 官网联机 | 常驻大厅，浏览器直接进入 | [cs2.duskrain.cn](https://cs2.duskrain.cn/) |
| 自建主机 `1.4.0-perf.7.3` | 九图、1,314 款外观、4 副手套、10 位探员、24 个音乐盒 | [开服套件与校验工具](https://github.com/ETO-ze/duskrain-releases) |
| Android | 手机浏览器可直接加入。独立预览版支持输入电脑邀请链接 | [预览版](https://github.com/ETO-ze/duskrain-releases) · [原正式版](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.2.0-cdn.1) |
| 旧版自建主机 `1.4.0-perf.7.1` | 继续使用此前的 TGZ 部署方式 | [原版教程](docs/LOCAL-HOST.md) · [原版附件](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.7.1) |

新版自建主机和官网分别更新。进房前会优先准备房间里用到的装备，浏览器后续优先读取缓存。首次下载、换站点或清理缓存后需要联网。手机可自定义按键布局、灵敏度和帧率上限。

[探员仓库实拍](docs/screenshots/web-agent-library.jpg)　·　[手机界面](docs/screenshots/nine-map-mobile.webp)　·　[独立离线版](https://github.com/ETO-ze/dust2-web/releases/tag/offline-v0.2.0)　·　[版本记录](CHANGELOG.md)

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
