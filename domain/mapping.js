export function pickRegion(regions,note) {
  return regions.find(region=>note.key>=region.key[0] && note.key<=region.key[1] && note.velocity>=region.velocity[0] && note.velocity<=region.velocity[1]);
}
