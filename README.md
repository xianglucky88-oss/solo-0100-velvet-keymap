# 弦样键盘

制作者把带根音和力度区间的单声道采样与试奏音符编译为立体声，检查键域分派、重采样、包络、复音淘汰与监听峰值。

## 启动

需要 Node.js 22 与 npm。项目使用原生 JavaScript、HTML、CSS，构建直接复制浏览器资源，无需安装 npm 依赖。

```sh
npm run build
npm run check
npm run hands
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

另一种 `strikes` + `hands` + `emphasis` 素材描述双手共用复音位的调度：每手保底、事件帧重分配、抢断限额与重点权重优化，规则与样例见 [PROJECT_SPEC.md](PROJECT_SPEC.md) 的「双手共用复音位调度」，`npm run check -- hands` 可重跑全部断言，`npm run hands` 输出试奏签表与 WAV。

业务规则与可重跑的样例检查见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
