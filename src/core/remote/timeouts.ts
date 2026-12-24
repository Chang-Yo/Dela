/**
 * 建立远程连接的总超时（毫秒），由 SSH 建连、helper 初始化与隧道就绪共用。
 * 在隧道较慢或 NAT 环境下，5–10 秒会被误判为超时，因此统一放宽到 60 秒。
 */
export const REMOTE_CONNECT_TIMEOUT_MS = 60_000;
