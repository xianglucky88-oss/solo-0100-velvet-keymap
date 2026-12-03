export function meter(left,right) {
  let clipped=0, leftPeak=0, rightPeak=0;
  for (let i=0;i<left.length;i+=1) {
    leftPeak=Math.max(leftPeak,Math.abs(left[i]));
    rightPeak=Math.max(rightPeak,Math.abs(right[i]));
    if (Math.max(Math.abs(left[i]),Math.abs(right[i]))>1) clipped+=1;
  }
  return {leftPeak,rightPeak,clipped};
}
