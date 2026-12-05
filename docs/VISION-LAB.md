# 本地人机视觉训练补充包

先按 [本地开服指南](https://github.com/ETO-ze/dust2-web/blob/main/docs/LOCAL-HOST.md) 安装游戏。这个可选包更新本地复盘工具，并附本作原检测器的训练检查点。服务器和访客都可以直接使用主程序内置的 ONNX。

将本压缩包解压到 `game` 根目录。电脑需要 Node.js 22.12+、Python 3.11+，并安装 Python 环境对应的 CPU 版 PyTorch、Ultralytics、Pillow、NumPy、demoparser2、pandas 和 polars。此次实验使用 Ultralytics 8.4.43。[Ultralytics 项目](https://github.com/ultralytics/ultralytics) · [PyTorch 安装](https://pytorch.org/get-started/locally/)

把至少三个独立系列赛的 Vitality 原生比赛文件放进 `replays`。同系列赛使用共同文件名前缀，按 `比赛-m数字-地图.dem` 命名。PowerShell 中执行以下命令。文件夹中新增录像时会重算，输入哈希相同会复用结果。关闭训练可使用另一终端运行 `Start-Bot-Lab.cmd stop`。

```powershell
py -3 -m pip install ultralytics==8.4.43 demoparser2 pandas polars
$env:DUSTII_CAMERA_WEIGHTS = (Resolve-Path scripts/bots/weights/camera-seed.pt).Path
.\Start-Bot-Lab.cmd
```

训练取录制的位置和观察角度，通过游戏自己的碰撞、烟雾和人机视野生成画面。样本覆盖交战前与部分无目标画面，按整个系列赛划分训练、验证和测试。演示重建使用站立姿态与基础视野。每次拟合的权重、训练日志和独立评测存入 `artifacts/bot-lab/camera-trials/<数据哈希>/`。候选只有在留出集上达到门槛才标为可进房验收，房间继续使用经过实局验证的模型。

首次实测使用 725 张训练画面、215 张验证画面、228 张留出测试画面。原权重在留出集上的召回率为 65.4%，六轮微调后为 50.8%。本次保留原模型。原检测器检查点与随包 ONNX 沿用项目中记录的 AGPL-3.0 声明。[模型及第三方许可说明](https://github.com/ETO-ze/dust2-web/blob/selfhost/lab-20261205/THIRD-PARTY-NOTICES.md)

