export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
export function integer(value, min, max, label) {
  requireValue(Number.isInteger(value) && value >= min && value <= max, `${label}须是 ${min} 至 ${max} 之间的整数`);
  return value;
}
export function number(value, min, max, label) {
  requireValue(Number.isFinite(value) && value >= min && value <= max, `${label}超出允许范围`);
  return value;
}
export function list(value, min, max, label) {
  requireValue(Array.isArray(value) && value.length >= min && value.length <= max, `${label}数量超出允许范围`);
  return value;
}
export function oneOf(value, choices, label) {
  requireValue(choices.includes(value), `${label}无效`);
  return value;
}
export function text(value, label) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.length <= 48, `${label}须为 1 至 48 字符`);
  return value;
}
export function version(input) {
  requireValue(input?.version === 1, '素材版本须为 1');
}
