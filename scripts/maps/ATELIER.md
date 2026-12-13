# 九图建模、烘焙与验收

本目录记录 2026 年 12 月 13 日高帧率九图的制作流程。只想开房可用[本地开服指南](../../docs/LOCAL-HOST.md)中配套的发行包。网页客户端可独立构建。要重建这一批几何、贴图与光照，需要另行准备对应版本的源数据。

## 构建客户端并运行小型测试

从仓库根目录运行。以下示例使用 PowerShell 7.3 或更新版本、Node.js 22.12 或更新版本、npm 和启用 NumPy 的 Python。用 `python` 调用当前 Python 环境。Windows 可按需换为 `py -3`。

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
npm ci
$env:DUSTII_REVIEW_BUILD = '1'
npm exec -- vite build --outDir artifacts/atelier/client-dist
node --test tests/atelier-materials.mjs tests/dust-surface-pass.mjs
python tests/test_atelier_layers.py
~~~

`DUSTII_REVIEW_BUILD=1` 让 Vite 跳过复制 `public/`。产物包含大厅和游戏入口。实际进房还要提供地图和共用素材。需要包含静态资源的常规构建时，请先按[素材说明](../../docs/ASSETS.md)准备资源，运行 `Remove-Item Env:DUSTII_REVIEW_BUILD -ErrorAction SilentlyContinue`，然后运行 `npm run build`。

## 完整重建的输入

项目的 MIT 许可适用于原创代码。原版地图、模型、贴图、声音和图像等内容继续适用各自的权利声明，详见[第三方说明](../../THIRD-PARTY-NOTICES.md)。请使用自己有权使用的素材。工具不会下载这些输入。仓库不随源码提供本次重建所需的整套中间数据或高精度原始导出。缺少对应数据时，仍可单独构建客户端和运行上面的小型测试。

| 输入 | 目录内容 |
| --- | --- |
| `$base` | 2026 年 12 月 10 日路线复核后的九图基线，根目录有 `catalog.json`，各图含 `compiled/`、`render/`、导航审计和碰撞策略等文件。渲染模型须保留 `extras.reviewedSource`，且尚未写入 `extras.atelier`。 |
| `$lib` | 和基线一致的高精度库。每个地图 ID 下按来源版本分目录，含 `source-manifest.json`、`raw/map.gltf`、`raw/map.bin` 和模型引用的资源。 |
| `$review` | 沙二的 `dust-pass/trace/` 及另外八图的 `eight-finishes/traces/<地图 ID>/`。需保留追踪网格、`source-pigments.json`，以及对应的 `trace-plan.json`、`materials.json` 等取样记录。 |
| `$extra` | 与源版本匹配的补充导出，如 `de_train/key-colors/`、`de_vertigo/key-colors/` 下的 glTF、二进制和关联文件。 |
| `$media` | 进房测试使用的共用资源目录，直接含 `assets/`。可使用已准备好的 `public/`。 |

输入按模型哈希、来源编号和面索引对应。不同版本的地图包即使同名，也不能直接互换。保留基线只读，每次完整烘焙使用新的独立输出目录。

完整流程曾使用 Blender 5.0.1、Python 3.14.2、NumPy 2.4.0、SciPy 1.17.1、Shapely 2.1.2、Pillow 12.0.0 和 Node.js 22.15.0。Python 需启用断言，Pillow 需支持 WebP。Blender 使用自带的 Python 和 NumPy。沙二图集额外使用 `@napi-rs/canvas`。浏览器检查需要 Playwright、已安装的 Chrome 和 WebGL 2。如果 Playwright 安装在其他目录，可将 `PLAYWRIGHT_MODULE` 指向它的入口文件，`PLAYWRIGHT_CHANNEL` 可改为已安装的浏览器通道。

## 重建九图并导出 Blender 工程

在完成上面的 `npm ci` 后，按需安装离线工具的额外依赖。继续使用同一个终端。将示例输入路径替换为自己的目录，或通过相应环境变量指定路径。若 Blender 不在 PATH 中，可令 `BLENDER_BIN` 指向其可执行文件。

