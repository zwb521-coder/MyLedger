import type { Currency, Minor } from './models';

export function parseMoney(input: string): Minor {
  const value = input.trim();
  if (!/^-?\d{1,12}(?:\.\d{1,2})?$/.test(value))
    throw new Error('请输入有效金额：最多 12 位整数及 2 位小数，不含逗号。');
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return (negative ? -minor : minor).toString();
}
export function minorToInput(minor: Minor): string {
  const value = BigInt(minor);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`;
}
export function formatMoney(minor: Minor, currency: Currency): string {
  const [whole, fraction] = minorToInput(minor).split('.');
  const negative = whole.startsWith('-');
  const grouped = whole.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '−' : ''}${currency === 'MYR' ? 'RM' : '¥'}${grouped}.${fraction}`;
}
export function normalizeRate(input: string): string {
  const value = input.trim();
  if (!/^\d{1,6}(?:\.\d{1,6})?$/.test(value))
    throw new Error('汇率须为大于 0 的数字，最多 6 位整数和 6 位小数。');
  const [whole, fraction = ''] = value.split('.');
  const trimmedFraction = fraction.replace(/0+$/, '');
  const normalized = `${BigInt(whole)}${trimmedFraction ? `.${trimmedFraction}` : ''}`;
  if (BigInt(normalized.replace('.', '')) <= 0n) throw new Error('汇率必须大于 0。');
  return normalized;
}
export function displayRate(rate: string): string {
  const [whole, fraction = ''] = normalizeRate(rate).split('.');
  const scaled = roundDivide(BigInt(whole + fraction) * 10000n, 10n ** BigInt(fraction.length));
  return `${scaled / 10000n}.${(scaled % 10000n).toString().padStart(4, '0')}`;
}
export function roundDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('换算分母必须大于 0。');
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const rounded = absolute / denominator + ((absolute % denominator) * 2n >= denominator ? 1n : 0n);
  return negative ? -rounded : rounded;
}
export function convertAssets(myr: Minor, cny: Minor, rateInput: string, target: Currency): Minor {
  const rate = normalizeRate(rateInput);
  const [whole, fraction = ''] = rate.split('.');
  const scale = 10n ** BigInt(fraction.length);
  const units = BigInt(whole + fraction);
  return target === 'MYR'
    ? (BigInt(myr) + roundDivide(BigInt(cny) * scale, units)).toString()
    : (BigInt(cny) + roundDivide(BigInt(myr) * units, scale)).toString();
}
