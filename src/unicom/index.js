// src/unicom/index.js - 联通短信登录通道（零依赖移植）
//
// 来源：liantong/login.php（联通 Token 在线获取助手 · 魔改版，2026-11）。
// 原实现是 PHP：openssl 做 RSA（PKCS#1 v1.5，117 字节分块）、curl 发请求、
// PHP session 存流程状态。本移植按仓库纪律全部换成 Node 内置模块：
//   - openssl_public_encrypt → crypto.publicEncrypt（1024 位公钥，单块上限
//     117 字节；手机号 11 位、验证码 6 位都远小于它，不需要分块）
//   - curl → https.request（出站经 DUMATE_UNICOM_BASE 可覆盖，仅测试用）
//   - PHP session → AES-GCM 加密 flow token（与 src/telecom 同构，密钥
//     env DUMATE_UNICOM_FLOW_SECRET；设备 id 存进流程状态，跨步保持同一台）
//
// 流程（与 PHP 版一致）：
//   1. send-code   直接发短信。若上游回 ECS99998 / ECS99999 / ECS1164 →
//      need_captcha（附 mobile 十六进制串）
//   2. validate    腾讯验证码校验（ticket/randstr），成功得 resultToken
//   3. send-code   带 resultToken 重发短信
//   4. login       短信验证码登录，成功返回
//                  手机号#验证码#token_online#ecs_token#appid
//
// appid 规则（PHP 版同款）：入参为空或长度 ≤20 时用 DEFAULT_APPID；
// 否则用传入值。DEFAULT_APPID 是公开逆向常量。
//
// 安全纪律：不在日志/埋点里记录手机号、验证码、ticket 或 flow token。
const https = require('https');
const http = require('http');
const crypto = require('crypto');

const DEFAULT_APPID = '2f8af12ad9912d306b5053abf90c7ebbb695887bc870ae0706d573c348539c26c5c0a878641fcc0d3e90acb9be1e6ef858a59af546f3c826988332376b7d18c8ea2398ee3a9c3db947e2471d32a49612';
const SEND_URL = 'https://m.client.10010.com/mobileService/sendRadomNum.htm';
const LOGIN_URL = 'https://m.client.10010.com/mobileService/radomLogin.htm';
const VALIDATE_URL = 'https://loginxhm.10010.com/login-web/v1/chartCaptcha/validateTencentCaptcha';
const FLOW_TTL_MS = 10 * 60 * 1000;

