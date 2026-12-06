// Exact positive-rational calibration arithmetic.
// PCM samples are integers, so every breakpoint of the minimax objective is rational.

export function gcdBig(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1n;
}

export function rat(n, d = 1n) {
  let nn = typeof n === 'bigint' ? n : BigInt(n);
  let dd = typeof d === 'bigint' ? d : BigInt(d);
  if (dd === 0n) throw new Error('有理增益分母不能为零');
  if (dd < 0n) { nn = -nn; dd = -dd; }
  const g = gcdBig(nn, dd);
  return { n: nn / g, d: dd / g };
}

export function parseRat(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('增益不是有限数');
    return rat(Math.round(value * 1_000_000), 1_000_000);
  }
  if (typeof value === 'bigint') return rat(value, 1n);
  if (typeof value === 'object' && value !== null) {
    if ('n' in value && 'd' in value) return rat(value.n, value.d);
    if ('numerator' in value && 'denominator' in value) return rat(value.numerator, value.denominator);
  }
  const text = String(value).trim();
  if (/^[+-]?\d+$/.test(text)) return rat(BigInt(text), 1n);
  const m = /^([+-]?\d+)\s*\/\s*(\d+)$/.exec(text);
  if (!m) throw new Error(`无法解析有理增益: ${text}`);
  return rat(BigInt(m[1]), BigInt(m[2]));
}

export function ratCmp(a, b) {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

export function ratEq(a, b) { return ratCmp(a, b) === 0; }

export function ratToNumber(a) {
  return Number(a.n) / Number(a.d);
}

export function ratAdd(a, b) { return rat(a.n * b.d + b.n * a.d, a.d * b.d); }
export function ratSub(a, b) { return rat(a.n * b.d - b.n * a.d, a.d * b.d); }
export function ratMul(a, b) { return rat(a.n * b.n, a.d * b.d); }
export function ratDiv(a, b) { return rat(a.n * b.d, a.d * b.n); }

export function ratInRange(g, lo, hi) {
  return ratCmp(g, lo) >= 0 && ratCmp(g, hi) <= 0;
}

export function ratKey(g) { return `${g.n.toString()}/${g.d.toString()}`; }

export function formatRat(g) {
  const value = ratToNumber(g);
  if (g.d === 1n) return g.n.toString();
  return `${g.n.toString()}/${g.d.toString()} (${value.toFixed(6)})`;
}
