# 本地装备库与按需下载

本页对应 2026-12-14 本机构建。公网版本的发布状态单独记录。客户端仅接受内置目录的装备 ID，房间传输当前选择。每个资源以 SHA-256 定位，客户端可按需获取，或从 ZIP 预先保存到当前站点的缓存。

## 可选内容

| 类别 | 可用 | 覆盖与边界 |
| --- | ---: | --- |
| 武器外观 | 1,314 | 34 个常规型号，22 种刀型。1,215 款崭新，43 款采用允许的最低磨损，56 款原厂。另有 80 个编号共用对应项 |
| 手套 | 4 | 树篱迷宫、迈阿密风云、深红和服、陆军少尉长官。两种视角均可见，磨损 0.06 |
| 探员 | 10 | 两边各 1 个默认角色及 4 个可选角色 |
| 音乐盒 | 24 | 22 套含菜单曲。Blitz Kids「有为青年」与 Neck Deep「躺平青年」提供局内事件音乐 |

参考表中仍有 787 条武器外观缺少完整材质或贴图，另有 7 条无对应装备槽位。手套有 56 条缺模型、34 条缺贴图。55 个探员没有完整模型，86 套音乐缺录音。这些只进入缺件清单。部分本地材质为近似烘焙，8 种刀型使用几何估计的遮罩，23 款淬火外观使用蓝色优先投影。参考编号不保证还原原版图案位置或交易市场排名。

## 使用

1. 进入「装备库」。点击阵营图的手套区域可编辑这一侧，或在「手套库」内切换阵营。选中卡片可预览双手。「仅下载」保留当前装扮，确认装备后才会保存新选择。
2. 在房间里使用「对局菜单 → 皮肤库 → 手套」。服务器确认后，本人及同房玩家会看到变更。手动换边或半场交换时按新阵营取值。文件未就绪时保留探员本来的手套和袖口。
3. 在「武器皮肤」内按型号、刀型、名称、磨损或编号检索。只想缓存时勾选「只下载，不装备」。整套方案保存在「我的方案」，旧方案自动使用默认手套。
4. 在「管理文件 → 导入装备 ZIP」直接选包。导入逐项读取并核对目录、文件大小和 SHA-256，跳过当前版本不认识的条目。重新选择同一个包会复用已保存的文件。旧整包可以和新版手套补充包搭配，新整包已经包含手套。
5. 缓存与设置按浏览器和站点地址隔离。更换域名、端口或浏览器需要重新导入。完整包的 2,967 个去重资源共 3,724,543,942 字节，还需要额外缓存空间。地图、基础客户端和对战服务需另行提供。

## 构建、核对与打包

在仓库根目录执行。下例使用 Windows PowerShell，调用已安装的 Node.js。本版本核对环境为 Node.js 22.15.0。准备一个有足够空间的新输出目录。不要在正在提供下载的目录中重烘焙素材。

```powershell
$store = 'E:\Builds\equipment-20261214'
node scripts/fetch-assets.mjs --check
node scripts/character-assets/verify-gloves.mjs
node scripts/build-cosmetic-store.mjs --build $store
node scripts/build-cosmetic-store.mjs --verify $store
node scripts/pack-cosmetic-store.mjs $store "$store.zip"
node scripts/verify-equipment-zip.mjs "$store.zip"
node scripts/pack-gloves.mjs $store "$store-gloves.zip"
```

完整包校验器还可接收第二个参数作为预期的 ZIP SHA-256。手套包是客户端增量包，打包命令会用游戏导入器校验。它只有四个模型和四张预览，请勿用它替换完整下载服务目录。打包器会拒绝覆盖已有文件。此版打包格式是限定的 ZIP32，单条目与归档偏移受 32 位上限约束。

## 主机直接挂载 ZIP

使用[九图联机预览](RELAY-HOST.md)时，将完整 `DUSKRAIN-Equipment.zip` 放到启动文件旁边。主机按索引读取压缩包，浏览器只下载需要的文件。启动器默认先检查版本和索引，再在第一次返回每个文件前核验内容。可在启动前加 `--verify-all` 全量检查。手套补充包仅适合客户端导入。

在源码目录单独启动同源预览时，可将 `$webDist`、`$mapRoot` 设为已构建的网页和九图目录，工作目录中保留完整装备 ZIP。端口 33448 已在使用时请改用另一个空闲端口。

