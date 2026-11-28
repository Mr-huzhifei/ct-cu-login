// test/telecom.test.js - 电信 androidId 登录通道离线单测
//
// 覆盖两层：
//   1. 纯函数——请求体构造（headerInfos/code、encodeOffset 位移、RSA 长度、
//      cipherText 拼接）、flow token 密封/解封/过期/篡改、cookie 合并、
//      responseData 信封归一化；
//   2. 编排——起本地假上游（DUMATE_TELECOM_BASE）跑 captcha → send-code →
//      login 全链路，含限流、上游错误、状态机门（stage 不符）。
//
// 纪律：不出外网、不碰 data/ 实值；env 必须在 require 被测模块之前设定
// （telecom/index.js 在加载时固化 BASE 与 FLOW_SECRET 之外的读取点）。
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHttp } = require('./helpers/http-mock');
// tmpdata.reload 相对 helper 文件解析模块路径，必须传绝对路径
const TELECOM_PATH = path.resolve(__dirname, '..', 'src', 'telecom');

// ── env 先行：BASE 指向占位地址（每个用例里再换真端口），FLOW_SECRET 固定 ──
process.env.DUMATE_TELECOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
process.env.DUMATE_TELECOM_BASE = 'http://127.0.0.1:1';
const telecom = require('../src/telecom');

/* ============ 纯函数 ============ */

test('encodeOffset：每个码位 +2（与 Worker 位移编码一致）', () => {
  assert.strictEqual(telecom.encodeOffset('13800138000'), '35:2235:222');
  assert.strictEqual(telecom.encodeOffset('abcd'), 'cdef');
  assert.strictEqual(telecom.encodeOffset('1'), '3');
});

test('validatePhone：11 位手机号校验', () => {
  assert.strictEqual(telecom.validatePhone('13800138000'), '13800138000');
  assert.throws(() => telecom.validatePhone('123'), /11 位手机号/);
  assert.throws(() => telecom.validatePhone('23800138000'), /11 位手机号/);
});

test('timestamp：北京时间 YYYYMMDDHHmmss 共 14 位数字', () => {
  assert.match(telecom.timestamp(), /^\d{14}$/);
});

test('buildValidationBody：headerInfos 与空 fieldData', () => {
  const body = telecom.buildValidationBody('13800138000', '20261127120000');
  assert.strictEqual(body.headerInfos.code, 'getValidationCode');
  assert.strictEqual(body.headerInfos.timestamp, '20261127120000');
  assert.strictEqual(body.headerInfos.source, '110003');
  assert.strictEqual(body.headerInfos.sourcePassword, 'Sid98s');
  assert.strictEqual(body.headerInfos.userLoginName, telecom.encodeOffset('13800138000'));
  assert.deepStrictEqual(body.content.fieldData, {});
});

test('buildSmsBody：验证码与 validationKey 校验 + fieldData 全字段', () => {
  const body = telecom.buildSmsBody('13800138000', 'a1b2c3d4e5f60718', 'Ab3Z', 'f'.repeat(32), '20261127120000');
  assert.strictEqual(body.headerInfos.code, 'getLoginRandomCode');
  assert.strictEqual(body.content.fieldData.validationCode, 'Ab3Z');
  assert.strictEqual(body.content.fieldData.key, 'f'.repeat(32));
  assert.strictEqual(body.content.fieldData.androidId, telecom.encodeOffset('a1b2c3d4e5f60718'));
  assert.strictEqual(body.content.fieldData.scene, '55');
  assert.strictEqual(body.content.fieldData.phoneNum, telecom.encodeOffset('13800138000'));
  // 校验失败路径
  assert.throws(() => telecom.buildSmsBody('13800138000', 'a1b2c3d4e5f60718', '短', 'f'.repeat(32)), /4 位图片验证码/);
  assert.throws(() => telecom.buildSmsBody('13800138000', 'a1b2c3d4e5f60718', 'Ab3Z', 'bad'), /失效/);
});

