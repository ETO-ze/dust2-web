# 九图通行与场景修复

这套改动配合九图高帧率地图包使用。碰撞、导航和渲染分别有自己的版本校验。发布时要一起更新服务端、前端构建和地图目录。单独更新前端不能让旧主机上的空气墙消失。

## 三个可以现场复测的位置

| 地图 | 起点和方向 | 旧地图的问题 | 复测动作 |
| --- | --- | --- | --- |
| 炼狱小镇 | CT 出生点，穿过红色拱廊旁的通道 | 路障和锥桶的碰撞仍然启用 | 面对通道直走到另一端，再退回 |
| 炼狱小镇 | CT 出生点，酒铺招牌下，蓝色地砖入口 | 仅在其他布局下启用的门仍会拦住玩家 | 走进酒铺，沿货架返回 |
| 列车停放站 | A 点，红车和黄车之间 | 在原物理数据中排除玩家的植被仍参与阻挡 | 分别从通道中央、红车旁和靠另一侧穿过轨道并返回 |

测试用的坐标、起跑方向、移动输入与误差上限见 [通行测试](../tests/map-passages.mjs) 和 [真实房间测试](../scripts/maps/qa-passage-room.mjs)。实墙、车厢、门柱和可交互门继续参与碰撞。通道修复没有在这些坐标写入穿墙区域。

## 沙二的画面复测

这一轮沙二只更新显示层。四组双开门的碰撞、通行宽度和导航数据沿用原包。

| 机位 | 观察方法 | 预期画面 |
| --- | --- | --- |
| 中门正面 | 从远端开镜左右移动，沿门环看向两侧门轴 | 木纹和铁箍连续，铰链旁没有斜着露出的第二层深色门板 |
| 中门反面 | 从 CT 方向观察门楣，稍抬视角横移 | 压顶石与砖墙相接，墙顶没有跳动的黑白碎斑 |
| A 大门和 B 门 | 从通道两头分别观察各组门的正反面 | 木板保持各自的朝向和边缘，门缝里的远景自然变化 |
| A 大门石拱 | 从街边仰看拱圈，再向左右靠近柱头，进入通道看另一侧 | 拱脚没有黑三角，石料转角和花砖带连续，门柱没有成片的三角形亮斑 |
| B 点油桶 | 沿矮墙移动，分别看木板、支架、货堆和托盘 | 纹理沿木板排列，绿布覆盖货堆，没有旧箱面穿出来 |
| B 点后墙 | 对准标牌左侧，再转向绿色篷布上方 | 左侧砖墙完整，右侧没有重复标识的碎片 |
| 卷帘门上方 | 在遮阳棚下贴近店面，仰视棚布后沿并横移 | 卷帘门与棚布之间的墙面连续，没有随视角闪出的亮缝 |

[门板和墙面检查](../scripts/maps/repair/check_sandstone.py) 从两个方向逐扇检查门板，同时比较源模型、重新铺贴的表面和最终场景。每扇检查 5,904 个位置。先从门板中心平面两侧 35 厘米处测量，第一处命中应当是石门框或门板。再从两侧 25 厘米处测量，逐点排查旧门板和斜向重叠面。如果源模型和成品的深度差超过 3 毫米，检查双方能否在 0.5 毫米半径内找到对方的表面，避免把铁件边缘的量化差异误判为破口。完整场景和新门板之间的深度误差上限为 0.2 毫米。另有 608 个位置用来确认标牌旁的前墙没有露出后墙。卷帘门上方按 201 × 45 的网格检查 9,045 个位置，射线应在预定墙面深度的 3 毫米误差范围内命中墙面，或先命中更近的支架。命令见下方重建流程。

A 大门两道拱门共替换了 606 个简化三角面。对照源数据，在打包的 1 毫米精度下逐面核对 24,946 个三角面的顶点、绕序和材质，再逐顶点检查法线方向偏差是否在 1° 以内。石材的轮廓边缘可能因坐标量化出现单像素差异，应结合邻近视点和不同分辨率判断。

石拱保留现有的砂岩和花砖着色。原模型的材质编号 40、41 继续按原方式读取，重新打包的拱圈使用 140、141。它们把世界空间法线乘以环境遮蔽系数，映射到已有顶点颜色的 RGB 三个字节。着色时从向量长度还原亮度，方向用于圆角光照。这样可以保留硬边两侧不同的法线，也无需为整张图增加顶点属性或法线贴图。相关实现见[打包](../scripts/maps/repair/sandstone.py)、[砂岩材质](../client/sandstone-study.js)和[场景光照](../client/atelier-materials.js)。

标识要连同对局内的标记一起检查。已保留原生字样的墙面跳过重复喷印，其他位置按相应批次的实际表面绘制。切换楼层或转过墙角时，注意检查标牌是否被截断。旧包继续按旧墙面的坐标绘制。

## 构建一个独立地图目录

下面的 PowerShell 示例在仓库根目录运行。使用项目锁文件安装依赖。测试环境为 Node.js 22.15。将前两行替换为本机原包路径和一个未使用的输出路径，输出目录的父目录应已存在。

