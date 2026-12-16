# 给网页版沙二搭一台自己的联机服务器

**在雨云购买一台新机器，用腾讯云 DNSPod 绑定子域名。** 完成后，电脑建好房间，把完整链接发到手机。即使手机用移动网络，也能从同一站点加入。房主的电脑关机后，大厅仍由服务器提供。

[项目首页](../README.md)　·　[Windows 临时开房](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md)　·　[已有网站的接入方式](SELF-HOST-WEB.md)　·　[作者 B 站空间](https://space.bilibili.com/647139390)

![手机和电脑通过 HTTPS 接入同一台九图服务器](images/server-path.svg)

| 从哪一步接着做 | 做完能看到什么 |
| --- | --- |
| [一、选服务器](#buy) | 一台运行中的新机，有独立公网 IPv4 |
| [二、连接服务器](#ssh) · [可选的雨云 CLI](#cli) | 终端显示 Ubuntu 24.04 和 `x86_64` |
| [三、安装九图和装备](#install) | 本机健康检查显示九张地图 |
| [四、绑定子域名](#dns) | 电脑查询到新机公网 IPv4 |
| [五、启用 HTTPS](#https) | 外网能打开大厅，证书有效 |
| [六、两台设备同房](#join) | 双方能看到对方，地图和房间号一致 |
| [排查问题](#trouble) · [维护、停服和费用](#ops) | 能定位问题，能退回仅本机访问 |

> [!IMPORTANT]
> 这套脚本面向**全新、专用的 Ubuntu Server 24.04 x86_64**，安装版本为 `1.4.0-perf.7.3`。它会创建两个无登录权限的系统用户，写入专用目录和两个 systemd 服务。脚本不会改 DNS、SSH、云防火墙或已有站点。已有 Nginx、宝塔、Caddy 或其他业务时，请走[手动接入](SELF-HOST-WEB.md#existing)，不要为了空出端口停掉原站。
>
> 偶尔和朋友玩一晚，可以用[电脑临时开房](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md)。只想单人练习也可以直接打开 [B 站 Toy](https://www.bilibili.com/toy/duskrain/index.html)。

<a id="buy"></a>
## 一、在雨云选一台新机

**推广说明**　[雨云邀请入口](https://www.rainyun.com/MjU3NjM=_)带有作者的邀请码 `MjU3NjM=`。通过邀请注册并产生符合条件的消费，作者可能获得推广奖励。也可以从[雨云控制台的云服务器选购页](https://app.rainyun.com/apps/rcs/buy)直接进入。价格、线路、库存和优惠以自己的结算页面为准。

在「云产品」中找到云服务器 RCS。机房尽量按玩家到各节点的实际延迟来选。本次用下面这套配置演示，方便从一间小房开始测试。

| 选购项 | 这次怎么选 | 你要确认的事 |
| --- | --- | --- |
| 区域 | 中国香港 → 优化三网 → 二区 | 不同地区的机房、域名接入要求可能不同。若选中国大陆节点，先查看[雨云网站接入常见问题](https://www.rainyun.com/docs/products/rcs/faq) |
| 机型 | AMD EPYC，流量不限型，KVM 中配版，2 核 4 GB | 作为一间房的试用起点。不同地图、人机数量和同时在线房间数都会影响负载 |
| 带宽 | 上下行各 12 Mbps | 12 Mbps 理论约 1.5 MB/s，多人首次进房会共享出口。仅下载 3.18 GB 就约需 35 分钟，实际还会更久 |
| 系统盘 | 40 GB SSD 云盘 | `/srv` 至少留出 5 GiB，另给系统、日志、缓存和将来的更新留余量 |
| IP 配置 | 1 个独立普通公网 IPv4 | 这种部署需要直接接入 TCP 80 和 443。[共享 NAT 的端口限制](https://www.rainyun.com/docs/products/rcs/manual/ip)不适用本教程 |
| 操作系统 | Ubuntu → 系统版本 → **Ubuntu Server 24.04 LTS** | 展开列表确认镜像名称。带「宝塔」「LNMP」的同版本镜像会预装其他服务 |
| 时长和数量 | 演示用 1 台、1 个月 | 检查公网 IP、快照、续费、计费周期和最终金额，再决定是否下单 |

实例变为「运行中」后，打开详情页。记下公网 IPv4、SSH 登录用户、SSH 端口。想用命令行查询时再记下实例 ID。[官方选购步骤](https://www.rainyun.com/docs/products/rcs/buy/start)

下面用 `203.0.113.10` 和 `play.example.com` 做示例。它们只用于说明，请替换为自己的真实信息。教程里的 **电脑** 指你手边的设备，**服务器** 指远程 Ubuntu 主机。

<a id="ssh"></a>
## 二、从电脑登录服务器

### 在 Windows PowerShell 中生成密钥

以下命令为游戏主机使用独立的密钥文件。如果提示已有同名文件，先取消，换一个新文件名。按提示给私钥设置口令。

```powershell
$Key = "$HOME\.ssh\duskrain_site"
New-Item -ItemType Directory -Force "$HOME\.ssh" | Out-Null
ssh-keygen.exe -t ed25519 -f $Key -C "duskrain-site"
Get-Content "$Key.pub"
```

只复制以 `ssh-ed25519` 开头的那一整行公钥。到[雨云 SSH 密钥管理](https://app.rainyun.com/apps/rcs/key-pairs)导入公钥，通过「管理绑定」只勾选本次新机并保存。也可以在创建机器时直接选已导入的公钥。[官方密钥说明](https://www.rainyun.com/docs/products/rcs/manual/key-pair)

**没有 `.pub` 后缀的文件是私钥**，留在本机。密码、私钥、API 密钥和控制台验证码都不要贴进聊天、录屏或提到 Issue 里。

### 在同一个 PowerShell 窗口连接

```powershell
$ServerIP = Read-Host "新机的公网 IPv4"
$ServerUser = Read-Host "控制台显示的登录用户名"
$ServerPort = Read-Host "控制台显示的 SSH 端口"
ssh.exe -i $Key -o IdentitiesOnly=yes -p $ServerPort "$ServerUser@$ServerIP"
```

第一次连接，先通过云厂商的可信控制台核对主机指纹。比如 SSH 提示 ED25519 时，可以在该实例的网页控制台终端执行 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`。核对一致再继续。登录失败先检查选中的主机、公钥绑定和端口。

进入远程终端后执行以下命令。后续 Linux 命令都在这里执行，除非另有标注。若当前是 `root` 且系统没有 `sudo`，去掉命令开头的 `sudo` 即可。

```bash
. /etc/os-release
printf '%s\n' "$PRETTY_NAME"
uname -m
df -h /srv
ss -ltn 'sport = :80 or sport = :443 or sport = :33471'
```

核对输出含 Ubuntu 24.04 和 `x86_64`，上述三个端口还没有监听进程。只看到表头属于正常现象。

<a id="cli"></a>
### 可选，在自己电脑上使用雨云 CLI

雨云 CLI 用来查实例信息。安装游戏仍通过 SSH 进行。已有控制台信息可以直接去[第三步](#install)。

另开一个 PowerShell 窗口。先安装 [Node.js](https://nodejs.org/zh-cn/download) 22.15 或以上版本。这里固定为演示用的 CLI 版本。先用演示编号预演，`--dry-run` 不会向服务器发起实际查询。

```powershell
node.exe -v
npm.cmd install -g @rainyun/cli@1.0.6
rainyun-cli.cmd --version
rainyun-cli.cmd rcs instance get --id 123 --dry-run
```

看到 `dry_run: true`、`method: GET` 和 `is_write: false`，就知道这是查看详情的请求。**123 是示例实例编号**，与 IP、SSH 端口无关。

想查自己的实例时，打开[雨云新版 API 密钥页](https://app.rainyun.com/account/settings/api-key)。只给需要的云服务器列表和详情读取权限（`rcs:read`）。如果需要 `auth status`，再添加 `user:read:self`。建议使用短有效期。暂停录屏后，在交互提示里登录。

```powershell
rainyun-cli.cmd auth login
rainyun-cli.cmd rcs list --page 1 --per-page 20
$Instance = Read-Host "本次新机的实例 ID"
rainyun-cli.cmd rcs instance get --id $Instance
```

CLI 会把密钥以明文保存到当前用户配置目录。详情输出也可能含有敏感信息，别公开原始输出。临时使用结束后运行 `rainyun-cli.cmd auth logout`，并在控制台撤销临时密钥。[雨云 CLI 官方指南](https://www.rainyun.com/docs/cli/)

<a id="install"></a>
## 三、在服务器上安装主机和装备

### 先准备依赖，下载固定版本的脚本

回到 SSH 窗口，依次执行。依赖安装仅适用于上面的 Ubuntu 环境。

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends ca-certificates curl unzip xz-utils
mkdir -p "$HOME/duskrain-deploy"
cd "$HOME/duskrain-deploy"
curl -fL --retry 3 -o duskrain.sh \
  https://raw.githubusercontent.com/ETO-ze/duskrain-releases/6542f85ab117ba0c0d5c18b7a55750313b77f705/web/duskrain.sh
echo '065344db772e541077b304348a0d473305e945194cea5bdec6cdb16e3b1f0a16  duskrain.sh' | sha256sum -c -
```

应显示 `duskrain.sh: OK` 或对应语言的成功提示。若失败，请停止执行，核对网络、文件和版本。可以先读[这一版脚本](https://github.com/ETO-ze/duskrain-releases/blob/6542f85ab117ba0c0d5c18b7a55750313b77f705/web/duskrain.sh)再执行。如果服务器无法访问 raw 站点，可在电脑上下载同一份脚本，用 SFTP 传到上述目录，再在服务器重新校验。

### 启动本机服务

```bash
sudo bash duskrain.sh install
```

脚本固定下载 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/)、[Caddy 2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9) 和 [7.3 安装包](https://github.com/ETO-ze/duskrain-releases/releases/tag/v1.4.0-perf.7.3)，校验 SHA-256 后放在专用目录。它不会替换系统的 Node.js。安装工具继续下载 1 个主机包和 3 个装备分卷，校验、合并并仅解压主机。

下载时保持终端打开。断线重连后先执行 `cd "$HOME/duskrain-deploy"`，从相同目录重跑安装命令，保留 `.partial` 文件。若提示已有安装正在运行，先等上一进程完成。安装包末尾的 Windows 启动提示在 Linux 上可以跳过，脚本会继续配置服务。

| 服务器路径 | 用途 |
| --- | --- |
| `/srv/duskrain/Game/` | 游戏、地图、网页和依赖 |
| `/srv/duskrain/DUSKRAIN-Equipment.zip` | 完整装备包，保持 ZIP 状态 |
| `/srv/duskrain/web/site.mjs` | 本机网站入口，自动穿透关闭 |
| `/opt/duskrain-7.3/` | 独立的 Node、Caddy、配置和安装缓存 |
| `/var/lib/duskrain-https/` | HTTPS 服务自己的证书和状态数据，禁止对外分享 |

### 看到九张地图再继续

```bash
sudo bash duskrain.sh status
curl -fsS http://127.0.0.1:33471/perf/health
```

应看到 `active`、`OK: 9 maps`，接口里有 `"ok":true` 和 `"maps":9`。初次启动及后续重新启动时会核验 2,967 个装备文件，可能需要一点时间。此时使用内网回环地址，只有服务器自己能访问。服务由 systemd 托管，完成后断开 SSH 不会关闭大厅。

<a id="dns"></a>
## 四、把已有域名接到新机器

### 在域名的权威 DNS 服务商添加一条 A 记录

买域名和管理解析可以在不同的平台。先在电脑的 PowerShell 里查一下域名现在使用的 NS，下面这条命令会提示你输入自己的主域名，例如 `example.com`。

```powershell
$Zone = Read-Host "主域名，不带 https 和路径"
Resolve-DnsName -Type NS $Zone
```

本次演示使用[腾讯云 DNSPod 控制台](https://console.cloud.tencent.com/cns)。进入「权威解析」，点自己的主域名，打开「记录管理」。先搜索 `play`，确认它空闲。已被使用时换一个新名字，保留原站的解析。

点「添加记录」，按下面的示例填写。[腾讯云子域名规则](https://cloud.tencent.com/document/product/302/46277) · [A 记录参数说明](https://cloud.tencent.com/document/product/1427/56180)

| 表单字段 | 示例值 | 填写方法 |
| --- | --- | --- |
| 主机记录 | `play` | 只填子域名前缀，预览中应出现 `play.example.com` |
| 记录类型 | `A` | 指向公网 IPv4 |
| 线路类型 | 默认 | 通常只需要一条默认线路 |
| 记录值 | `203.0.113.10` | 换成新机公网 IPv4，纯数字和点，不带协议、端口或路径 |
| TTL | `600` 秒 | 可保留平台给出的默认值 |

保存后，从自己电脑检查。这个窗口会保存 `$Site` 变量，后面的公网检查也会用到。

```powershell
$Site = Read-Host "完整域名，例如 play.example.com"
Resolve-DnsName -Type A $Site -DnsOnly
Resolve-DnsName -Type AAAA $Site -DnsOnly
```

A 记录应返回本次新机的公网 IPv4。只提供 IPv4 时，查不到 AAAA 是预期结果。若有 AAAA，请确认它也能到达这个网站。缓存尚未刷新时，稍后再查，不要反复添加同名记录。

### 核对防火墙和安全组

按[雨云云防火墙说明](https://www.rainyun.com/docs/products/rcs/manual/security-groups)检查当前规则。如果云内还有防火墙，也需要检查。使用白名单前先保留自己的管理连接，避免被锁在门外。

| 端口 | 访问范围 | 用处 |
| --- | --- | --- |
| TCP 80、443 | 访问网站的玩家及证书验证服务 | HTTP 跳转、HTTPS、WebSocket |
| 实际 SSH 端口 | 自己的管理网络 | 登录维护。SSH 端口以控制台为准 |
| TCP 33471 | 仅服务器回环地址 | 网页和游戏服务。不在公网安全组里开放 |

<a id="https"></a>
## 五、启用 HTTPS，先从站外验证

**以下操作会将游戏大厅、接口、地图和按需装备下载开放到公网。** 确认具有相应素材的使用和分发权限，并考虑下载流量。域名会出现在公开证书记录中。想只让熟人访问，需要另外设置站点访问权限。

在 Ubuntu 的 SSH 窗口里运行。提示时输入实际域名，只写主机名，格式参考 `play.example.com`。脚本会拒绝示例保留域名。

```bash
cd "$HOME/duskrain-deploy"
read -r -p "输入已解析到本机的完整域名: " SITE
sudo bash duskrain.sh publish "$SITE"
sudo bash duskrain.sh status
```

[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)负责证书申请、续期和 HTTP 跳转。[反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)把根路径及 WebSocket 连接传给 `127.0.0.1:33471`。配置保留对临时分享管理路径的限制。脚本只给这台专用服务器配置一个域名，不会自动替换成其他域名。

等到两个服务都显示 `active`，在自己电脑的浏览器里打开完整 HTTPS 网址，再用 **PowerShell** 检查接口。若另开了新窗口，先重新设置 `$Site`。

```powershell
$Site = Read-Host "输入你绑定的完整域名"
$Base = "https://$Site"
Invoke-RestMethod "$Base/perf/health" | Select-Object ok, maps
$Assets = Invoke-RestMethod "$Base/perf/equipment/catalog.json"
@($Assets.objects.PSObject.Properties).Count
curl.exe -fsS "$Base/perf/share.json"
```

| 测试 | 正常结果 |
| --- | --- |
| 健康状态 | `ok` 是 `True`，`maps` 是 `9` |
| 装备目录 | 7.3 版的对象数为 `2967`，包括不同类型的资源 |
| 临时分享 | `{"origin":null}` |
| 浏览器 | 证书有效，打开自己的九图大厅。地址栏是刚才绑定的域名 |

<a id="join"></a>
## 六、电脑开房，用手机验证公网联机

1. **房主**在自己的 HTTPS 大厅里选择地图和模式。第一次可以选「炙热沙城 II」和「团队死斗」，把「人机数量」设为「关闭」，点击「创建并进入」。

   普通房间会列在同站点的「联机大厅」，其他访客能看到房间号和昵称，有空位时也能加入。测试时用昵称即可。
2. **等「对战房间」面板出现，点右下角的「复制邀请链接」**。如果面板已关闭，在对局菜单里点「房间 / 阵营」重新打开。确认链接包含自己的域名。只发房间码，朋友可能在官网或另一台主机上找不到同一局。
3. **队友**用另一台设备打开。想验证跨网络效果时，手机关闭 Wi-Fi，改用移动网络，在系统浏览器打开完整链接。首次加载地图和装备会使用流量。
4. **等待进房准备**。客户端先向房间查询外观清单，再优先准备这局用到的装备。首次进入时可能需要下载皮肤和手套。换浏览器、清理网站数据或切换域名后，缓存可能需要重新建立。
5. **双向核对**。两台设备房间号一致、地图一致，双方都能看到对方。换一副手套，另一端应能收到变化。只看到相同的游戏首页，还不能证明进了同一局。

想检查网络细节，可以按 F12 打开浏览器开发者工具，在「网络」中选择 WS。入房后，`/perf/play/` 下的连接应保持打开。HTTP/1.1 握手通常返回 `101`。在同一个浏览器重新加入，观察哪些请求命中本地缓存。服务器端的装备清单完整与手机实际命中缓存是两项独立检查。

<a id="trouble"></a>
## 哪一步出问题了？

先按顺序检查。能在服务器里打开大厅，说明可以继续查反代和域名。连本机健康检查都失败时，先查游戏日志。

```bash
cd "$HOME/duskrain-deploy"
sudo bash duskrain.sh status
sudo journalctl -u duskrain -n 60 --no-pager
sudo journalctl -u duskrain-https -n 60 --no-pager
curl -fsS http://127.0.0.1:33471/perf/health
```

| 现象 | 下一步 |
| --- | --- |
| SSH 拒绝登录 | 核对新机 IP、用户名、端口及 SSH 公钥绑定。私钥留在本地。指纹变化时，先在可信控制台确认原因 |
| 安装脚本提示系统或端口不匹配 | 核对 `uname -m`、Ubuntu 版本和 `ss -ltn`。已有服务就走[手动接入](SELF-HOST-WEB.md#existing) |
| 下载停在某个分卷 | 查剩余空间与 GitHub 连接，保留 `.partial`，重跑 `install`。如用手动分卷，参照[离线安装目录和文件名](https://github.com/ETO-ze/duskrain-releases/blob/main/INSTALL.md#offline)，把同版文件放在服务器的 `/srv/duskrain/`，确保服务用户可读 |
| 本机连接被拒绝 | 查看 `journalctl -u duskrain`。若还在 `Equipment verified`，等它到达 `2967/2967`，再测健康接口 |
| 域名仍指向原地址 | 确认在真正的权威服务商修改了空闲子域名。检查拼写、A、AAAA 和 DNS 缓存 |
| HTTPS 证书没有就绪 | 检查 A 与 AAAA、TCP 80 和 443、证书日志及 CAA 限制。修复后等 Caddy 重试。不要跳过浏览器的证书警告 |
| 返回 502 | 检查回环健康接口、游戏服务日志和反代的端口。设备无法从外网直连 33471 属于预期行为 |
| 首页能开，房间进不去 | 用同一条新邀请链接，检查版本和域名。自配代理时检查 WebSocket 升级，避免将游戏接口全部改写为首页 |
| 加载中提示 `Failed to fetch` 或 `ERR_NETWORK_CHANGED` | 等当前网络稳定后点「重试加载」，先保留已缓存的资源。如房主也已掉线，确认房间仍在，必要时重新开房并发新链接 |
| 第一次下载慢 | 区分带宽和延迟。多人同时拉地图会共享出口。先错开首次加载，观察实际流量，再决定是否升级带宽 |

<a id="ops"></a>
## 维护、停服和费用

- **看运行情况**。用 `systemctl status duskrain duskrain-https --no-pager`，用 `journalctl -fu duskrain` 跟踪日志。按 `Ctrl+C` 退出日志查看。
- **只暂停外网入口**。`sudo systemctl disable --now duskrain-https`，已连接的玩家可能断线，本机服务继续运行。恢复用 `sudo systemctl enable --now duskrain-https`。
- **完全停服**。先通知队友并结束对局，再执行 `sudo systemctl disable --now duskrain-https duskrain`。恢复时先执行 `sudo systemctl enable --now duskrain`，确认本机就绪，再启动 HTTPS 服务。
- **升级或迁移**。这份脚本固定发行版本，不会自动升级。保留当前目录和校验信息，在独立环境验收新版本，等旧局结束后再切换。日常也要关注系统、Node.js 和 Caddy 的安全更新。
- **停止计费**。停止服务进程不会自动取消云资源。先备份需要的数据，计划释放主机时撤下对应的子域名记录，确认不再指向将被回收的 IP。到控制台检查主机、公网地址、快照、自动续费和账单。临时 API 密钥用完后撤销。

[返回项目首页](../README.md) · [版本与素材声明](../THIRD-PARTY-NOTICES.md) · [提交问题](https://github.com/ETO-ze/dust2-web/issues) · [B 站 @-DTC_work-](https://space.bilibili.com/647139390)
