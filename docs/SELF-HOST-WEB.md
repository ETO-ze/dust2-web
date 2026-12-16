# 网页版部署 · 1.4.0-perf.7.3

[独立下载中心](https://github.com/ETO-ze/duskrain-releases)　·　[官网联机](https://cs2.duskrain.cn/)　·　[B 站单人试玩](https://www.bilibili.com/toy/duskrain/index.html)

电脑临时开房和长期网站可使用同一个主机包。浏览器、地图、装备和房间服务由同一个 Node.js 网关提供。单独上传 `dist` 目录无法建立对战房间。

## 先选一条适合你的安装路线

| 你现在有的环境 | 怎么部署 |
| --- | --- |
| 新买的云服务器，还没有网站 | 从[雨云、SSH、DNSPod 和 HTTPS 完整教程](RAINYUN.md)开始。附有 Ubuntu 24.04 x86_64 专用脚本及校验值 |
| 已有服务器，正运行其他网站 | 按本文手动启动网站网关，给新子域名单配反向代理，保留现有服务 |
| 想让电脑临时开房 | [Windows 房主教程](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md)，结束后关闭临时分享 |
| 朋友已经发了链接 | 用系统浏览器打开，确认地图和房间号，等待首局资源加载。可以跳过安装 |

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

<a id="existing"></a>
## 已有网站时接入自己的域名

先在服务器上检查 `http://127.0.0.1:33471/perf/health`，应返回 `ok: true` 及 `maps: 9`。首次部署时可改用 `node web/site.mjs --verify-all`，在启动前核对全部装备。

网站工具里有 `web/Caddyfile.example`。替换示例域名，保留网关的回环地址与分享管理路径限制。HTTPS 反向代理需覆盖整个域名根路径，支持 WebSocket 升级和 Range 请求。具体配置见[网站工具和验收清单](https://github.com/ETO-ze/duskrain-releases/blob/main/web/README.md)及 [Caddy 反代说明](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。

### 复用现有 Caddy

在现有配置中**新增一个站点块**。把示例域名换成独立、已解析的子域名。不要修改原站点块。Node 和 Caddy 要能在同一个网络环境中通过 `127.0.0.1` 通信。若使用独立容器，先确认网络和监听方式。

```caddyfile
game.example.com {
    handle /perf/share.json {
        header Content-Type application/json
        header Cache-Control no-store
        respond `{"origin":null}` 200
    }
    handle /perf/share/* {
        respond 404
    }
    handle {
        reverse_proxy 127.0.0.1:33471
    }
}
```

确认服务器外部可达 TCP 80 和 443，保留游戏端口仅回环监听。先用 `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile` 检查完整配置，再按自己原有的服务管理方式平滑加载。若路径不同，请替换为自己的配置文件。

使用其他代理时也要保留相同的分享管理路径限制和 WebSocket 升级，保留 Range 请求，避免把 `/perf/` 全部重写成首页。不要直接把安装目录当作静态站点根目录。

### 上线前验收

1. 用不同网络访问自己的 HTTPS 主页和 `/perf/health`，核对浏览器信任证书，地图数为 9。
2. 请求 `/perf/share.json` 时应只得到 `{"origin":null}`。请求 `/perf/share/test` 应返回 404。
3. 查看 `/perf/equipment/catalog.json` 的 `objects`。7.3 版有 2,967 项。用两台设备测试创建和加入同一间房，确认皮肤、手套与地图能加载，双方能互相看到。
4. 如果只看到大厅、进不去对局，按[故障表](RAINYUN.md#trouble)分别检查服务日志、域名与 WS。

### 更新与回退

新版本可先在独立目录以 `node web/site.mjs --port 33472` 试运行，验证大厅、地图、装备和同房后再切换上游。已有玩家正在对局时，切换服务可能使连接断开。保留旧主机和其配套素材，必要时可将上游切回原端口。

[旧版 7.1 开服教程](LOCAL-HOST.md)　·　[第三方声明](../THIRD-PARTY-NOTICES.md)　·　[项目首页](../README.md)
