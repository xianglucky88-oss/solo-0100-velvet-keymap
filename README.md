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

## 整谱往返循环剪辑

另一条交付线处理单声道 PCM16 RIFF/WAVE 的 `smpl` 类型 1 往返候选（1–4 个、ID 不重复、首尾整数帧包含且不同、末点后有尾音）：按工单约束（剪辑点输出帧 / 两点有向帧差）联选循环，平手取录音顺序最小 ID 序列；无解报冲突并保留旧试奏。试听与 WAV 共用 `domain/roundtrip-render.js` 同一方案，为真正到尾音的声部写标准 `cue `（帧号从 data 块计，允许同帧多点）。

```sh
npm run roundtrip                  # 题目场景端到端验收并生成 roundtrip-out/
node tools/roundtrip.js work.json  # 按工单交付 WAV + 报告（冲突退出码 2）
npm run build && npm start         # 浏览器打开 /roundtrip.html
```

契约、帧约定与验收细节见 [ROUNDTRIP.md](ROUNDTRIP.md)。
