// src/telecom/index.js - 电信 androidId 登录通道（零依赖移植）
//
// 来源：cloudflare-worker-source（电信 androidId 登录 Worker，2026-11）。
// 原实现跑在 Cloudflare Workers 上，用 node-forge 做 RSA、Web Crypto 做
// AES-GCM、RateLimiter binding 做限流。本移植按仓库纪律全部换成 Node
// 内置模块：
//   - node-forge  → crypto.publicEncrypt（同为 RSAES-PKCS1-V1_5，块长 117）
//   - Web Crypto  → crypto.subtle 不可用时的等价物：crypto.createCipheriv/
//     createDecipheriv('aes-256-gcm') + createHash('sha256') 派生密钥
//   - RateLimiter → 进程内滑动窗口（内存 Map，进程重启即清零）
//   - fetch       → https.request（出站经 DUMATE_TELECOM_BASE 可覆盖，
//     仅测试用；生产不要设）
//
// 流程（与 Worker 完全一致）：
//   1. captcha    拿图片验证码，同时生成随机 androidId，签发加密 flow token
//   2. send-code  校验图片验证码并发送短信
//   3. login      用短信验证码登录，成功后返回 androidId
//
// 流程状态用 AES-GCM 加密后交给调用方保存（不落盘、不进日志）；密钥来自
// env DUMATE_TELECOM_FLOW_SECRET（≥32 字符），未配置时签发/校验都会报错。
//
// 安全纪律（原 Worker README 的红线，同样适用）：
//   - 不在日志/埋点里记录手机号、验证码或 flow token；
//   - 图片验证码按来源 IP 每分钟 10 次；短信发送按 IP 与手机号分别每分钟 3 次。
const https = require('https');
const http = require('http');
const crypto = require('crypto');

const LOGIN_URL = 'https://appgologin.189.cn:9031/login/client/userLoginNormal';
const SMS_URL = 'https://appgologin.189.cn:9031/login/client/getLoginRandomCode';
const VALIDATION_URL = 'https://appgo.189.cn:9200/query/getValidationCode';
const CLIENT_TYPE = '#11.0.0#channel8#Xiaomi MIX 2S#';
const DEVICE_MODEL = 'Xiaomi MIX 2S';
const SYSTEM_VERSION = '8.0.0';
const FLOW_TTL_MS = 10 * 60 * 1000;

const LOGIN_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDBkLT15ThVgz6/NOl6s8GNPofdWzWbCkWnkaAm7O2LjkM1H7dMvzkiqdxU02jamGRHLX/ZNMCXHnPcW/sDhiFCBN18qFvy8g6VYb9QtroI09e176s+ZCtiv7hbin2cCTj99iUpnEloZm19lwHyo69u5UMiPMpq0/XKBO8lYhN/gwIDAQAB
-----END PUBLIC KEY-----`;

// 出站基础地址覆盖（仅测试）：http://127.0.0.1:端口 形式打到本地假上游。
// 生产部署绝不要设这个变量——设了就把登录请求打到非官方端点。
const BASE = String(process.env.DUMATE_TELECOM_BASE || '').replace(/\/+$/, '');

const CAPTCHA_PER_MIN = 10;
const SMS_PER_MIN = 3;

// 进程内滑动窗口限流（原 Worker 的 RateLimiter 语义）。
// 键：'captcha:<ip>' / 'sms-ip:<ip>' / 'sms-phone:<sha256(phone)>'。
const windows = new Map(); // key -> number[]（毫秒时间戳）

function allowWindow(key, limit, perMs) {
  const now = Date.now();
  const list = (windows.get(key) || []).filter((t) => now - t < perMs);
  if (list.length >= limit) return false;
  list.push(now);
  windows.set(key, list);
  if (windows.size > 2000) {
    // 防慢膨胀：过期的键顺手清掉（键基数是 IP/手机号，正常不会失控）
    for (const [k, v] of windows) {
      const live = v.filter((t) => now - t < perMs);
      if (live.length) windows.set(k, live);
      else windows.delete(k);
    }
  }
  return true;
}

function allowedBy(keys, limit, perMs) {
  for (const key of keys) {
    if (!allowWindow(key, limit, perMs)) return false;
  }
  return true;
}

/** 北京时间 YYYYMMDDHHmmss（原 Worker 用 Intl en-CA + Asia/Shanghai） */
function timestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${v.year}${v.month}${v.day}${v.hour}${v.minute}${v.second}`;
}

/** 上游约定的字符偏移编码（每个码位 +2） */
function encodeOffset(value) {
  return [...String(value)].map((c) => String.fromCharCode(c.charCodeAt(0) + 2)).join('');
}

function validatePhone(value) {
  const phone = String(value || '').trim();
  if (!/^1\d{10}$/.test(phone)) throw new Error('请输入正确的 11 位手机号');
  return phone;
}