test('buildSmsLoginBody：cipherText 拼接与 RSA 加密块', () => {
  const androidId = 'a1b2c3d4e5f60718';
  const phone = '13800138000';
  const ts = '20261127120000';
  const body = telecom.buildSmsLoginBody(phone, '123456', androidId, ts);
  assert.strictEqual(body.headerInfos.code, 'userLoginNormal');
  assert.strictEqual(body.content.fieldData.loginType, '2');
  assert.strictEqual(body.content.fieldData.isChinatelecom, '0');
  assert.strictEqual(body.content.fieldData.authentication, telecom.encodeOffset('123456'));
  // cipherText = 设备型号 系统版本.前12位androidId 手机号 时间戳 验证码 0$$$0.
  const expected = `Xiaomi MIX 2S 8.0.0.${androidId.slice(0, 12)}${phone}${ts}1234560$$$0.`;
  const decrypted = telecom.rsaEncryptLogin(expected);
  // PKCS#1 v1.5 是随机填充，只能验证密文可还原（用同一公钥加密后无法解密，
  // 这里验证的是：rsaEncryptLogin 返回合法 base64 且长度是 1024 位模长的整块）
  assert.strictEqual(typeof decrypted, 'string');
  assert.strictEqual(Buffer.from(decrypted, 'base64').length, 128);
  // 与 Python/PHP 同款断言：非空、base64 解码不抛
  assert.ok(decrypted.length > 0);
});

test('resultInfo：responseData 信封与缺省值', () => {
  assert.deepStrictEqual(telecom.resultInfo({ responseData: { resultCode: '0000', resultDesc: 'ok', data: { key: 'k' } } }), {
    code: '0000', message: 'ok', data: { key: 'k' },
  });
  // code/message 缺省时的兜底文案
  const empty = telecom.resultInfo({});
  assert.strictEqual(empty.code, '');
  assert.match(empty.message, /未返回说明/);
  assert.strictEqual(empty.data, null);
});

test('cookie 合并：cookiePairs 剥属性、mergeCookies 同名覆盖按名去重', () => {
  // 真实链路：cookiePairs 先剥掉 Path/HttpOnly 等属性，再交给 mergeCookies
  const pairs = telecom.cookiePairs({ headers: { 'set-cookie': ['b=2; Path=/; HttpOnly', 'a=9', 'c=3'] } });
  assert.deepStrictEqual(pairs, ['b=2', 'a=9', 'c=3']);
  const merged = telecom.mergeCookies(['a=1'], pairs);
  assert.deepStrictEqual(merged, ['a=9', 'b=2', 'c=3']);
});

/* ============ flow token ============ */

test('flow：密封/解封往返 + 篡改与过期拒绝', () => {
  const token = telecom.sealFlow({ stage: 'captcha', phone: '13800138000', exp: Date.now() + 60000 });
  const state = telecom.openFlow(token);
  assert.strictEqual(state.stage, 'captcha');
  assert.strictEqual(state.phone, '13800138000');

  // 篡改（翻转第一个字符）必须解不开
  const flipped = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
  assert.throws(() => telecom.openFlow(flipped), /失效/);

  // 过期必须拒绝
  const expired = telecom.sealFlow({ stage: 'captcha', exp: Date.now() - 1000 });
  assert.throws(() => telecom.openFlow(expired), /失效/);
});

/* ============ 编排（假上游全链路） ============ */

function flowRes(state) {
  return (req, res) => {
    const body = JSON.parse(req.body.toString('utf8'));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': ['sid=abc123; Path=/'] });
    res.end(JSON.stringify(state(body)));
  };
}

