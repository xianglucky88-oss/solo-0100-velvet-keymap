# 弦样键盘

制作者把带根音和力度区间的单声道采样与试奏音符编译为立体声，检查键域分派、重采样、包络、复音淘汰与监听峰值。

## 启动

需要 Node.js 22 与 npm。项目使用原生 JavaScript、HTML、CSS，构建直接复制浏览器资源，无需安装 npm 依赖。

```sh
npm run build
npm run check
npm start
```

打开 `http://127.0.0.1:8080`。端口冲突时可以执行 `PORT=8081 npm start`。如需从其他机器访问，请按部署环境设置 `HOST`。

```sh
docker build -t velvet-keymap .
docker run --rm -p 127.0.0.1:8080:8080 velvet-keymap
```

Docker 构建需要本地已有 `node:22-bookworm` 镜像或能从镜像仓库拉取它。

## 使用

示例自动编译。使用监听播放器与双声道波形，查看声部为何用某个样本或被淘汰，下载双声道 PCM16 WAV 及声部 JSON。「JSON 素材」中可编辑示例数据，也可上传同结构 JSON 后应用。

`version` 为 1。`samples` 是带根音 `root`、采样率、单声道 `pcm` 数组和可选循环区间的采样。`regions` 提供键域、力度、音量、声像及包络。`notes` 的 `at` 和 `length` 使用毫秒。`rate` 与 `maximum` 控制成品采样率及复音位数。

业务规则与可重跑的样例检查见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。

## 踏板轨

在毫秒帧模型上为弦样键盘补踏板轨：深度初始为零，仅谱列动作帧可取许可百分档，离键后按 `原释音帧数 / (1 - 深度)` 向上取整线性释音，满踩保持，换档从瞬时增益重算。求解器在许可档位上回溯，找实际换档次数最少、同分取最早差异处较浅者；见证在接完新键后读取，无解时报告首个失败帧、不能共存的见证与相关键击可能状态。试听与 WAV 共用 `performPedal` 入口，收尾帧抬踏并播完尾音。

```sh
npm run pedal -- solve      # 标准场景求最优踏板轨并打印逐帧状态与退出原因
npm run pedal -- conflict   # B 见证改为 0 的无解场景，打印冲突诊断
npm run pedal -- wav        # 8000 Hz、两复音位、长样本试奏并写 out/pedal-demo.wav
npm run pedal -- listen     # 试听（与 WAV 同入口；无音频设备时给出 WAV 路径）
npm run pedal:check         # 踏板专项断言
```
