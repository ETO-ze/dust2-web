# DUSKRAIN · 房间邀请组件

这个包只提供联机邀请代码，供已有的 DUSKRAIN 主机或兼容网关接入。电脑建房后可生成临时 HTTPS 邀请，手机或另一台电脑从链接进入同一间房。网页本身需要能处理邀请里的参数，主机需要提供下方列出的游戏接口。

## 在已有主机上试用

1. 准备 Node.js 22.12 或更新版本，在解压目录执行 `npm ci --ignore-scripts` 和 `npm test`。测试只在本地运行。
2. 打开游戏主机并确认本机可以进入大厅。这里以 33469 为例，使用其他端口时请同步修改命令。
3. 如果主机本身已带「开启公网邀请」按钮，优先直接使用主机自带的界面。接入到独立应用时，先看下方的自动开房流程。

手动验证临时公网连接时，执行以下命令并保留窗口。只在自己有权分享的主机上使用。首次申请可能需要下载连接器。

```sh
node scripts/share-game.mjs start 33469
```

在同一个解压目录另开终端，第一行查看大厅地址，第二行结束分享。

```sh
node scripts/share-game.mjs status 33469
node scripts/share-game.mjs stop 33469
```

## 只在自托管版开房后自动启用

服务端使用独立的只监听回环地址的网关。不要把管理接口挂到公网反向代理。与 CLI 共用同一个工作目录和端口，确保启动和关闭互斥。

```js
import http from 'node:http'
import { localShareRoutes } from './server/local-share.js'

export function attachToGame(handleGame, port = 33469) {
  const control = localShareRoutes(process.cwd(), { autoShare: true })
  const gateway = http.createServer(async (request, response) => {
    try {
      const path = new URL(request.url, 'http://localhost').pathname
      if (await control.handle(request, response, path, port)) return
      await handleGame(request, response)
    } catch {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    }
  })
  gateway.once('close', () => control.shutdown())
  return { gateway, close() { control.shutdown(); gateway.close() } }
}
// 将游戏自身的 WebSocket upgrade 处理器挂到 gateway 后，再监听 127.0.0.1。
```

浏览器端在本机房间页使用构建工具打包以下模块。收到服务端成功建房的确认之后，再调用 `show`。普通加入、刷新和重连都传 `created: false`。部署到自己的公开网站时无需安装管理路由或挂载自动开房组件。

```js
import { mountLocalShare } from './client/local-share-control.js'
import './client/local-share-control.css'

const panel = mountLocalShare(document.querySelector('#room-invite'))
export function onJoined({ room, mode, created }) {
  panel.show({ room, mode, created: created === true })
}
export function onLeft() { panel.hide() }
```

- 房间页路径应为 `/perf/play/de_dust2/` 或对应地图路径。分享按钮会生成房间专用二维码和完整链接。大厅链接不带房间号。
- `hide()` 只收起界面。关闭分享请点「关闭分享」或调用管理路由的关闭操作。
- 网关应提供 `/perf/health`、`/perf/graphics.json`、`/perf/play/de_dust2/ws` 等接口。连接器在公布地址前会检查网关身份、地图目录与 WebSocket 往返。具体契约见 `scripts/share-game.mjs` 和 `scripts/relay-ingress.mjs`。这套组件针对该游戏设计。
- 临时入口仅提供游戏路径，邀请链接持有人可以访问相应游戏资源。不要将私密文件放到游戏静态目录。临时邀请只发给可信朋友，关闭后原地址失效。
- 默认使用 cloudflared。Windows x64 可自动安装经摘要核验的版本。其他系统请先安装官方客户端并加入 PATH。
- Windows x64 配合 Node.js 22 还可运行 `npm run setup:pinggy` 下载并校验备用连接器，主线路无法分配地址时，手动邀请与自动邀请都会尝试已校验的备用线路。设 `DUSK_SHARE_FALLBACK=none` 可禁用备用线路。首次打开临时地址可能显示确认页，核对域名后再访问。普通安装和运行测试都不会安装备用连接器。
- `client/relay-download.js` 可按清单分段获取不可变对象。调用方必须在写入缓存前核对总长度和 SHA-256。使用备用临时域名并已确认访问时，只对当前站点的装备资源传入 `credentials: "same-origin"`。所有外部资源请求保持 `omit`。

## 许可与边界

项目原创代码按 MIT 发布。包内不包含游戏地图、装备模型、人物素材、音频、移动安装包、临时链接、凭据或第三方二进制程序。ws、qrcode-generator、Cloudflare 和 Pinggy 分别受各自许可和服务条款约束。只分享你有权提供的资源。
