// src/service-identity.js - 进程身份（/api/admin/healthz 的 role 字段 + X-Service 响应头）
/**
 * @param {string} baseRole 入口基础角色（默认 admin）
 * @returns {{ service: string, role: string }}
 */
function identity(baseRole = 'admin') {
  const env = String(process.env.DUMATE_ROLE || '').trim();
  const role = env || baseRole;
  return { service: 'dumate2api', role };
}

module.exports = { identity };
