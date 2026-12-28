const browserErrorRules: Array<[RegExp, string]> = [
  [/ERR_NAME_NOT_RESOLVED/i, '找不到该网站，请检查网址拼写或网络连接'],
  [/ERR_INTERNET_DISCONNECTED/i, '当前未连接到网络，请检查网络设置后重试'],
  [/ERR_PROXY_CONNECTION_FAILED/i, '代理连接失败，请检查「设置 › 浏览器」中的代理配置'],
  [/ERR_CONNECTION_REFUSED/i, '目标服务器拒绝连接，服务可能未启动或地址有误'],
  [/ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT/i, '连接超时，请检查网络状况后重试'],
  [/ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED/i, '连接被意外中断，请重试'],
  [/ERR_CERT_|ERR_SSL_/i, '网站安全证书异常，无法建立安全连接'],
  [/ERR_TOO_MANY_REDIRECTS/i, '页面重定向次数过多，请在系统浏览器中尝试打开'],
  [
    /ERR_BLOCKED_BY_RESPONSE|ERR_BLOCKED_BY_CLIENT/i,
    '内容被站点或安全策略拦截，可尝试在系统浏览器打开',
  ],
  [/ERR_ABORTED/i, '页面加载已取消'],
];

const genericErrorRules: Array<[RegExp, string]> = [
  [/\bECONNREFUSED\b/i, '连接被拒绝，请确认目标服务已启动'],
  [/\b(ETIMEDOUT|ESOCKETTIMEDOUT)\b|\btimed?\s*out\b/i, '请求超时，请检查网络后重试'],
  [/\b(ENOTFOUND|EAI_AGAIN)\b/i, '无法解析服务器地址，请检查网络或地址拼写'],
  [/\bECONNRESET\b/i, '网络连接中断，请重试'],
  [
    /\b401\b|Authentication failed|Invalid credentials|Command failed.*LOGIN/i,
    '认证失败，请检查账号或密钥是否有效',
  ],
  [/\b403\b|Forbidden/i, '没有访问权限，请确认账号已授权或重新登录'],
  [/\b429\b|Too Many Requests/i, '请求过于频繁，请稍后重试'],
  [/\b(500|502|503|504)\b/, '服务暂时不可用，请稍后重试'],
  [/^\s*\[\s*\{\s*"code"\s*:/, '输入参数格式不正确，请检查填写内容'],
];

function friendlyBrowserError(code: string): string {
  for (const [pattern, message] of browserErrorRules) {
    if (pattern.test(code)) return message;
  }
  return `无法打开网页（${code}）`;
}

function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/[\u4e00-\u9fff]/.test(raw)) return raw;
  for (const [pattern, message] of genericErrorRules) {
    if (pattern.test(raw)) return message;
  }
  return raw;
}

export { friendlyBrowserError, friendlyError };
