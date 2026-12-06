# 整谱往返循环剪辑（round-trip / ping-pong type 1）

弦样键盘在原有 JSON 试奏编译之外，新增面向 RIFF/WAVE 来料的整谱往返循环
剪辑交付：读取单声道 PCM16 WAV 的 `smpl` 块类型 1 候选，按工单联选循环，
用同一套连续路径方案渲染试听与 WAV，并为所有真正走到尾音的往返声部写
标准 `cue ` 块。

## 运行验收

```sh
npm run roundtrip          # 等价于 node tools/roundtrip-check.js
npm run check -- roundtrip # 作为 workflow 检查的一项
npm run check              # 原有 10 项 + 往返验收全部运行
```

验收脚本会在 `roundtrip-out/` 生成题目指定的两段夹具与全部产物，并用脚本内
独立的 RIFF 解析器（以及 `/tmp/rt_independent_readback.py` 式的跨语言回读）
核对磁盘上的实际 WAV：

- 两段 8000 Hz / 256 帧、根音 60 的录音 A/B，各含 ID 1 `[1,41]`、ID 2
  `[1,49]` 两个类型 1 候选，另含奇长度未知 `JUNK` 块与对齐字节；
- 两键在 0 ms / 2 ms 起音、各按住 10 ms、两位复音、释音 1200 ms；
- 单候选探针回读 cue 帧：A→ID1 `122`、A→ID2 `146`、B→ID1 `138`、
  B→ID2 `162`，且 cue 后尾音逐帧等于源 `末帧之后` 的样本乘线性释音；
- 有向帧差约束 `clip(B)-clip(A) >= 32` 时只签 ID 序列 `(A:1, B:2)`，
  交付 WAV cue 为 `122、162`；阈值改为 `41`（最大差只有 40）时报冲突，
  CLI 退出码 2、写 `*.conflict.json`，且旧 `delivery.wav` 哈希不变；
- 移调（+7 半音，步长 ≈1.4983）2400 帧内 87 次端点折返，坐标与独立
  三角折叠模型逐帧一致、插值与 Int16 源对账；
- `maximum:1` 时第二键在帧 96 抢位，A 的预期 cue 146 不产生，只有 B 的
  cue `218` 写入 WAV；抢位前后混音与单奏切片逐样本相等；
- smpl type 0 向前循环与无循环普通样本沿用旧 `wrap`/重采样路径，不写 cue；
- 截断 smpl、重复候选 ID、末点后无尾音、立体声/非 16 位格式均被拒绝，
  事务目录保留此前已载样本。

## 工单 JSON 契约

```json
{
  "version": 1,
  "rate": 8000,
  "maximum": 2,
  "envelope": {"attack": 0, "decay": 0, "sustain": 1, "release": 1200},
  "recordings": [
    {"id": "A", "file": "fixtures/A.wav"},
    {"id": "B", "file": "fixtures/B.wav"}
  ],
  "parts": [
    {"id": "keyA", "recording": "A", "at": 0, "length": 10, "key": 60, "velocity": 127},
    {"id": "keyB", "recording": "B", "at": 2, "length": 10, "key": 60, "velocity": 127}
  ],
  "constraints": [
    {"kind": "frameDiff", "from": "keyA", "to": "keyB", "op": "gte", "frames": 32}
  ]
}
```

- 时间 `at/length` 为毫秒，帧号按 `Math.round(ms * rate / 1000)` 换算；
  `rate` 是成品采样率，移调步长
  `source.rate / rate * 2**((key - root) / 12)`，根音取 smpl 的
  `MIDIUnityNote`，源采样率取 `fmt `，二者均保留。
- 约束：
  - `{"kind":"clipFrame","part":"keyA","op":"gte","frame":122}`：限制某键击
    首次出口剪辑点的输出帧；
  - `{"kind":"frameDiff","from":"keyA","to":"keyB","op":"gte","frames":32}`：
    有向差 `clip(to) - clip(from)`；也接受 `a/b` 形式（差为 `clip(a)-clip(b)`）；
  - 比较符支持 `gte/lte/gt/lt/eq`。
- 每个**录音**在谱内只选一个类型 1 候选；联选按工单录音顺序、候选 ID
  升序做笛卡尔枚举，取第一个全部约束满足的 ID 序列（平手即字典序最小）。
- 约束引用的键击还必须在松键之后、被抢位之前到达剪辑点；否则该组合判失败。
- `selection.forced: {"A": 1}` 可跳过联选直接指定（探针/复现用）。

CLI：

```sh
node tools/roundtrip.js work.json --outdir roundtrip-out/delivery --name delivery
# 成功：delivery.wav（含 cue）+ delivery.report.json，退出 0
# 冲突：delivery.conflict.json，退出 2，不写 WAV（旧试奏保留）
```

浏览器页面：`npm run build` 后打开 `http://127.0.0.1:8080/roundtrip.html`
（主页有入口）。页面内置同一夹具生成器，可上传 A/B WAV、改阈值联选，
试听音频与下载 WAV 来自同一个 `renderSelection + encodeCuedWave` 结果；
冲突时音频区保留上一次成功试奏。

## 帧与路径约定

- 候选 `[first, last]` 为包含的整数帧且 `first < last`，要求 `last + 1`
  仍在 data 块内（末点后有尾音）；类型 1 候选 1–4 个、ID 不重复。
- 连续相位以源帧为单位、每输出帧推进一个移调步长，线性插值；往返三角
  折叠的一条包含两端的腿跨距为 `L = last - first + 1`，折回走廊为
  `[first, last + 1]`，单步越界用镜像反射，跨多个端点也走足距离。
- 起音第一帧从 `first` 进入往返；按住时两端折返。松键后沿当下方向：
  反向则先经过起点 `first` 并在起点按已折返方向转正向，再读到末帧
  `last`——该输出帧即剪辑点并写入 cue（cue 锚定末帧；下一帧起读
  `last+1` 开始的真实尾音）；正向则直达末帧进尾音。
- cue 点 `dwSampleOffset` 从实际 data 块负载起按帧计数，`dwPosition`
  为 `帧 × blockAlign`，`fccChunk='data'`；允许同帧多点，不去重。
- 释音包络、自然结束、复音淘汰（抢位）沿用 `domain/envelope.js` 与
  `domain/voice-budget.js`；被抢位或未到尾音的声部不产生 cue。

## 模块

| 模块 | 职责 |
| --- | --- |
| `domain/wav-material.js` | RIFF/WAVE 遍历、未知块/对齐容忍、fmt/data/smpl 解析、类型 1 候选校验、事务目录 |
| `domain/roundtrip-loop.js` | 连续路径状态机、插值、折返、松键出口、cue 事件与剪辑帧规划 |
| `domain/roundtrip-score.js` | 工单校验、帧调度、预算抢位模拟、联选枚举与冲突证据 |
| `domain/roundtrip-render.js` | 整谱混音、cue/trace、复用包络与抢位、普通/向前循环旧路径 |
| `domain/cued-wave.js` | 带标准 cue 块的单声道 PCM16 WAV 编码 |
| `domain/roundtrip-fixtures.js` | 题目夹具与工单的纯生成器（Node 检查与浏览器共用） |
| `tools/roundtrip.js` | 工单交付 CLI |
| `tools/roundtrip-check.js` | 端到端验收与磁盘 WAV 回读断言 |
| `roundtrip.html` + `ui/roundtrip-start.js` | 浏览器交付/试听页 |
