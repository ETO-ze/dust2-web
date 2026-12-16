# 网页版部署 · 1.4.0-perf.7.3

[独立下载中心](https://github.com/ETO-ze/duskrain-releases)　·　[官网联机](https://cs2.duskrain.cn/)　·　[B 站单人试玩](https://www.bilibili.com/toy/duskrain/index.html)

电脑临时开房和长期网站可使用同一个主机包。浏览器、地图、装备和房间服务由同一个 Node.js 网关提供。单独上传 `dist` 目录无法建立对战房间。

## 安装一次，选择入口

1. 到[下载中心](https://github.com/ETO-ze/duskrain-releases)获取 `DUSKRAIN-Setup.zip`，解压到空目录。安装 Node.js 22.12 或更新版本。Windows 双击 `Start-Setup.cmd`，其他环境执行 `node setup.mjs`。下载工具会校验主机、合并装备并解压主机，非 Windows 环境需提供 unzip。
2. 目录下应有 `Game/`、`web/` 和 `DUSKRAIN-Equipment.zip`。装备保持 ZIP 形式，不能用旧版 `media.tgz` 替换。九张高帧率地图在主机包里，官网独立维护的高清素材不在此包中。
3. 从该目录运行下方对应命令。每种模式均只需一个主机进程。

| 用途 | 命令 | 默认地址 |
| --- | --- | --- |
| 自己玩 | `node Game/scripts/start-relay.mjs --local` | http://127.0.0.1:33470/ |
| 临时开房 | `node Game/scripts/start-relay.mjs --public-rooms` | http://127.0.0.1:33469/ |
| 长期网站 | `node web/site.mjs` | http://127.0.0.1:33471/ |

临时开房仅在房主建房后申请外网链接。它开放游戏接口和可下载的资源，结束后请关闭分享。长期网站模式禁用自动穿透，不需要临时地址。

## 用自己的域名

先在服务器上检查 `http://127.0.0.1:33471/perf/health`，应返回 `ok: true` 及 `maps: 9`。首次部署时可改用 `node web/site.mjs --verify-all`，在启动前核对全部装备。

网站工具里有 `web/Caddyfile.example`。替换示例域名，保留网关的回环地址与分享管理路径限制。HTTPS 反向代理需覆盖整个域名根路径，支持 WebSocket 升级和 Range 请求。具体配置见[网站工具内的 README](https://github.com/ETO-ze/duskrain-releases/tree/v1.4.0-perf.7.3/web)及 [Caddy 反代说明](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。

新版本可先在独立目录以 `node web/site.mjs --port 33472` 试运行，验证大厅、地图、装备和同房后再切换上游。已有玩家正在对局时，切换服务可能使连接断开。保留旧主机和其配套素材，必要时可将上游切回原端口。

[旧版 7.1 开服教程](LOCAL-HOST.md)　·　[第三方声明](../THIRD-PARTY-NOTICES.md)　·　[项目首页](../README.md)
