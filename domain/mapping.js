export function pickRegion(regions,note) {
  return regions.find(region=>note.key>=region.key[0] && note.key<=region.key[1] && note.velocity>=region.velocity[0] && note.velocity<=region.velocity[1]);
}
export function pickLayers(regions,crossfade,note) {
  if (crossfade) {
    const low=crossfade.lowRegion, high=crossfade.highRegion;
    const lowOk=note.key>=low.key[0] && note.key<=low.key[1];
    const highOk=note.key>=high.key[0] && note.key<=high.key[1];
    if (lowOk || highOk) {
      const velocity=note.velocity;
      const weight=velocity<crossfade.soft ? 0 : velocity>crossfade.hard ? 100 : crossfade.table[velocity-crossfade.soft];
      const layers=[];
      if (lowOk && weight<100) layers.push({region:low,weight:100-weight});
      if (highOk && weight>0) layers.push({region:high,weight});
      return layers;
    }
  }
  const region=pickRegion(regions,note);
  return region ? [{region,weight:100}] : [];
}
