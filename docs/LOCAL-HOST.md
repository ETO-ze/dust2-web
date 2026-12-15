# 在自己的电脑上运行 Dust2 Web

> 本文对应 1.4.0-perf.7.1 的 TGZ 发行包。新版九图主机、安卓预览和三卷装备请从 [DUSKRAIN 下载中心](https://github.com/ETO-ze/duskrain-releases) 获取。两套安装文件请分目录保留。

一台电脑负责房间、机器人和对战判定，其他玩家用浏览器加入。九图高帧率模式随地图包提供。房主只需准备一次素材，朋友进入对局时才加载所选地图和房间装备。

## 下载三个文件

准备 64 位 Node.js 22.12 或更新版本、npm 和 tar。把下表中的三个压缩包放进同一个空目录。[Node.js 下载](https://nodejs.org/en/download)

| 文件 | 来源 | 用途 |
| --- | --- | --- |
| `game.tgz` 与 `SHA256SUMS-doors.txt` | [一键联机发行版](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.7.1) | 预构建网页、服务端、启动器、配套源码与本地人机模型 |
| `maps-v1-doors.tgz` | [修复互动门的九图地图包](https://github.com/ETO-ze/dust2-web/releases/download/online-v1.4.0-perf.7.1/maps-v1-doors.tgz) | 九图地图池、导航、碰撞及雷达 |
| `media.tgz` | [通用素材发行页](https://github.com/ETO-ze/dust2-web/releases/tag/online-v1.4.0-perf.6) | 探员、装备、声音等共用素材，约 944 MB |

在发行页下载 [校验文件](https://github.com/ETO-ze/dust2-web/releases/download/online-v1.4.0-perf.7.1/SHA256SUMS-doors.txt)，可同时核对三个压缩包。已安装同版的玩家可在关闭本地房间后，将新地图包解压到现有的 `game/maps-v1`。开服包与官网的更新节奏独立。复现本章请使用表中指定的三个附件。

## Windows 开服

在压缩包所在目录打开 PowerShell。先核对文件，以下命令在缺包或校验失败时会报出文件名。

```powershell
Get-Content .\SHA256SUMS-doors.txt | ForEach-Object {
    $expected, $file = $_ -split '\s+', 2
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash -ne $expected) {
        throw "SHA-256 mismatch: $file"
    }
}
```

在新的安装目录解压。程序根目录应能看到 `package.json`、`maps-v1/catalog.json` 和 `public/assets/`。

```powershell
New-Item -ItemType Directory -Force -Path game,game/maps-v1,game/public | Out-Null
tar -xzf game.tgz -C game
tar -xzf maps-v1-doors.tgz -C game/maps-v1
tar -xzf media.tgz -C game/public
cd game
npm.cmd ci --omit=dev
.\Start-Performance.cmd
```

启动器默认打开 [本机地图池](http://127.0.0.1:33440/)。选择地图、模式和人机数量，展开「阵营与开局配置」选择 T 或 CT，再创建房间。本机试玩只需游戏服务。

## 邀请外地朋友

1. 在开服电脑的浏览器进入本机九图大厅。建好房后，打开「房间 / 阵营」，点 **开启公网邀请**。游戏自动使用这个大厅的实际端口。Windows x64 首次使用会准备并校验 Cloudflare 连接器。
2. 看到 **公网邀请已就绪** 后，点 **复制邀请链接**，把完整链接发给朋友。链接包含地图、模式和房间码。朋友用浏览器打开即可加入。也可以在「联机大厅」开启分享并选择「复制大厅链接」，让朋友自行选房。
3. 分享期间保持开服电脑联网、游戏服务运行。点 **关闭分享** 可以收回整个本机大厅的临时公网入口，已连接的异地好友会断开。本地房间继续运行。再次开启后请复制新链接。

公开游戏服可直接使用房间内的「复制邀请链接」。在较早的本地包里，可以双击 `Share-Game.cmd` 分享默认的 33440 端口。自选端口可在游戏目录使用以下命令，将 33440 换成实际端口。

```powershell
node scripts/share-game.mjs start 33440
node scripts/share-game.mjs status 33440
node scripts/share-game.mjs stop 33440
```

临时隧道无需自有域名，公开地址的持有者可以访问这个游戏大厅。房主可用它约朋友试玩。长期运营可以使用固定域名及支持 WebSocket 的反向代理。[Cloudflare 临时隧道说明](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## Linux 或 macOS

先按平台安装 Node.js 和官方 `cloudflared`，保持 `cloudflared --version` 可用即可分享。Linux 使用 `sha256sum -c SHA256SUMS-doors.txt`，macOS 使用 `shasum -a 256 -c SHA256SUMS-doors.txt`。[连接器下载](https://developers.cloudflare.com/tunnel/downloads/)

```sh
mkdir -p game/maps-v1 game/public
tar -xzf game.tgz -C game
tar -xzf maps-v1-doors.tgz -C game/maps-v1
tar -xzf media.tgz -C game/public
cd game
npm ci --omit=dev
PORT=33440 node server/performance-maps.js
```

在第二个终端进入同一个 `game` 目录，然后执行 `node scripts/share-game.mjs start 33440`。停止游戏时在第一个终端按 Ctrl+C。

## 下载、网络和更新

| 看到的现象 | 核对方法 |
| --- | --- |
| 打开本机页面失败 | 访问 [健康检查](http://127.0.0.1:33440/perf/health)，正常响应含 `"ok":true` 与 `"maps":9`。确认打开的是启动器显示的端口。 |
| 人物、声音或地图缺失 | 核对三个文件的哈希和解压层级。地图目录下应直接出现 `catalog.json`、`de_dust2`，素材目录下应直接出现 `assets`。 |
| 可以打开大厅，进房时连接中断 | 确认邀请对应的房间仍在运行，网络及代理支持 HTTPS 与 WSS。临时隧道需要能够连接 Cloudflare 网络。 |
| 朋友看到 `127.0.0.1` 或 `localhost` | 在开服电脑的「房间 / 阵营」点「开启公网邀请」，等就绪后复制邀请。 |
| 高画质选项未开放 | 表中三个包提供完整九图高帧率玩法。原版画质另需与地图签名匹配的原版几何和传输素材，可通过 `PERF_QUALITY_MAP_LIBRARY`、`PERF_QUALITY_TRANSPORT` 指定。 |
| 更换版本 | 在新目录解压并校验，保留旧目录，等房间无人后切换。游戏内设置可在设置页导出和导入。 |

## 本地比赛复盘与人机学习

程序包自带可直接对战的人机策略。可选的录像实验室让开发者检查职业比赛中的移动、视角、射击、脚步和道具事件。原始录像和训练缓存保存在开服者电脑上。使用 Python 3.11 或更高版本，并将本项目九图范围内的比赛 `.dem` 放入游戏目录的 `replays/`。工具优先学习可识别的 Vitality 阵容，也支持其他队伍的对局。[demoparser2](https://github.com/LaihoE/demoparser)

```powershell
py -3 -m pip install demoparser2 pandas polars
.\Start-Bot-Lab.cmd
```

启动窗口可以关闭。打开 [本机复盘台](http://127.0.0.1:33560/)，选择比赛、回合和选手，可在战术俯视和选手第一视角中拖动时间轴。原始比赛每个完整回合自动按 tick 读取。程序检查新文件，对同一内容去重，本机按独立系列赛划分训练和验证。至少准备两个独立系列赛，使用可区分的名称，例如 `vitality-vs-9z-m2-mirage.dem` 和 `vitality-vs-fut-m1-anubis.dem`。相同系列赛的多张地图应使用相同的文件名前缀。后台空闲时仅定期检查文件变化。配置更多录像目录、视觉训练和验证方式见[本地人机实验室](VISION-LAB.md)。

```powershell
py -3 scripts/bots/replay_lab.py --exact replays/vitality-vs-9z-m2-mirage.dem --round 7
.\Start-Bot-Lab.cmd status
.\Start-Bot-Lab.cmd stop
```

普通回放按采样间隔展示轨迹，`--exact` 从原生文件逐 tick 导出指定回合。坐标、视角和事件按录像时间对齐。录像无法直接给出选手意图，听声指标记录的是声响后出现明显转向的时间。验证通过的策略写入 `artifacts/bot-lab/policy.json`，新建的房间会读取它。YOLO 在服务端处理游戏自身渲染的人机视野，投掷前继续用游戏的碰撞和飞行轨迹做验证。

[项目首页](../README.md) · [地图与素材来源](ASSETS.md) · [公开游戏](https://cs2.duskrain.cn/)

![房主开启公网邀请后，房间面板中提供复制邀请链接按钮。](screenshots/selfhost-room-invite.webp)
