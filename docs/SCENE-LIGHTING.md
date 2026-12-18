# 画质、光照与分辨率

在大厅点地图上的「光影对比」，拖动分界线查看同一机位。进入「设置 → 画面」可随时修改画质与分辨率。两项设置都只影响本机渲染，房间、碰撞和人机路线保持一致。

| 画质 | 使用建议 | 标准地图包的效果 |
| --- | --- | --- |
| 高画质 | 优先画面细节 | 固定日光、室内补光、动态人物投影、材质反射与近景环境细节 |
| 低画质 | 手机、集显或帧率不稳定的设备 | 使用原始平光，关闭增强光照、动态人物投影及增强反射 |

首次使用时，手机以及浏览器报告不超过 4 个逻辑核心或 4 GB 内存的设备优先低画质。手动选择会被记住。自动分辨率下，低画质的手机以短边 540 像素为上限，桌面以 720 像素为上限。超宽屏还会按总像素预算降低实际尺寸。选择固定档时，设置页会显示实际渲染尺寸。画面比例、准星灵敏度与触摸区域保持独立。

资源包与画质分开选择。标准地图包使用下方的场景光照数据，高清材质包沿用自身材质。对比图按同一机位生成，网页按显示尺寸加载预览，不必下载完整 4K 原图。

## 画面怎么生成

- 地图建筑用自身携带的日照深度和空间采样数据。人物、可见物件与地表共用太阳方向。第一人称前景使用角色位置附近的日照和室内补光，进出阴影时平滑过渡。
- 近景人物根据头部、躯干、四肢和脚的关节点生成轮廓。第一人称没有可见的全身模型，使用步幅、朝向和蹲姿驱动简化轮廓。阳光投影与脚下接触影分开计算，接收面根据高度和光照抑制跨层投影。姿态和中心没有明显变化时复用上一张贴图。
- 每张地图从自身场景预先采集室外、室内两组立方体贴图。镜头移动时，材质按方向和粗糙度采样。水面叠加两层波纹并用河岸边界校正倒影。倒影能表现静态建筑和天空，不包含实时经过的人物。地图版本或资源不匹配时退回天空补光。
- 墙根接触影、草丛、碎石和落叶来自离线测得的墙地交线。细节分区后只向显卡提交近处的索引，远处渐隐。门、可破坏物、导航和物理数据保持独立。
- 炼狱小镇的庭院、核子危机的卸货区和列车停放站的站台另有小范围修补。树干与花盆、门框与路面、钢板与管线、窗框与柜门均贴合现有场景。修补顶点追加到现有静态块末尾，平光模式只画原来的索引范围。切换时同时还原植物的顶点颜色。
- 合并相同贴图和材质的静态小块，保留每块的纹理坐标和单独的可见性检查。合并仅用于导出器标记的静态叶节点。光照档位切换时无需重新合批。

| 项目 | 桌面 | 触屏精简资源 |
| --- | --- | --- |
| 人物投影图 | 768 × 768 | 384 × 384 |
| 相机附近覆盖宽度 | 24 米 | 18 米 |
| 单面反射贴图 | 128 × 128 | 64 × 64 |
| 近景细节最大距离 | 22 米 | 15 米 |
| 人物投影更新 | 全场近景人物合并为一次绘制，可复用 | 同左 |
| 墙脚与散落物 | 合并为一次绘制 | 同左，降低植被和散落物密度 |

投影缓冲的格式为 RGBA8，无深度、模板和多级纹理。桌面需要 2.25 MiB，精简档需要 0.5625 MiB。每张地图按需加载自己的两份小文件，分别为反射贴图和墙脚采样。已缓存资源由浏览器复用。即使这两份可选文件损坏或者未返回，基础光照和投影仍能工作。

## 地图改版后重新生成资源

在项目根目录使用已配置的地图包、Blender 和 Playwright。地图目录应直接包含 `catalog.json` 和各地图目录。命令中 `$maps` 和 `$out` 分别是源地图目录和独立的检查输出目录。Playwright 默认使用 Chrome，也可以用 `PLAYWRIGHT_MODULE` 指定本机模块路径。

```powershell
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/maps/bake-grounding.py -- "$maps" "$out/map-grounding"
node scripts/maps/bake-reflections.mjs "$maps" "$out/map-reflections" all
```

先核对新地图的 `extras.reviewedSource` 和采样机位。河道水位或房间结构变化时，同步校准 `riverProbes`、室内采样点和灯位。如果改到上面的三处建筑，还要检查 `client/map-trim.js` 现有坐标是否仍然适用、原场景是否已经修补，以及列车停放站的材质编号 137 是否仍空闲。检查后将对应的二进制和 WebP 文件放入 `client/map-grounding` 与 `client/map-reflections`，再更新 `client/map-reflections.js` 的版本对应表。构建会为这些资源生成带内容哈希的文件名。

## 回归检查

```powershell
node --test tests/daylight-detail.mjs tests/map-lighting.mjs tests/atelier-materials.mjs tests/flat-map-materials.mjs
node scripts/maps/check-shadow-receivers.mjs "$maps"
node scripts/maps/review-atelier.mjs "$maps" "$out/enhanced" desktop all 1440
node scripts/maps/review-atelier.mjs "$maps" "$out/lite" desktop all 1440 --lite
node scripts/maps/review-atelier.mjs "$maps" "$out/enhanced" compact all 768
node scripts/maps/review-atelier.mjs "$maps" "$out/timing" desktop all 1440 --benchmark-lite
node scripts/maps/review-atelier.mjs "$maps" "$out/timing" compact all 768 --benchmark-lite
```

静态耗时测试会交替渲染同一机位的两种光照，并在每批结束时等待一次像素回读。它不含人物、联网和界面开销。检查统计文件时，增强档多出的三角形数应等于 `groundTriangles` 与 `trimTriangles` 之和。修补不产生独立绘制。

衡量玩家体验时还应测试十人房，记录帧率、P95 帧时间和绘制次数。对比同一机位时应使用一致的分辨率、亮度、视角和人员配置。接近刷新率上限时，同时查看实际绘制耗时和慢帧分布。浏览器触屏模拟只能检查精简路径，真机温升和续航需要另测。
