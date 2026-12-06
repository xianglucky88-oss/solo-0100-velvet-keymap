# 弦样键盘 · 产品规格

制作者把带根音和力度区间的单声道采样与试奏音符编译为立体声，检查键域分派、重采样、包络、复音淘汰与监听峰值。

## 输入和产物

`version` 为 1。`samples` 是带根音 `root`、采样率、单声道 `pcm` 数组和可选循环区间的采样。`regions` 提供键域、力度、音量、声像及包络。`notes` 的 `at` 和 `length` 使用毫秒。`rate` 与 `maximum` 控制成品采样率及复音位数。

示例自动编译。使用监听播放器与双声道波形，查看声部为何用某个样本或被淘汰，下载双声道 PCM16 WAV 及声部 JSON。

## 模块

- `domain/` 保存应用规则与业务计算。
- `core/` 负责基础输入校验。
- `ui/` 负责读写页面、预览与下载。
- `server/` 提供静态文件访问。
- `tools/` 负责构建和有界样例检查。

## 业务检查

| 项目 | 命令 | 可观察结果 |
| --- | --- | --- |
| 建立采样目录 | `npm run check -- catalog` | 拒绝重复采样 ID。 |
| 键位与力度选样 | `npm run check -- keymap` | 相邻示例音符依其所在力度层选中毡弦或明弦。 |
| 未映射按键 | `npm run check -- hole` | 无区域覆盖的键记录为未覆盖，左声道保持静音。 |
| 长音续播 | `npm run check -- loop` | 音符长于原样本时，循环段中仍有持续输出。 |
| 按键移调 | `npm run check -- resample` | 同采样的两个不同目标键产生不同等时窗波形。 |
| 包络收尾 | `npm run check -- release` | 松键后有尾音，结束时振幅回落至接近零。 |
| 复音预算 | `npm run check -- eviction` | 单复音位触发淘汰，足够复音位时样例声部自然结束。 |
| 立体声声像 | `npm run check -- panorama` | 选中明弦的独立音符右峰值高于左峰值。 |
| WAV 封装 | `npm run check -- waveform` | WAV 具有 RIFF 头，数据长度与双声道 16 位帧数吻合。 |
| 声部证据 | `npm run check -- trace` | 声部清单与输入音符数量对应，采样率与素材相符。 |
| 踏板释音帧数 | `npm run pedal:check -- releaseFrames` | 释音帧数为原释音除以一减深度并向上取整，满踩不可释音。 |
| 踏板最优轨 | `npm run pedal:check -- standardSolve` | 最少换档一次，12ms 取零踩，16ms 满踩；A 自然退出、B 冻在半增益。 |
| 半踩抢位 | `npm run pedal:check -- halfPedalMechanics` | 半踩拉长释音，满踩后同类按起音时间抢掉 B、留住 A。 |
| 抢位优先级 | `npm run pedal:check -- preemptionPriority` | 抢位依次选释音中、离键被保持、仍按住者。 |
| 见证冲突无解 | `npm run pedal:check -- conflict` | B 见证改为 0 后两条路径各自可达却不能共存，报告首个失败帧与键击可能状态。 |
| 踏板试奏 WAV | `npm run pedal:check -- audio` | 试听与 WAV 共用演奏入口，收尾抬踏播完尾音，RIFF 数据长度吻合。 |

`npm run check` 会执行表中所有检查。`npm run pedal:check` 执行踏板专项断言，`npm run pedal -- solve|conflict|wav|listen|trace` 驱动具体场景。样例覆盖当前交付的生产入口，全面的设备、平台和性能测试仍待展开。