const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDc+CZK9bBA9IU+gZUOc6FUGu7y
O9WpTNB0PzmgFBh96Mg1WrovD1oqZ+eIF4LjvxKXGOdI79JRdve9NPhQo07+uqGQ
gE4imwNnRx7PFtCRryiIEcUoavuNtuRVoBAm6qdB0SrctgaqGfLgKvZHOnwTjyNq
jBUxzMeQlEC2czEMSwIDAQAB
-----END PUBLIC KEY-----`;

const BASE = String(process.env.DUMATE_UNICOM_BASE || '').replace(/\/+$/, '');

/** RSA PKCS#1 v1.5 加密（1024 位公钥单块上限 117 字节）。
 *  1024 位 + PKCS#1 v1.5 padding 上限 117 字节；手机号 11 位、验证码 6 位
 *  都远小于它，不需要 PHP 版的分块循环。 */
function rsa(data) {
  const encrypted = crypto.publicEncrypt(
    { key: PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(String(data), 'utf8'),
  );
  return encrypted.toString('base64');
}

function randomDeviceId() {
  return crypto.randomBytes(16).toString('hex');
}

function randomSeq() {
  return crypto.randomBytes(16).toString('hex');
}

function pickAppid(appid) {
  const v = String(appid || '').trim();
  return v && v.length > 20 ? v : DEFAULT_APPID;
}

function uaOf(phone) {
  return 'Mozilla/5.0 (Linux; Android 13; M2007J3SC Build/TKQ1.220829.002; wv) ' +
    'AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36; ' +
    `unicom{version:android@11.0800,desmobile:${phone}};` +
    'devicetype{deviceBrand:Xiaomi,deviceModel:M2007J3SC};{yw_code:}';
}

/** 出站 POST。form 为 true 时发 x-www-form-urlencoded，否则 JSON。 */
function post(url, payload, { form = false, host, ua, extraHeaders = [] } = {}) {
  return new Promise((resolve, reject) => {
    const raw = new URL(url);
    const target = BASE ? new URL(`${BASE}${raw.pathname}${raw.search}`) : raw;
    const client = target.protocol === 'http:' ? http : https;
    const body = form
      ? Object.entries(payload).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
      : JSON.stringify(payload);
    const headers = {
      'User-Agent': ua,
      'Content-Length': Buffer.byteLength(body),
      ...(host ? { Host: host } : {}),
      ...(form
        ? { 'Content-Type': 'application/x-www-form-urlencoded' }
        : { 'Content-Type': 'application/json' }),
      'X-Requested-With': 'com.sinovatech.unicom.ui',
      ...extraHeaders,
    };
    const req = client.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: target.pathname + target.search,
      method: 'POST',
      headers,
      timeout: 15000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let payload;
        try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch (e) { return resolve({ code: 'Err', msg: 'HTML 响应(IP 可能被风控)' }); }
        resolve(payload && typeof payload === 'object' ? payload : { code: 'Err', msg: 'HTML 响应(IP 可能被风控)' });
      });
    });
    req.on('timeout', () => req.destroy(new Error('联通接口超时')));
    req.on('error', (e) => reject(e));
    req.end(body);
  });
}

/* ============ 流程状态（AES-GCM 加密 flow token） ============ */

function flowKey() {
  const secret = String(process.env.DUMATE_UNICOM_FLOW_SECRET || '');
  if (secret.length < 32) throw new Error('服务未配置 DUMATE_UNICOM_FLOW_SECRET');
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function b64urlToBytes(value) {
  const normalized = String(value).replaceAll('-', '+').replaceAll('_', '/');
  return Buffer.from(normalized + '='.repeat((4 - (normalized.length % 4)) % 4), 'base64');
}

function sealFlow(state) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', flowKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return `${b64url(iv)}.${b64url(Buffer.concat([encrypted, cipher.getAuthTag()]))}`;
}

function openFlow(token) {
  try {
    const [ivPart, dataPart] = String(token || '').split('.');
    if (!ivPart || !dataPart) throw new Error();
    const buf = b64urlToBytes(dataPart);
    const ciphertext = buf.subarray(0, buf.length - 16);
    const tag = buf.subarray(buf.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', flowKey(), b64urlToBytes(ivPart));
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const state = JSON.parse(decrypted.toString('utf8'));
    if (!state.exp || state.exp < Date.now()) throw new Error();
    return state;
  } catch (e) {
    throw new Error('登录会话已失效，请重新开始');
  }
}

/* ============ 上游动作 ============ */

/** 发送短信验证码（无腾讯验证）。返回 {status, msg, needCaptcha?, mobile?, url?, flow} */
async function sendCode({ phone, appid, flow, resultToken }) {
  const now = Date.now();
  const state = flow ? openFlow(flow) : { deviceId: randomDeviceId() };
  if (!phone) throw new Error('手机号不能为空');
  if (state.phone && phone !== state.phone) throw new Error('登录流程手机号不匹配，请重新开始');
  // flow 中已有 appid 时以其为准，避免发送短信后客户端切换 appid，
  // 导致登录请求与短信发送使用不同的客户端标识。
  const resolvedAppid = state.appid || pickAppid(appid);
  const deviceId = state.deviceId || randomDeviceId();
  const ts = timestamp();
  const body = {
    isFirstInstall: '1',
    simCount: '1',
    yw_code: '',
    deviceOS: 'android13',
    mobile: rsa(phone),
    netWay: 'Wifi',
    loginCodeLen: '6',
    deviceId,
    deviceCode: deviceId,
    'version': 'android@11.0800',
    send_flag: '',
    resultToken: resultToken || '',
    keyVersion: '',
    provinceChanel: 'general',
    appId: resolvedAppid,
    deviceModel: 'M2007J3SC',
    androidId: deviceId.slice(0, 16),
    deviceBrand: 'Xiaomi',
    timestamp: ts,
  };
  const res = await post(SEND_URL, body, { form: true, host: 'm.client.10010.com', ua: uaOf(phone) });
  const ok = (res.code !== undefined && ['0', '0000'].includes(String(res.code))) ||
    String(res.rsp_code) === '0000' || String(res.status) === 'success';
  if (ok) {
    return {
      status: 'success',
      msg: '验证码已发送',
      flow: sealFlow({ deviceId, phone, appid: resolvedAppid, exp: now + FLOW_TTL_MS }),
    };
  }
  // 需要腾讯验证码时把 mobile 十六进制串带回前端（session 里的 mobileHex 同义）
  const dsc = res.dsc || res.rsp_desc || '';
  const needCaptcha = res.code === 'ECS99998' || res.code === 'ECS99999' || String(dsc).includes('ECS1164');
  if (needCaptcha) {
    return {
      status: 'need_captcha',
      msg: dsc || '需要安全验证',
      mobile: res.mobile || '',
      url: res.url || '',
      flow: sealFlow({ deviceId, phone, appid: resolvedAppid, mobileHex: res.mobile || '', exp: now + FLOW_TTL_MS }),
    };
  }
  return {
    status: 'fail',
    msg: `发送失败: ${res.msg || res.desc || res.rsp_desc || '发送失败'}`,
    flow: sealFlow({ deviceId, phone, appid: resolvedAppid, exp: now + FLOW_TTL_MS }),
  };
}

/** 腾讯验证码校验（第二步）。成功后把 resultToken 写进流程状态。 */
async function validateCaptcha({ flow, ticket, randstr, mobileHex, phone, appid }) {
  if (!ticket || !randstr) throw new Error('ticket/randstr 不能为空');
  const state = flow ? openFlow(flow) : { deviceId: randomDeviceId() };
  if (state.phone && phone && phone !== state.phone) throw new Error('登录流程手机号不匹配，请重新开始');
  const hex = mobileHex || state.mobileHex || '';
  if (!hex) throw new Error('mobile 不能为空');
  const deviceId = state.deviceId || randomDeviceId();
  const resolvedAppid = state.appid || pickAppid(appid);
  const payload = {
    seq: randomSeq(),
    captchaType: '10',
    mobile: hex,
    ticket,
    randStr: randstr,
    imei: deviceId,
  };
  const res = await post(VALIDATE_URL, payload, {
    ua: uaOf(phone || state.phone || ''),
    extraHeaders: {
      Origin: 'https://img.client.10010.com',
      Referer: 'https://img.client.10010.com/loginRisk/index.html',
    },
  });
  if (String(res.code) === '0000') {
    const token = (res.data && res.data.resultToken) || '';
    return {
      status: 'success',
      resultToken: token,
      flow: sealFlow({ ...state, deviceId, phone: phone || state.phone, appid: resolvedAppid, resultToken: token, exp: Date.now() + FLOW_TTL_MS }),
    };
  }
  return { status: 'fail', msg: res.msg || res.dsc || res.desc || '校验失败' };
}

/** 短信验证码登录（最后一步）。返回 {status, full, msg} */
async function login({ phone, code, appid, flow }) {
  if (!phone || !code) throw new Error('手机号和验证码不能为空');
  const state = flow ? openFlow(flow) : { deviceId: randomDeviceId() };
  if (state.phone && phone !== state.phone) throw new Error('登录流程手机号不匹配，请重新开始');
  const deviceId = state.deviceId || randomDeviceId();
  // 流程内固定使用发送短信时封存的 appid，避免流程中途切换标识。
  const resolvedAppid = state.appid || pickAppid(appid);
  const ts = timestamp();
  const body = {
    isFirstInstall: '1',
    simCount: '1',
    yw_code: '',
    loginStyle: '0',
    isRemberPwd: 'true',
    deviceOS: 'android13',
    mobile: rsa(phone),
    netWay: 'Wifi',
    'version': 'android@11.0800',
    deviceId,
    password: rsa(code),
    keyVersion: '',
    provinceChanel: 'general',
    appId: resolvedAppid,
    deviceModel: 'M2007J3SC',
    androidId: deviceId.slice(0, 16),
    deviceBrand: 'Xiaomi',
    timestamp: ts,
  };
  const res = await post(LOGIN_URL, body, { form: true, host: 'm.client.10010.com', ua: uaOf(phone) });
  if (res.code !== undefined && ['0', '0000'].includes(String(res.code))) {
    const full = `${phone}#${code}#${res.token_online || ''}#${res.ecs_token || ''}#${resolvedAppid}`;
    return { status: 'success', full };
  }
  return { status: 'fail', msg: `登录失败: ${res.desc || '未知错误'} [Code:${res.code || ''}]` };
}

/** 北京时间 YYYYMMDDHHmmss（与 PHP date("YmdHis") 同口径） */
function timestamp() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${v.year}${v.month}${v.day}${v.hour}${v.minute}${v.second}`;
}

module.exports = {
  sendCode,
  validateCaptcha,
  login,
  // 纯函数导出：离线测试逐字段断言（不触网）
  rsa,
  pickAppid,
  uaOf,
  randomDeviceId,
  sealFlow,
  openFlow,
  timestamp,
  DEFAULT_APPID,
  FLOW_TTL_MS,
  BASE,
};
