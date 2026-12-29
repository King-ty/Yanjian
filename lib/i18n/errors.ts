import type { TrFn } from './index.ts';
import { localizeSystemMessage } from './labels.ts';

const NETWORK_CODES = new Set(['network_failed', 'fetch_failed', 'network_timeout']);
const TIMEOUT_CODES = new Set(['timeout']);
const CANCEL_CODES = new Set(['user_denied', 'cancelled', 'oauth_cancelled']);
const AUTH_CODES = new Set(['auth_failed', 'oauth_failed', 'invalid_response']);
const PERMISSION_CODES = new Set(['blocked', 'forbidden']);

function rawError(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const o = err as { code?: unknown; message?: unknown };
    return {
      code: typeof o.code === 'string' ? o.code : '',
      message: typeof o.message === 'string' ? o.message : '',
    };
  }
  return { code: '', message: typeof err === 'string' ? err : '' };
}

function isNoiseMessage(msg: string, code: string): boolean {
  if (!msg) return true;
  if (code && msg === code) return true;
  if (
    msg === 'Native operation failed' ||
    msg === 'Native bridge call failed' ||
    msg === 'native_error'
  ) {
    return true;
  }
  if (
    /Failed to receive data from the peer|Illegal invocation|TypeError: Failed to fetch/i.test(
      msg,
    )
  ) {
    return true;
  }
  return false;
}

export function bridgeErrorText(err: unknown, tr: TrFn, fallback?: string): string {
  const { code, message } = rawError(err);
  const offlineText = tr(
    '网络连接不可用或请求超时，请检查网络后重试；离线时本机数据与演示功能仍可正常使用。',
  );

  const networkLikeMessage =
    /Failed to receive data from the peer|network_failed|Failed to fetch|Network request failed/i.test(
      message,
    );
  if (NETWORK_CODES.has(code) || TIMEOUT_CODES.has(code)) {
    if (message && !isNoiseMessage(message, code)) {
      const localized = localizeSystemMessage(message, tr);
      if (localized !== message || /[\u4e00-\u9fff]/.test(message)) return localized;
    }
    return offlineText;
  }
  if (!code && (networkLikeMessage || message === '网络连接中断或超时'))
    return offlineText;

  if (CANCEL_CODES.has(code)) return tr('已取消授权登录');
  if (code === 'invalid_args') return tr('填写内容格式有误，请检查后重试');
  if (code === 'unknown_command')
    return tr('当前客户端版本不支持该操作，请更新应用后重试');
  if (code === 'storage_unavailable')
    return tr('本机安全存储不可用，本次登录仅在当前运行期间保留');

  if (AUTH_CODES.has(code)) {
    if (message && !isNoiseMessage(message, code)) {
      return localizeSystemMessage(message, tr);
    }
    return tr('授权未完成或凭证无效，请重试，或改用个人访问令牌连接');
  }
  if (PERMISSION_CODES.has(code)) {
    if (message && !isNoiseMessage(message, code)) {
      return localizeSystemMessage(message, tr);
    }
    return tr('当前账号或仓库权限不足，无法完成操作');
  }

  if (message && !isNoiseMessage(message, code)) {
    return localizeSystemMessage(message, tr);
  }
  if (fallback !== undefined) return fallback;
  return tr('操作未完成，请稍后重试');
}
