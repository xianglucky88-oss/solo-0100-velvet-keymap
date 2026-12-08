import {takeSample} from './resample.js';
import {phaseIncrement} from './pitch.js';
import {panGains} from './pan.js';
import {advanceHead, resonanceGains} from './resonance-group.js';

// 共鸣使用低音高一侧的实际采样与读头，按组自身速率重采样；不占复音位。
export function makeResonator(group, region, rate) {
  const source = region.sample;
  group.source = source;
  group.region = region;
  group.increment = phaseIncrement({key: group.cfg.a}, source, rate);
  group.position = 0;
  group.gains = panGains(group.cfg.pan);
  return group;
}

export function readResonance(group) {
  const head = advanceHead(group);
  // 读头位置由组自己的实际来料/循环读头决定，两种抢位即使成组关系相同也会在此分叉。
  group.position = head * group.increment;
  const raw = takeSample(group.source, group.position);
  const gains = resonanceGains(group);
  return {left: raw * gains[0], right: raw * gains[1], raw};
}
