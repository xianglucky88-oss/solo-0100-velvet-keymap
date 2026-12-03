export function panGains(pan) {
  const radians=(pan+1)*Math.PI/4;
  return [Math.cos(radians),Math.sin(radians)];
}