```powershell
$source = 'D:\Game\maps-v1'
$pool = 'D:\Game\maps-v1-review'
npm.cmd ci
npm.cmd run maps:passages -- "$source" "$pool"
if ($LASTEXITCODE -ne 0) { throw '地图包校验失败' }
```

- [安装脚本](../scripts/maps/repair/install-passages.mjs) 先校验原包的物理文件、掩码、分组、导航报告和旧策略。它拒绝覆盖目录，也拒绝在原包内构建。找不到对应版本时应从同批源文件重建，不能只改哈希值。
- 完整复制九图后，脚本替换 Train、Inferno、Mirage、Anubis、Vertigo 的策略，更新已有压缩副本和 READY 清单，按当前移动逻辑重新验证九图全部导航边及出生点到包点的路径。最后才写入新目录的 catalog.json。原包保留。
- 原始物理网格不变。策略依据原实体状态、非实体模型和物理通道标记筛选碰撞。Train、Vertigo 的原生排除记录只用于身份字段全部匹配的导出。共享移动逻辑还处理了近水平面接边的极小侧向接触，避免向前行走时偏转。相邻的台阶、垂直墙和顶棚有独立回归测试。
- 修改后的地图策略和导航签名由客户端和房间共同核对。不要在使用中的房间内直接替换部分文件。回滚时让新房间使用上一版的整套目录和对应程序。

## 本机预览

本机检查可以让网关直接读取仓库的 public 资源。下面的命令将测试构建写到新的目录。预览只监听本机，示例端口为 33681。

```powershell
$dist = 'D:\Game\review-client'
if (Test-Path -LiteralPath $dist) { throw '请另选空闲构建路径' }
$env:DUSTII_REVIEW_BUILD = '1'
node.exe node_modules/vite/bin/vite.js build --outDir "$dist"
if ($LASTEXITCODE -ne 0) { throw '客户端构建失败' }
$env:PERF_MAP_ROOT = $pool
$env:PERF_PUBLIC_DIR = (Resolve-Path -LiteralPath 'public').Path
$env:PERF_GAME_DIST = $dist
$env:HOST = '127.0.0.1'
$env:PORT = '33681'
npm.cmd run start:perf
```

