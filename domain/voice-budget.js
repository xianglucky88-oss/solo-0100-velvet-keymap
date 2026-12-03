export function eviction(active, now) {
  let winner=0;
  for (let i=1;i<active.length;i+=1) {
    const a=active[i], b=active[winner];
    const aHeld=a.note.end>now, bHeld=b.note.end>now;
    if (aHeld!==bHeld ? !aHeld : a.note.start<b.note.start) winner=i;
  }
  return winner;
}
