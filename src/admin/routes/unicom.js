// src/admin/routes/unicom.js - 联通短信登录通道的管理接口
//
// 挂载在 /api/admin/unicom 下。与电信通道同构（AES-GCM 加密 flow token、
// 不落盘、不进日志），流程多一步腾讯验证码：
//
//   POST /send-code  {phone, appid?, flow?}                 -> success | need_captcha
//   POST /validate   {ticket, randstr, mobile?, flow, ...}  -> {resultToken, flow}
//   POST /login      {phone, code, appid, flow?}            -> {full}
//
// 设备 id 存进流程状态跨步保持（PHP 版用 session 存同一台设备的 deviceId）。
const { sendJSON } = require('../router');
const unicom = require('../../unicom');

function ipOf(req) {
  const raw = (req && req.socket && req.socket.remoteAddress) || '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function fail(res, err) {
  const status = Number(err && err.statusCode) || 400;
  return sendJSON(res, status, { status: 'fail', msg: String((err && err.message) || '服务端内部错误') });
}

const routes = [
  {
    method: 'POST',
    path: '/send-code',
    handler: async ({ res, body }) => {
      try {
        return sendJSON(res, 200, await unicom.sendCode({
          phone: body && body.phone,
          appid: body && body.appid,
          flow: body && body.flow,
          resultToken: body && body.resultToken,
        }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    method: 'POST',
    path: '/validate',
    handler: async ({ res, body }) => {
      try {
        return sendJSON(res, 200, await unicom.validateCaptcha({
          flow: body && body.flow,
          ticket: body && body.ticket,
          randstr: body && body.randstr,
          mobileHex: body && body.mobile,
          phone: body && body.phone,
          appid: body && body.appid,
        }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    method: 'POST',
    path: '/login',
    handler: async ({ res, body }) => {
      try {
        return sendJSON(res, 200, await unicom.login({
          phone: body && body.phone,
          code: body && body.code,
          appid: body && body.appid,
          flow: body && body.flow,
        }));
      } catch (err) {
        return fail(res, err);
      }
    },
  },
  {
    // 只读探针：密钥配置状态与流程时长（不触碰任何上游）
    method: 'GET',
    path: '/status',
    handler: async ({ res }) => {
      return sendJSON(res, 200, {
        configured: String(process.env.DUMATE_UNICOM_FLOW_SECRET || '').length >= 32,
        flowTtlSeconds: Math.round(unicom.FLOW_TTL_MS / 1000),
        defaultAppidTail: unicom.DEFAULT_APPID.slice(-12),
      });
    },
  },
];

module.exports = { routes };