function randomAndroidId() {
  const bytes = crypto.randomBytes(8);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function header(code, phone, requestTime = timestamp()) {
  return {
    code,
    timestamp: requestTime,
    broadAccount: '',
    broadToken: '',
    clientType: CLIENT_TYPE,
    shopId: '20002',
    source: '110003',
    sourcePassword: 'Sid98s',
    token: '',
    userLoginName: encodeOffset(phone),
  };
}

/** 图片验证码请求体（导出供离线测试逐字段断言） */
function buildValidationBody(phone, requestTime = timestamp()) {
  phone = validatePhone(phone);
  return {
    headerInfos: header('getValidationCode', phone, requestTime),
    content: { attach: 'test', fieldData: {} },
  };
}

/** 短信发送请求体 */
function buildSmsBody(phone, androidId, captcha, validationKey, requestTime = timestamp()) {
  phone = validatePhone(phone);
  captcha = String(captcha || '').trim();
  if (!/^[A-Za-z0-9]{4}$/.test(captcha)) throw new Error('请输入 4 位图片验证码');
  if (!/^[0-9a-f]{32}$/.test(validationKey)) throw new Error('图片验证码已失效，请刷新');
  return {
    headerInfos: header('getLoginRandomCode', phone, requestTime),
    content: {
      attach: 'test',
      fieldData: {
        payType: '',
        phoneNum: encodeOffset(phone),
        validationCode: captcha,
        imsi: '',
        salesProdId: '',
        key: validationKey,
        androidId: encodeOffset(androidId),
        scene: '55',
      },
    },
  };
}

/** RSAES-PKCS1-V1_5 加密（node-forge 的等价物，2048 位公钥单块上限 245 字节，
 *  cipherText 实测远小于它，不需要分块） */
function rsaEncryptLogin(value) {
  const encrypted = crypto.publicEncrypt(
    { key: LOGIN_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(value, 'utf8'),
  );
  return encrypted.toString('base64');
}

/** 短信登录请求体 */
function buildSmsLoginBody(phone, code, androidId, requestTime = timestamp()) {
  phone = validatePhone(phone);
  code = String(code || '').trim();
  if (!/^\d{6}$/.test(code)) throw new Error('请输入 6 位短信验证码');
  const cipherText = `${DEVICE_MODEL} ${SYSTEM_VERSION}.${androidId.slice(0, 12)}${phone}${requestTime}${code}0$$$0.`;
  return {
    headerInfos: header('userLoginNormal', phone, requestTime),
    content: {
      attach: 'test',
      fieldData: {
        loginType: '2',
        accountType: '',
        loginAuthCipherAsymmertric: rsaEncryptLogin(cipherText),
        deviceUid: '',
        phoneNum: encodeOffset(phone),
        isChinatelecom: '0',
        systemVersion: SYSTEM_VERSION,
        androidId: encodeOffset(androidId),
        loginAuthCipher: '',
        authentication: encodeOffset(code),
      },
    },
  };
}

/** 上游响应归一化（与 Worker resultInfo 同口径） */
function resultInfo(payload) {
  const data = payload && payload.responseData ? payload.responseData : {};
  return {
    code: String(data.resultCode != null ? data.resultCode : (payload && payload.code) != null ? payload.code : ''),
    message: String(data.resultDesc || (payload && payload.msg) || (payload && payload.headerInfos && payload.headerInfos.reason) || '电信接口未返回说明'),
    data: data.data && typeof data.data === 'object' ? data.data : null,
  };
}

function cookiePairs(res) {
  const values = res.headers['set-cookie'] || [];
  return values.map((v) => v.split(';', 1)[0]).filter((v) => v.includes('='));
}

function mergeCookies(current = [], incoming = []) {
  const jar = new Map();
  for (const item of [...current, ...incoming]) {
    const sep = item.indexOf('=');
    if (sep > 0) jar.set(item.slice(0, sep), item);
  }
  return [...jar.values()];
}

/** 出站 POST（JSON）。BASE 覆盖时 http/https 自动切换（仅测试用）。 */
function post(url, body, cookies = []) {
  return new Promise((resolve, reject) => {
    const raw = new URL(url);
    const target = BASE ? new URL(`${BASE}${raw.pathname}${raw.search}`) : raw;
    const client = target.protocol === 'http:' ? http : https;
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=UTF-8',
      'User-Agent': 'Xiaomi MIX 2S/11.0.0',
      'Content-Length': Buffer.byteLength(body),
    };
    if (cookies.length) headers.Cookie = cookies.join('; ');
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
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`电信接口 HTTP ${res.statusCode}`));
        }
        let payload;
        try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch (e) { return reject(new Error('电信接口返回格式错误')); }
        if (!payload || typeof payload !== 'object') return reject(new Error('电信接口返回格式错误'));
        resolve({ payload, cookies: mergeCookies(cookies, cookiePairs(res)) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('电信接口超时')));
    req.on('error', reject);
    req.end(body);
  });
}

/* ============ 流程状态（AES-GCM 加密 flow token） ============ */

