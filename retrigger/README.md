# 同键短间隔复击试听

本目录把需求落成可重跑的领域规则、精确校准器、确定性试听渲染和 WAV 核对。所有产物写入 `/workspace/artifacts/retrigger/`。

## 运行

```sh
npm run check                 # 原弦样键盘的 10 项检查
npm run check:retrigger      # 63 项复击规则/校准/WAV 核对，并重新生成产物
npm run serve:retrigger      # http://127.0.0.1:8081/audition.html
```

也可以直接打开：

```text
/workspace/artifacts/retrigger/audition.html
```

## 需求到实现

| 需求 | 实现 | 证据 |
| --- | --- | --- |
| 分别跟踪每路按抬 | `keyboard.js` 按 `key + lane/route` 保存按下状态和成对抬起 | 两指重叠检查 |
| 首击用普通样本 | 键第一次按下分类为 `first`，渲染普通样本 | `01-two-finger-overlap.wav` |
| 从最后一路抬起计空键 | 只有该键活动路线数归零才写 `lastReleaseFrame`；中途抬起不重置 | 重叠场景第一路抬起后 `startedEmptyKey=false` |
| 未满复位时长的下压不击弦却占键 | `early-occupancy` 不产生声部，但加入路线集合；其抬起可成为最后一路抬起 | 800/600 帧两个过早下压 |
| 同帧按真实事件顺序 | 事件按 `(frame, seq, sourceIndex)` 排序；`seq` 是真实顺序 | 先抬后压 vs 先压后抬两组同帧断言 |
| 空键窗口含两端 | `resetFrames <= gap <= shortMaxFrames`，边界 1280/4160 均测 | 4 个边界断言 |
| 复击来料 = 新击弦叠旧余振 + 仅余振对照 | `packages.js` 生成双声道 PCM16 `live/control`，并写成真实 WAV 后读回 | `materials/*-live.wav`、`*-control.wav` |
| 旧振见证窗、新声片段、整数偏移、正有理增益范围、残差上限 | 包结构见 `materials/package-manifest.json`；校准器支持 `witness`/`witnessWindows`、`segment`、`offset`/`offsetCandidates`/`offsetRange`、有理 `gainRange`、`residualLimit` | `calibrate.js` |
| 实录帧 `t` 对应对照 `t + offset`，完整覆盖见证和片段 | 每个候选偏移先检查所有窗和片段的对照区间 `[start+o,end+o)` 是否在 control 内 | `coverageRejected` |
| 所有窗和声道共用一组校准，最小化见证最大绝对带符号残差 | 展平所有窗、所有声道观测；精确有理枚举断点并求 Chebyshev/minimax | `rational.js`、`calibrate.js` |
| 残差超限或最优校准输出不一致则停用；歧义给首处差异和解释 | `signed` / `ambiguous` / `rejected-residual` / `no-coverage`；报告含首帧、声道、两校准值和中文解释 | `verification-report.json` |
| 仅所有最优校准在削顶、量化前导出完全相同的逐帧逐声道新声才签用 | 用整数 PCM 观测和有理增益直接计算 Float64 新声，逐帧逐声道 `Object.is` 比较；之后渲染才 PCM16 量化 | 有效案例哈希 `54e13a96…bc29ded4` |
| 时间窗内且来料已签时，片段首帧对齐实际复击 | 渲染器把 `fragment[0]` 放在决策帧；相关峰验证精确偏移 2200 | `03-valid-retrigger.wav` |
| 其他已复位击键用普通样本 | 超短间隔上限、包未签或无包时分类 `normal-reset`，渲染普通样本 | 边界与回退分支 |
| 在池旧尾照常，抢掉的不恢复 | `renderAudition` 保留所有未淘汰声部；池预算满时淘汰最旧尾并在淘汰帧截断，不生成恢复声部 | `04-old-tail-stolen.wav` 与未抢尾对照 |
| 指定重影/等优/增益歧义构造 | 五个校准夹具覆盖正常签用、前窗两重影、后窗排除一 ghost、后窗双等优、偏移唯一但增益不定、残差门槛 | 63/63 通过 |
| 试听和 WAV 核对四场景 | 四个独立 WAV、一个拼接试听 WAV、HTML 播放器、逐样本 WAV 回读和相关/对照分析 | `audition.html` |

## 关键判定结果

- `valid-retrigger`：唯一偏移 `120`，最优增益 `3/4`，最小最大残差 `1/2` PCM 码（上限 `8`），唯一最优校准，签用。
- `ghost-front-two-ghosts`：偏移 `160` 与 `360` 在前置见证窗均为零残差、增益均为 `1/2`；片段第 0 帧第 1 声道导出值为 `12000` 与 `10000`，判歧义停用。
- `rear-window-excludes-one-ghost`：加入后窗后只有偏移 `160` 保持零残差，签用。
- `rear-window-two-equal-optima`：`(200,1/2)` 与 `(500,2/3)` 的最小最大残差同为 `100`；片段首帧分别为 `9500`、`8000`，判歧义并给出首处差异。
- `offset-unique-gain-undetermined`：唯一偏移 `80`，见证为零旧振观测，增益范围端点 `1/2` 与 `2` 同为零残差；片段首帧为 `11000` 与 `8000`，判增益歧义。
- 残差门槛把上限从 `100` 改成 `99` 后，同一后窗夹具返回 `rejected-residual`。

## 试听文件

- `artifacts/retrigger/retrigger-audition.wav`：四段连续试听，段间 75 ms 静音。
- `artifacts/retrigger/01-two-finger-overlap.wav`：两指重叠。
- `artifacts/retrigger/02-premature-press.wav`：过早下压。
- `artifacts/retrigger/03-valid-retrigger.wav`：有效复击。
- `artifacts/retrigger/04-old-tail-stolen.wav`：旧尾被抢。
- `artifacts/retrigger/stems/04-counterfactual-old-tail-kept.wav`：若不抢尾的对照。
- `artifacts/retrigger/materials/`：两套来料 WAV、签用片段 WAV 和清单。
- `artifacts/retrigger/verification-report.json`：全部 63 项断言和完整校准报告。

## 外部来料接口

`calibrateRetriggerPackage(pkg)` 接受的核心结构：

```js
{
  id: 'example',
  rate: 16000,
  live: { frames: 4000, channels: [Int16Array, Int16Array] },
  control: { frames: 4000, channels: [Int16Array, Int16Array] },
  witnessWindows: [{ start: 240, end: 360 }], // 或 witness
  segment: { start: 700, end: 3100 },
  offsetCandidates: [120],               // 或 offset: 120 / offsetRange
  gainRange: { min: '1/4', max: '3/2' },
  residualLimit: 8
}
```

返回 `status` 为 `signed` 时，`fragment` 是削顶、量化前的 `Float64Array[]`；为 `ambiguous` 时，`firstDifference` 给出首处帧/声道、候选校准和解释。