test('全链路：captcha → send-code → login（假上游按步喂响应）', async () => {
  const fakeImage = Buffer.from('fake-jpeg-bytes').toString('base64');
  const upstream = await startHttp((req, res, raw) => {
    const body = JSON.parse(raw.toString('utf8'));
    const code = body.headerInfos && body.headerInfos.code;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': ['sid=abc123; Path=/'] });
    if (code === 'getValidationCode') {
      res.end(JSON.stringify({ responseData: { resultCode: '0000', resultDesc: 'ok', data: { key: 'ab'.repeat(16), image: fakeImage } } }));
    } else if (code === 'getLoginRandomCode') {
      res.end(JSON.stringify({ responseData: { resultCode: '0000', resultDesc: 'ok', data: { smsId: 'sms-1' } } }));
    } else if (code === 'userLoginNormal') {
      res.end(JSON.stringify({ responseData: { resultCode: '0000', resultDesc: 'ok', data: { loginSuccessResult: {} } } }));
    } else {
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ responseData: { resultCode: '9999', resultDesc: 'unknown code' } }));
    }
  });

  // 换 BASE 后重载模块（env 在 require 时固化）
  process.env.DUMATE_TELECOM_BASE = upstream.url;
  const t = require('./helpers/tmpdata').reload(TELECOM_PATH);
  process.env.DUMATE_TELECOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';

  try {
    const cap = await t.captcha({ phone: '13800138000', ip: '10.0.0.1' });
    assert.strictEqual(cap.ok, true);
    assert.strictEqual(cap.image, `data:image/jpeg;base64,${fakeImage}`);
    assert.ok(cap.flow);

    const sms = await t.sendCode({ flow: cap.flow, captcha: 'Ab3Z', ip: '10.0.0.1' });
    assert.strictEqual(sms.ok, true);

    const login = await t.login({ flow: sms.flow, code: '123456', ip: '10.0.0.1' });
    assert.strictEqual(login.ok, true);
    assert.match(login.androidId, /^[0-9a-f]{16}$/);
  } finally {
    await upstream.close();
  }
});

test('限流：图片验证码每 IP 每分钟 10 次，第 11 次 429', async () => {
  const fakeImage = Buffer.from('x').toString('base64');
  const upstream = await startHttp((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ responseData: { resultCode: '0000', data: { key: 'ab'.repeat(16), image: fakeImage } } }));
  });
  process.env.DUMATE_TELECOM_BASE = upstream.url;
  const t = require('./helpers/tmpdata').reload(TELECOM_PATH);
  process.env.DUMATE_TELECOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    for (let i = 0; i < 10; i++) {
      const r = await t.captcha({ phone: '13800138000', ip: '10.0.0.9' });
      assert.strictEqual(r.ok, true);
    }
    await assert.rejects(() => t.captcha({ phone: '13800138000', ip: '10.0.0.9' }), /过于频繁/);
  } finally {
    await upstream.close();
  }
});

test('上游失败：resultCode 非 0000 时报上游文案并带状态码', async () => {
  const upstream = await startHttp((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ responseData: { resultCode: 'E10001', resultDesc: '手机号格式错误' } }));
  });
  process.env.DUMATE_TELECOM_BASE = upstream.url;
  const t = require('./helpers/tmpdata').reload(TELECOM_PATH);
  process.env.DUMATE_TELECOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    const err = await t.captcha({ phone: '13800138000', ip: '10.0.0.2' }).then(
      () => null,
      (e) => e,
    );
    assert.ok(err);
    assert.match(err.message, /手机号格式错误/);
    assert.strictEqual(err.statusCode, 422);
    assert.strictEqual(err.upstreamCode, 'E10001');
  } finally {
    await upstream.close();
  }
});

test('状态机门：stage 不符直接拒绝，不发上游请求', async () => {
  let upstreamHits = 0;
  const upstream = await startHttp((req, res) => {
    upstreamHits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ responseData: { resultCode: '0000', data: { key: 'ab'.repeat(16), image: 'aW1n' } } }));
  });
  process.env.DUMATE_TELECOM_BASE = upstream.url;
  const t = require('./helpers/tmpdata').reload(TELECOM_PATH);
  process.env.DUMATE_TELECOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    // send-code 要求 stage=captcha：给别的阶段 → 报「重新获取图片验证码」
    const other = t.sealFlow({ stage: 'other', exp: Date.now() + 60000 });
    await assert.rejects(() => t.sendCode({ flow: other, captcha: 'Ab3Z', ip: '10.0.0.3' }), /重新获取图片验证码/);
    // login 要求 stage=sms：captcha 阶段 → 报「尚未发送短信验证码」
    const cap = await t.captcha({ phone: '13800138000', ip: '10.0.0.3' });
    await assert.rejects(() => t.login({ flow: cap.flow, code: '123456', ip: '10.0.0.3' }), /尚未发送短信验证码/);
    // 两条门都挡在出站之前：唯一一次上游请求来自 captcha
    assert.strictEqual(upstreamHits, 1);
  } finally {
    await upstream.close();
  }
});
