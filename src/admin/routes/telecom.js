// src/admin/routes/telecom.js - 电信 androidId 登录通道的管理接口
//
// 挂载在 /api/admin/telecom 下。与网关的模型通道不同：本通道不跑模型、
// 不进 keys/channels/usage 体系——它的唯一产物是 androidId，走三步流程：
//
//   POST /captcha    {phone}        -> {ok, flow, image, expiresIn}
//   POST /send-code  {flow, captcha}-> {ok, flow, expiresIn}
//   POST /login      {flow, code}   -> {ok, androidId}
//
// flow token 由服务端 AES-GCM 加密签发（密钥 env DUMATE_TELECOM_FLOW_SECRET），
// 状态不落盘、不进日志。限流在 src/telecom/index.js 里按来源 IP 与手机号
// 哈希做进程内滑动窗口。
const { sendJSON } = require('../router');
const { clientIP: ipOf } = require('../iputil');
const telecom = require('../../telecom');

function fail(res, err) {
  const status = Number(err && err.statusCode) || 400;
  return sendJSON(res, status, {
    ok: false,
    message: String((err && err.message) || '服务处理失败'),
    ...(err && err.upstreamCode ? { code: err.upstreamCode } : {}),
  });
}

const routes = [
  {
    method: 'POST',
    path: '/captcha',
    handler: async ({ req, res, body }) => {
      try {
        return sendJSON(res, 200, await telecom.captcha({ phone: body && body.phone, ip: ipOf(req) }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    method: 'POST',
    path: '/send-code',
    handler: async ({ req, res, body }) => {
      try {
        return sendJSON(res, 200, await telecom.sendCode({
          flow: body && body.flow,
          captcha: body && body.captcha,
          ip: ipOf(req),
        }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    method: 'POST',
    path: '/login',
    handler: async ({ req, res, body }) => {
      try {
        return sendJSON(res, 200, await telecom.login({
          flow: body && body.flow,
          code: body && body.code,
          ip: ipOf(req),
        }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    // 只读探针：限流常量与密钥配置状态（不触碰任何上游）
    method: 'GET',
    path: '/status',
    handler: async ({ res }) => {
      return sendJSON(res, 200, {
        configured: String(process.env.DUMATE_TELECOM_FLOW_SECRET || '').length >= 32,
        captchaPerMin: telecom.CAPTCHA_PER_MIN,
        smsPerMin: telecom.SMS_PER_MIN,
        flowTtlSeconds: Math.round(telecom.FLOW_TTL_MS / 1000),
      });
    },
  },
];

module.exports = { routes };
