// 踏板轨试奏命令行：solve / conflict / wav / listen / trace。
// 试听与 WAV 共用 performPedal 这一原演奏入口。
import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {solvePedal,toNumber} from '../domain/pedal-solver.js';
import {buildScenario,buildSampleBank} from '../domain/pedal-scenario.js';
import {performPedal} from '../domain/pedal-audio.js';
import {encodeWave} from '../domain/wave.js';
import {gainAt,eq} from '../domain/pedal-model.js';

const here=dirname(fileURLToPath(import.meta.url));
const outDir=dirname(here)+'/out';

function printSolution(label, result){
  console.log(`== ${label} ==`);
  console.log(`实际换档次数：${result.shifts}`);
  for (const row of result.pedal) console.log(`  帧 ${row.frame} ms 深度 ${toNumber(row.depth)}`);
  console.log('逐帧演奏状态：');
  for (const snap of result.state.snapshots){
    const parts=snap.voices.map((v)=>`${v.id}(${v.held?'按住':eq(v.depth,{n:1,d:1})?'保持':'释音'},g=${toNumber(gainAt(v,snap.frame))})`);
    console.log(`  ${String(snap.frame).padStart(2)} ms 深度 ${toNumber(snap.depth)}：${parts.join(' ')||'静默'}`);
  }
  console.log('键击退出原因：');
  for (const [id,g] of result.state.graveyard)
    console.log(`  ${id}：${g.reason}（第 ${g.endFrame} ms，见证增益 ${toNumber(g.gain)}）`);
}

function runSolve(conflict){
  const scenario=buildScenario({conflict});
  const result=solvePedal(scenario);
  if (!result.solvable){
    console.log(`== ${conflict?'冲突场景':'标准场景'}：无解 ==`);
    console.log(`首个无法重演的帧：${result.failure.帧} ms`);
    console.log(result.failure.说明);
    console.log('各踏板路径分支：');
    for (const branch of result.failure.档位分支){
      const path=branch.踏板路径.map((row)=>`${row.frame}ms 深度 ${row.深度}`).join(' → ');
      console.log(`  · 路径 [${path}]`);
      for (const f of branch.失败见证)
        console.log(`      见证失败：键击 ${f.键击} 要求 ${f.要求}，实际 ${f.实际}（${f.状态}）`);
      for (const v of branch.键击状态)
        console.log(`      键击 ${v.键击}：${v.状态}，增益 ${v.增益}`);
    }
    console.log('不能共存的见证：');
    for (const line of result.failure.不能共存的见证) console.log(`  - ${line}`);
    console.log('相关键击可能状态：');
    for (const row of result.failure.相关键击可能状态)
      console.log(`  - 键击 ${row.键击}：${row.可能状态.join(' / ')}`);
    return null;
  }
  printSolution(conflict?'冲突场景':'标准场景',result);
  return {scenario,result};
}

function runWav(){
  const {scenario,result}=runSolve(false);
  const bank=buildSampleBank();
  const audio=performPedal(scenario,result.pedal,bank);
  const bytes=encodeWave(audio);
  mkdirSync(outDir,{recursive:true});
  const file=`${outDir}/pedal-demo.wav`;
  writeFileSync(file,bytes);
  console.log(`WAV 已写入 ${file}：${audio.rate} Hz，${audio.left.length} 采样（${(audio.left.length/audio.rate*1000).toFixed(1)} ms）`);
  console.log(`峰值 左 ${audio.metrics.leftPeak.toFixed(4)} 右 ${audio.metrics.rightPeak.toFixed(4)}，过载 ${audio.metrics.clipped} 帧`);
  return {scenario,result,bank,audio,file};
}

async function runListen(){
  const packed=runWav();
  // 监听播放器（见 ui/listen.js）消费同一 WAV 字节；试听与 WAV 共用 performPedal。
  // Node/容器内通常无音频输出设备，这里给出明确的人工试听路径，而不是伪装成已发声。
  console.log('当前环境无音频输出设备：试听入口与 WAV 共用 performPedal，已生成同字节 WAV，请在浏览器监听页或本机播放器打开上面的文件。');
  return packed;
}

function runTrace(){
  const {scenario,result,bank,audio}=runWav();
  void scenario; void result; void bank;
  console.log('渲染逐帧快照（帧 / 深度 / 声部增益与状态）：');
  for (const row of audio.frames){
    if (!row.voices.length) continue;
    console.log(`  ${String(row.frame).padStart(2)} ms d=${row.depth}：`+
      row.voices.map((v)=>`${v.id}=${v.gain.toFixed(3)}[${v.state}]`).join(' '));
  }
}

const command=process.argv[2]??'solve';
switch (command){
  case 'solve': runSolve(false); break;
  case 'conflict': if (runSolve(true)!==null) throw new Error('冲突场景应当无解'); break;
  case 'wav': runWav(); break;
  case 'listen': await runListen(); break;
  case 'trace': runTrace(); break;
  default: throw new Error(`未知命令 ${command}`);
}
