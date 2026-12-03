import { describe, expect, it } from 'vitest';
import {
  convertAssets,
  displayRate,
  formatMoney,
  normalizeRate,
  parseMoney,
  roundDivide,
} from '../../src/domain/money';

describe('精确货币与汇率', () => {
  it('汇率展示四位小数并正确进位，保存及折算仍使用原精度', () => {
    expect(displayRate('1.615689')).toBe('1.6157');
    expect(displayRate('1.999999')).toBe('2.0000');
    expect(displayRate('1.6')).toBe('1.6000');
    expect(normalizeRate('1.615689')).toBe('1.615689');
    expect(convertAssets('100000', '0', '1.615689', 'CNY')).toBe('161569');
    expect(convertAssets('100000', '0', '1.6157', 'CNY')).toBe('161570');
  });
  it.each([
    ['0', '0'],
    ['0.01', '1'],
    ['100.50', '10050'],
    ['-20.25', '-2025'],
    ['-0.01', '-1'],
    ['999999999999.99', '99999999999999'],
  ])('%s 精确转换为分', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });
  it.each([
    '',
    ' ',
    'NaN',
    'Infinity',
    '1e3',
    '12.345',
    '1,000',
    '.',
    '--1',
    '1000000000000',
    '0x10',
  ])('拒绝非法金额 %s', (input) => {
    expect(() => parseMoney(input)).toThrow();
  });
  it.each(['0', '-1', 'NaN', 'Infinity', '1e2', '', '1.1234567'])('拒绝非法汇率 %s', (input) => {
    expect(() => normalizeRate(input)).toThrow();
  });
  it('汇率统一方向并正确折算两币种', () => {
    expect(normalizeRate('01.700000')).toBe('1.7');
    expect(convertAssets('200000', '170000', '1.7', 'MYR')).toBe('300000');
    expect(convertAssets('200000', '170000', '1.7', 'CNY')).toBe('510000');
  });
  it('对正负数均采用到分的四舍五入，半分远离零', () => {
    expect(roundDivide(1n, 2n)).toBe(1n);
    expect(roundDivide(-1n, 2n)).toBe(-1n);
    expect(convertAssets('0', '-1', '2', 'MYR')).toBe('-1');
    expect(convertAssets('1', '0', '1.5', 'CNY')).toBe('2');
    expect(formatMoney('-1', 'MYR')).toBe('−RM0.01');
  });
  it('大量小额整数累加没有浮点误差', () => {
    const total = Array.from({ length: 1000 }, () => parseMoney('0.10')).reduce(
      (sum, minor) => sum + BigInt(minor),
      0n,
    );
    expect(total).toBe(10000n);
    expect(formatMoney(total.toString(), 'CNY')).toBe('¥100.00');
  });
});
