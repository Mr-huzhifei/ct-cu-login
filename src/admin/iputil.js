// src/admin/iputil.js - 客户端来源 IP
//
// 默认直连监听 127.0.0.1，直接取 TCP 对端地址；
// 当部署在 Docker + 宝塔/Nginx 反代后方并设置 DUMATE_TRUST_PROXY=1 时，
// 优先取 X-Forwarded-For 首段或 X-Real-IP，避免所有用户共用容器网关 IP 触发误限流。
function clientIP(req) {
  if (process.env.DUMATE_TRUST_PROXY === '1' && req && req.headers) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    const xri = req.headers['x-real-ip'];
    if (typeof xri === 'string' && xri.trim()) {
      return xri.trim();
    }
  }
  const raw = req && req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

module.exports = { clientIP };