~~~powershell
python -m pip install numpy scipy "shapely>=2" pillow
npm install --no-save --package-lock=false @napi-rs/canvas playwright
$base = $env:ATELIER_BASE ?? './inputs/baseline/maps-v1'
$lib = $env:ATELIER_LIBRARY ?? './inputs/map-library'
$review = $env:ATELIER_REVIEW ?? './inputs/review'
$extra = $env:ATELIER_EXTRA ?? './artifacts/performance-maps/source-extra'
$media = $env:PERF_PUBLIC_DIR ?? './public'
$blender = $env:BLENDER_BIN ?? 'blender'
$work = Join-Path (Get-Location) ('artifacts/atelier/run-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$qa = Join-Path $work 'qa'
python scripts/maps/build-atelier.py $base $work --blender $blender --library $lib --review $review --extra $extra
& $blender -b --factory-startup -t 4 --python-exit-code 1 -P scripts/maps/atelier-scenes.py -- $work --proof
~~~

`build-atelier.py` 在 Blender 中按固定顺序重建几何，分别烘焙浮雕和光照，选择材质后打包到 `$work/maps-v1`。最后自动运行 `verify-atelier.mjs`，核对九张地图的渲染文件、Brotli 与 gzip 副本、材质层和 54 个玩法文件，输出 `verification.json`。中间结果分别保存在 `geo/`、`selected/` 和 `light/`。

`relief/Material studies.blend` 保存材质样板。`scenes/de_*.blend` 的前六帧对应六个检查机位。导出时会重新打开工程核对面数、材质分配和贴图，`--proof` 另存每张地图的预览。Blender 预览和游戏着色器的光照有差异。保存工程不会更新游戏包。要让改动进入后续构建，请更新相应脚本或 `atelier_recipes.py` 的配方。

只修改已完成构建的表面选择、光照或封装时，可在同一个 `$work` 上为 `build-atelier.py` 追加 `--resume-geometry --map de_train`，复用已有几何并重烘指定地图。更改几何或贴图配方后请重新全量构建。两种情况都需重新运行场景导出和下方验收。

## 对照静态几何和浏览器画面

~~~powershell
node --expose-gc --max-old-space-size=300 scripts/maps/survey-atelier.mjs $base "$work/maps-v1" "$qa/routes"
foreach ($mode in 'desktop','compact','feedback') {
    node scripts/maps/review-atelier.mjs "$work/maps-v1" $qa $mode
}
~~~

路线检查调用 `validate-navigation.mjs`，逐图验证两队出生点到 A、B 点的四条主路线。只在来源、碰撞、导航、遮罩和碰撞策略哈希一致时复用路线报告。每个站立点取 256 个方向，对比新旧静态三角网格的首次交点。结果不涵盖开门动画、活动角色或带透明通道的孔洞。

浏览器分别在桌面及模拟精简模式检查 54 个固定机位，另查荒漠迷城 5 个室内机位。Blender 的对应检查记录在 `geo/rooms/palace-audit.json`，每个机位覆盖 1280 × 720 个像素中心。

## 验证进房并生成报告

以下测试使用本机回环地址。选择空闲端口，一次运行一组。可用 `ATELIER_PORT` 指定端口。高帧率九图测试无需另配高画质传输包。

~~~powershell
$env:DUSTII_REVIEW_BUILD = '1'
npm exec -- vite build --outDir "$work/client-dist"
$env:PORT = $env:ATELIER_PORT ?? '33465'
$env:PERF_MAP_ROOT = "$work/maps-v1"
$env:PERF_GAME_DIST = "$work/client-dist"
$env:PERF_PUBLIC_DIR = (Resolve-Path -LiteralPath $media).Path
$launch = @{
    FilePath = (Get-Command node).Source
    ArgumentList = 'server/performance-maps.js'
    PassThru = $true
}
if ($IsWindows) { $launch.WindowStyle = 'Hidden' }
$server = Start-Process @launch
try {
    $url = "http://127.0.0.1:$($env:PORT)/perf/catalog.json"
    $catalog = $null
    $until = (Get-Date).AddSeconds(30)
    while (!$server.HasExited -and (Get-Date) -lt $until) {
        try {
            $catalog = Invoke-RestMethod -Uri $url -TimeoutSec 3
            break
        } catch { Start-Sleep -Milliseconds 300 }
    }
    if (!$catalog -or $server.HasExited) { throw '本地试玩服务启动失败，请核对端口和素材目录' }
    $local = Get-Content "$work/maps-v1/catalog.json" -Raw | ConvertFrom-Json
    if (Compare-Object $catalog.maps $local.maps -Property id,renderSha256) {
        throw '服务提供的地图清单与本次构建不同'
    }
    node scripts/maps/play-atelier.mjs $env:PORT $qa
} finally {
    if (!$server.HasExited) { Stop-Process -InputObject $server }
}
python scripts/maps/audit-atelier.py $work $qa $lib "$qa/game-qa-$($env:PORT).json" --extra $extra
foreach ($mode in 'legacy','legacyUser') {
    node scripts/maps/review-atelier.mjs $base $qa $mode
}
node scripts/maps/gallery-atelier.mjs $base $work $qa
~~~

进房测试核对浏览器取得的 glTF 哈希、渲染资源和每房 1 名玩家加 9 名人机的连接状态。帧率仅用于判断画面是否加载完成。汇总检查会将新增的透空射线投向高精度底模，并交叉核验场景、运行时资源、截图和导航结果。

打开 `$qa/review.html` 切换 59 个新旧机位，`$qa/nine.jpg` 为九图总览。请保留相邻的截图和工程目录。验收汇总在 `$work/audit.json`。另请核对 `$qa/routes/route-summary.json` 中未通过的导航连接、缺少站立点的区域和 `$qa/routes/depth-regression.json` 中的静态视线变化。

## 检查本地复盘的贴图

从仓库根目录运行。提供构建目录后，测试会从各图的 glTF 读取外部贴图清单，通过仅监听本机的复盘服务逐个请求，并比较响应与磁盘文件。若没有完整的地图包，可直接运行脚本，仅测试示例文件的读取范围和响应类型。

~~~powershell
$env:DUSTII_REPLAY_TEXTURE_POOL = "$work/maps-v1"
python tests/replay-textures.py
~~~