```powershell
$env:DUSK_PREVIEW_REVISION = '22a4cede07f9434094e1f309c559c68ec3f170d1c00034ce5afeab040937ee09'
$env:DUSK_PREVIEW_PORT = '33448'
node scripts/preview-equipment.mjs .\DUSKRAIN-Equipment.zip $webDist $mapRoot --lobby --same-origin --fast-start --open
```

直接运行 `server/performance-maps.js` 时，请配置以下选项。

| 变量 | 含义 |
| --- | --- |
| `DUSK_EQUIPMENT_ARCHIVE` | 完整 ZIP 文件路径。与下一项二选一 |
| `DUSK_EQUIPMENT_DIRECTORY` | 内有 `catalog.json`、`objects/` 的目录 |
| `DUSK_EQUIPMENT_REVISION` | 上方固定的 64 位目录摘要。此处填写目录的 `revision`，整包哈希只用于核对传输 |
| `DUSK_EQUIPMENT_VERIFY` | 默认 `full`，启动前逐项检查。可选 `first-use`，首次请求时校验内容 |

同源入口为 `/perf/equipment/`，只提供清单和清单中登记的文件。请将存储源放在公开静态目录之外，运行期间保持文件只读。更新时先准备新目录或新包，切换目录摘要并重启。目录与源不匹配将被拒绝。使用独立下载服务时关闭挂载，不要同时指定 `DUST2_COSMETIC_BASE_URL`。

## 独立下载服务

将完整包解压到新目录，或使用上一步的独立资源目录。根目录应有 `catalog.json` 与 `objects/`。独立服务脚本只使用 Node.js 内置模块。下例使用本次完整目录摘要，构建新版本时替换成新目录的 `revision`。

```powershell
$revision = '22a4cede07f9434094e1f309c559c68ec3f170d1c00034ce5afeab040937ee09'
node scripts/serve-cosmetic-store.mjs $store 8098 $revision
```

脚本先核对文件再监听本机端口。对外使用时可经自己的 HTTPS 反向代理访问。游戏服务设置 `DUST2_COSMETIC_BASE_URL` 为玩家能访问的资源根地址，保留结尾斜线。设置 `DUST2_DOWNLOAD_FALLBACK=false` 可关掉下载失败后改向游戏服务器的回退。目录只含资源，无需向客户端提供存储凭据。客户端和房间服务需同步更新才能识别新增装备。对外发布前需确认素材使用权限。

本机预览可用以下命令复用同一版本的资源服务。将两个路径替换为现有的网页构建目录和地图目录。省略 `--gloves` 默认打开武器皮肤页。默认端口为 33442 和 8098，也可设置 `DUSK_PREVIEW_PORT` 与 `DUSK_PREVIEW_STORE_PORT`。

```powershell
$env:DUSK_PREVIEW_REVISION = $revision
node scripts/preview-equipment.mjs $store $webDist $mapRoot --gloves --open
```

## 项目文件

- `shared/glove-assets.json` 和 `shared/gloves.js` 定义手套目录、默认款及白名单。生成脚本为 `scripts/character-assets/build-glove-library.py`，只处理项目中已具备完整输入的款式。每个 GLB 含独立的第一人称和第三人称双手网格，共用贴图。客户端按关节名绑定到探员原骨架。
- `scripts/weapon-assets/local_library.py` 从项目输入列出可用材质与缺件，`bake-local-finishes.py` 生成外观与缩略图，`scripts/register-local-finishes.mjs` 更新客户端及服务端共用的目录。新增外观文件位于 `public/assets/weapons/cs2-skins/local/`。本地源资产及烘焙结果独立于 Git 管理。
- `scripts/weapon-assets/pack-local-music.py` 整理本地事件音频。`scripts/weapon-assets/export-skin-library.mjs` 生成游戏内清单。素材有变动时重新生成清单与 `scripts/build-asset-lock.mjs` 的文件锁，再执行校验和发布构建。
- `scripts/inventory-report.mjs` 依次接受本地参考元数据目录、完整资源库、报告输出目录和可选的缺件说明 JSON。说明按模型和涂装编号组合匹配，输出可离线打开的 HTML 以及整表、手套、音乐盒、缺件和淬火 CSV。
- `tests/gloves.mjs` 覆盖方案兼容、换边、缓存去重和双客户端同步。单独运行 `npm run cosmetics:verify-gloves` 会用项目实际 GLB 核对 10 名探员的双视角绑定。
