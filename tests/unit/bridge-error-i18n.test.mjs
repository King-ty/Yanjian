import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../../lib/i18n/index.ts';
import { bridgeErrorText } from '../../lib/i18n/errors.ts';
import { MobileBridgeError } from '../../lib/platform/mobile/bridge.ts';

const zh = createI18n('zh-CN').tr;
const en = createI18n('en').tr;

test('bridgeErrorText localizes network_failed bridge errors with Native operation failed in zh and en', () => {
  const err = new MobileBridgeError('network_failed', 'Native operation failed');
  assert.equal(
    bridgeErrorText(err, zh),
    '网络连接不可用或请求超时，请检查网络后重试；离线时本机数据与演示功能仍可正常使用。',
  );
  const enText = bridgeErrorText(err, en);
  assert.ok(!enText.includes('Native operation failed'));
  assert.match(enText, /Network unavailable/);
});

test('bridgeErrorText handles Failed to receive data from the peer and raw legacy strings', () => {
  assert.match(bridgeErrorText(new Error('Failed to receive data from the peer'), zh), /网络连接不可用/);
  assert.match(bridgeErrorText(new Error('Failed to receive data from the peer'), en), /Network unavailable/);
  assert.equal(bridgeErrorText(new Error('Native operation failed'), zh), '操作未完成，请稍后重试');
  assert.equal(bridgeErrorText(new Error('Native operation failed'), en), 'Operation did not complete. Please try again later.');
  assert.equal(bridgeErrorText(new Error('Native bridge call failed'), zh, '自定义兜底'), '自定义兜底');
});

test('bridgeErrorText maps cancel, invalid args, timeout and storage codes in both locales', () => {
  for (const c of ['user_denied', 'cancelled']) {
    assert.equal(bridgeErrorText(new MobileBridgeError(c, c), zh), '已取消授权登录');
    assert.equal(bridgeErrorText(new MobileBridgeError(c, c), en), 'Sign-in cancelled');
  }
  assert.equal(bridgeErrorText(new MobileBridgeError('invalid_args', 'Native operation failed'), en), 'Invalid input format. Please check and try again.');
  assert.match(bridgeErrorText(new MobileBridgeError('timeout', 'timeout'), zh), /网络连接不可用/);
  assert.equal(bridgeErrorText(new MobileBridgeError('storage_unavailable', 'storage_unavailable'), en), 'Secure storage is unavailable; sign-in lasts only for this session');
});

test('bridgeErrorText preserves safe domain Chinese messages and translates known system messages', () => {
  assert.equal(bridgeErrorText(new Error('请先填写兼容网关地址'), zh), '请先填写兼容网关地址');
  assert.equal(bridgeErrorText(new MobileBridgeError('auth_failed', 'Native operation failed'), en), 'Authorization failed or credentials are invalid. Try again, or connect with a personal access token.');
  assert.equal(bridgeErrorText(new MobileBridgeError('unknown_command', 'unknown_command'), zh), '当前客户端版本不支持该操作，请更新应用后重试');
});
