import {integer, number, list, requireValue} from '../core/validation.js';
import {envelopeConfig} from './envelope-config.js';
export function regions(entries, bank) {
  return list(entries,1,64,'键区').map((row,index)=>{
    requireValue(bank.has(row.sample),'键区引用未知样本');
    return {index,sample:bank.get(row.sample),key:[integer(row.low,0,127,'最低音'),integer(row.high,row.low,127,'最高音')],velocity:[integer(row.soft,1,127,'最低力度'),integer(row.hard,row.soft,127,'最高力度')],gain:number(row.gain,0,2,'键区增益'),pan:number(row.pan,-1,1,'声像'),envelope:envelopeConfig(row)};
  });
}