function flowKey() {
  const secret = String(process.env.DUMATE_TELECOM_FLOW_SECRET || '');
  if (secret.length < 32) throw new Error('服务未配置 DUMATE_TELECOM_FLOW_SECRET');
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function b64urlToBytes(value) {
  const normalized = String(value).replaceAll('-', '+').replaceAll('_', '/');
  return Buffer.from(normalized + '='.repeat((4 - (normalized.length % 4)) % 4), 'base64');
}

/** 签发流程 token：AES-256-GCM（密钥 = SHA-256(FLOW_SECRET)，12 字节随机 IV） */
function sealFlow(state) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', flowKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
  return `${b64url(iv)}.${b64url(Buffer.concat([encrypted, cipher.getAuthTag()]))}`;
}

/** 解流程 token；过期/篡改/格式错一律同一句错误（不泄露内部细节） */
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
    throw new Error('登录会话已失效，请重新获取图片验证码');
  }
}

function phoneKey(phone) {
  return crypto.createHash('sha256').update(String(phone), 'utf8').digest('hex');
}

/* ============ 三步流程 ============ */

/** 第 1 步：图片验证码。返回 {ok, flow, image, expiresIn} */
async function captcha({ phone: rawPhone, ip }) {
  const phone = validatePhone(rawPhone);
  const actor = String(ip || 'local');
  if (!allowedBy([`captcha:${actor}`], CAPTCHA_PER_MIN, 60000)) {
    const err = new Error('获取图片验证码过于频繁，请稍后再试');
    err.statusCode = 429;
    throw err;
  }
  const androidId = randomAndroidId();
  const remote = await post(VALIDATION_URL, JSON.stringify(buildValidationBody(phone)));
  const result = resultInfo(remote.payload);
  if (result.code !== '0000' || !result.data || !result.data.key || !result.data.image) {
    const err = new Error(result.message);
    err.statusCode = 422;
    err.upstreamCode = result.code;
    throw err;
  }
  const flow = sealFlow({
    stage: 'captcha',
    phone,
    androidId,
    validationKey: result.data.key,
    cookies: remote.cookies,
    exp: Date.now() + FLOW_TTL_MS,
  });
  return {
    ok: true,
    flow,
    image: `data:image/jpeg;base64,${result.data.image}`,
    expiresIn: FLOW_TTL_MS / 1000,
  };
}

/** 第 2 步：校验图片验证码并发送短信。返回 {ok, flow, expiresIn} */
async function sendCode({ flow, captcha: captchaText, ip }) {
  const state = openFlow(flow);
  if (state.stage !== 'captcha') throw new Error('请重新获取图片验证码');
  const actor = String(ip || 'local');
  if (!allowedBy([`sms-ip:${actor}`, `sms-phone:${phoneKey(state.phone)}`], SMS_PER_MIN, 60000)) {
    const err = new Error('短信发送过于频繁，请稍后再试');
    err.statusCode = 429;
    throw err;
  }
  const remote = await post(
    SMS_URL,
    JSON.stringify(buildSmsBody(state.phone, state.androidId, captchaText, state.validationKey)),
    state.cookies,
  );
  const result = resultInfo(remote.payload);
  if (result.code !== '0000' || !result.data || !result.data.smsId) {
    const err = new Error(result.message);
    err.statusCode = 422;
    err.upstreamCode = result.code;
    throw err;
  }
  const next = sealFlow({
    ...state,
    stage: 'sms',
    smsId: result.data.smsId,
    cookies: remote.cookies,
    exp: Date.now() + FLOW_TTL_MS,
  });
  return { ok: true, flow: next, expiresIn: FLOW_TTL_MS / 1000 };
}

/** 第 3 步：短信验证码登录。返回 {ok, androidId} */
async function login({ flow, code, ip }) {
  const state = openFlow(flow);
  if (state.stage !== 'sms' || !state.smsId) throw new Error('尚未发送短信验证码');
  const remote = await post(
    LOGIN_URL,
    JSON.stringify(buildSmsLoginBody(state.phone, code, state.androidId)),
    state.cookies,
  );
  const result = resultInfo(remote.payload);
  const loginResult = result.data && result.data.loginSuccessResult;
  if (result.code !== '0000' || !loginResult) {
    const err = new Error(result.message);
    err.statusCode = 422;
    err.upstreamCode = result.code;
    throw err;
  }
  return { ok: true, message: '设备绑定成功', androidId: state.androidId };
}

module.exports = {
  captcha,
  sendCode,
  login,
  // 纯函数导出：离线测试逐字段断言（不触网）
  buildValidationBody,
  buildSmsBody,
  buildSmsLoginBody,
  sealFlow,
  openFlow,
  encodeOffset,
  validatePhone,
  timestamp,
  rsaEncryptLogin,
  mergeCookies,
  cookiePairs,
  resultInfo,
  // 测试覆盖出站地址
  BASE,
  // 常量（限流窗口与 TTL 供路由/文档引用）
  FLOW_TTL_MS,
  CAPTCHA_PER_MIN,
  SMS_PER_MIN,
};