打开 [沙二](http://127.0.0.1:33681/?mode=performance&map=de_dust2)、[炼狱小镇](http://127.0.0.1:33681/?mode=performance&map=de_inferno) 或 [列车停放站](http://127.0.0.1:33681/?mode=performance&map=de_train)，选择「创建并进入」。前端素材保留在仓库内，预览目录本身不能直接当作独立发行包。

## 通行测试

另开一个 PowerShell 窗口，在仓库根目录设置好同一个 `$pool`。以下命令不连接公网房间。WebSocket 用例会在本机临时端口建立自己的测试服务器，测试结束后关闭。

```powershell
$qa = 'D:\Game\review-results'
New-Item -ItemType Directory -Path $qa -ErrorAction Stop
$env:PERF_MAP_ROOT = $pool
$env:DUSTII_PASSAGE_MAPS = $pool
node.exe --test tests/map-passages.mjs tests/movement-floor-edges.mjs tests/map-repairs.mjs
node.exe scripts/maps/qa-passage-room.mjs "$pool" de_inferno "$qa\inferno.json"
node.exe scripts/maps/qa-passage-room.mjs "$pool" de_train "$qa\train.json"
node.exe scripts/maps/repair/stances.mjs "$pool" "$qa\stances.json"
node.exe scripts/maps/repair/traverse.mjs "$pool" "$qa\tracks"
```

- 通道回归覆盖 18 条横向取样线，正反两个方向，跑、走、蹲三种姿态和 30、60、128 Hz，共 324 次。另有 6 个相邻实物阻挡断言。
- 房间回归从真实出生点出发，使用移动命令，不改玩家坐标。它比较预测和房间确认的状态，要求最终全部确认、没有位置纠正、最大误差小于 2 毫米。可省略最后的轨迹文件参数。指定文件时只创建新文件。
- 逐图检查可站点、需要蹲伏的点和四条完整路径。检查输出中的 blocked、failed 和退出码。导航报告中单独被拒的边要结合高差、梯子和破坏物状态判断。它们不一定是空气墙。

## 重建模型补丁

日常运行只需仓库中的九个 `client/map-repairs/*.bin`、反射贴图和匹配的主机包。下面是维护者从源数据重建这些文件的流程。

1. 提供与本地渲染包同批导出的地图库及中间文件。七图从地图库按源哈希定位，Train 和 Vertigo 的补充源可以用 `--extra` 指定。需要 glTF、对应二进制、原贴图和材质来源记录。已打包地图不足以逆推这些数据。
2. 记录根目录按 `eight-finishes/traces/de_<map>` 布局摆放，沙二使用同级项目下的 `dust-pass/trace`。每个目录包含 `map.gltf`、`map.bin`、`source-pigments.json` 和该批次导出的材质清单。用 [原始材质记录工具](../scripts/maps/reviewed-surfaces.mjs) 追溯导出。不要把其他批次的同名文件混用。
3. 使用带 NumPy、SciPy、Pillow、Shapely、OpenCV 和 embreex 的 Python 环境。几何测试与实际构建使用相同依赖。此批次验证的是 Python 3.14、NumPy 2.4.0、SciPy 1.17.1、Pillow 12.0.0、Shapely 2.1.2、opencv-python 4.13.0.92 和 embreex 4.4.0.post1。Node 脚本需要能解析项目依赖，GPU 检查使用 Playwright、Chrome 和 WebGL 2。若 Playwright 在项目之外安装，将环境变量 `PLAYWRIGHT_MODULE` 指向它的入口文件。
4. 下面的脚本默认处理全部地图。临时只检查一图时，可以给 Python 命令追加 `--maps de_inferno`，对应的 Node 命令将 `all` 改为 `de_inferno`。不要使用 Python 的 `-O` 跳过校验。

```powershell
$lib = 'D:\Source\map-library'
$traces = 'D:\Source\eight-finishes\traces'
$extra = 'D:\Source\source-extra'
$repair = (Resolve-Path 'scripts/maps/repair').Path
$build = Join-Path $qa 'patched'
$env:OPENBLAS_NUM_THREADS = '1'
py.exe -3.14 "$repair\test_geometry.py"
py.exe -3.14 "$repair\survey.py" "$pool" "$lib" "$traces" "$qa\baseline" --extra "$extra" --width 80
py.exe -3.14 "$repair\build.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --seams "$repair\observations" --visibility --dest "$build"
py.exe -3.14 "$repair\survey.py" "$pool" "$lib" "$traces" "$qa\holdout" --extra "$extra" --patch "$build" --report-only --width 128
py.exe -3.14 "$repair\check_visibility.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --pack "$build" --width 124
py.exe -3.14 "$repair\check_sandstone.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --pack "$build"
py.exe -3.14 "$repair\check_passages.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --pack "$build" --dest suspects
node.exe "$repair\confirm-passages.mjs" "$pool" "$qa\suspects" "$qa\confirmed" all
```

`observations` 存的是本批源文件的面编号和材料归属，不含截图。构建会逐图核对源版本、渲染哈希和几何分段。不同源版本要重新采集，不能套用旧编号。静态搜索只能发现疑点，不能直接以搜索结果删掉碰撞。检查相邻导航点、前后通行、实体标记和游戏模式后再决定。

新文件在 `$build` 产出。先核对每图日志和尺寸，再将选定的同名文件同步到 `client/map-repairs`。下列浏览器检查及反射烘焙读取仓库客户端目录。保留被替换版本，以便复测或回滚。烘焙结果经确认后同步到 `client/map-reflections`，再构建客户端。

```powershell
node.exe scripts/maps/bake-reflections.mjs "$pool" "$qa\reflections" all
node.exe "$repair\walk.mjs" "$pool" "$qa\360" all before 192
node.exe "$repair\walk.mjs" "$pool" "$qa\360" all after 192
node.exe "$repair\walk.mjs" "$pool" "$qa\360" all control 192
node.exe "$repair\check-render-deltas.mjs" "$pool" "$qa\360" all
py.exe -3.14 "$repair\check_panorama.py" "$qa\360\after" "$qa\rank"
```

每点采集六个 90° 视面，采用检查过的站姿或蹲姿，载入对局使用的墙面标识和地面标记。control 关闭补丁的可见性筛选，和 after 进行对照。JPEG 编码可能放大暗部的数值差异，`check-render-deltas.mjs` 对有差异的点位重新读取未压缩像素。按图检查 `control/de_*/pixels.json`，关注连成块的差异。无 JPEG 差异的图不生成该文件。这些测试不覆盖每个连续坐标、所有跳跃中的瞬间和动态物体的每一种状态。

### 验证真实渲染中的接缝

下列检查从 GPU 输出记录背景像素，再按原始相机射线比对不透明表面。天空、树叶、线缆、可破坏物和真实开口需要分别判断。单像素误差不能直接等同于玩家能看见的洞。

```powershell
node.exe "$repair\open-sky.mjs" "$pool" "$qa\raw-floor" all after 192 --playable --single-sample
node.exe "$repair\open-sky.mjs" "$pool" "$qa\raw-ceiling" all after 144 --playable --single-sample --upper
node.exe "$repair\open-sky.mjs" "$pool" "$qa\raw-motion" all after 212 --single-sample "--tracks=$qa\tracks"
foreach ($pass in 'floor','ceiling','motion') {
  py.exe -3.14 "$repair\sky_check.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --from-sky "raw-$pass" --dest "$pass"
  if ($LASTEXITCODE -ne 0) { throw "核对失败 $pass" }
}
py.exe -3.14 "$repair\check_gaps.py" "$pool" "$lib" "$traces" "$qa" --extra "$extra" --pack "$build" --evidence floor --evidence ceiling --evidence motion --dest gaps --reject-blocks
```

如果复查发现原始实体表面遗漏，可用 `freeze.py` 在新目录合并经过确认的 `--sky-evidence`、`--track-evidence` 和 `--extra-survey`，再重建受影响的图。每次更改都应重做相同机位和另一组独立样本的复测。不要用一整片封底平面填补空隙。
