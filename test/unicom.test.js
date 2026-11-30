// test/unicom.test.js - 联通短信登录通道离线单测
//
// 覆盖两层：
//   1. 纯函数——RSA 块长（1024 位 PKCS#1 v1.5 → 128 字节密文）、appid
//      规则（空/短 → DEFAULT_APPID，>20 → 传入值）、UA 拼接、flow token
//      密封/解封/篡改、时间戳格式；
//   2. 编排——起本地假上游（DUMATE_UNICOM_BASE）跑 send-code → need_captcha
//      → validate → 重发 → login 全链路，含 success 分支与失败透传。
//
// 纪律：不出外网、不碰 data/ 实值；env 在 require 被测模块之前设定。
const test = require('node:test');
const assert = require('node:assert');
const { startHttp } = require('./helpers/http-mock');
const path = require('path');
// tmpdata.reload 相对 helper 文件解析模块路径，必须传绝对路径
const UNICOM_PATH = path.resolve(__dirname, '..', 'src', 'unicom');

process.env.DUMATE_UNICOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
process.env.DUMATE_UNICOM_BASE = 'http://127.0.0.1:1';
const unicom = require('../src/unicom');

/* ============ 纯函数 ============ */

test('rsa：1024 位 PKCS#1 v1.5 密文恒为 128 字节 base64', () => {
  const enc = unicom.rsa('13800138000');
  assert.strictEqual(Buffer.from(enc, 'base64').length, 128);
  assert.strictEqual(unicom.rsa('123456') !== unicom.rsa('123456'), true, '随机填充，两次加密不同');
});

test('pickAppid：空/短值回落 DEFAULT_APPID，长值放行', () => {
  assert.strictEqual(unicom.pickAppid(''), unicom.DEFAULT_APPID);
  assert.strictEqual(unicom.pickAppid('short'), unicom.DEFAULT_APPID);
  const custom = 'c'.repeat(64);
  assert.strictEqual(unicom.pickAppid(custom), custom);
});

test('uaOf：含手机号与设备型号', () => {
  const ua = unicom.uaOf('13800138000');
  assert.ok(ua.includes('unicom{version:android@11.0800,desmobile:13800138000}'));
  assert.ok(ua.includes('M2007J3SC'));
});

test('randomDeviceId：32 位十六进制', () => {
  assert.match(unicom.randomDeviceId(), /^[0-9a-f]{32}$/);
});

test('timestamp：北京时间 YYYYMMDDHHmmss', () => {
  assert.match(unicom.timestamp(), /^\d{14}$/);
});

test('flow：密封/解封往返 + 篡改拒绝', () => {
  const token = unicom.sealFlow({ deviceId: unicom.randomDeviceId(), phone: '13800138000', exp: Date.now() + 60000 });
  const state = unicom.openFlow(token);
  assert.strictEqual(state.phone, '13800138000');
  const flipped = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
  assert.throws(() => unicom.openFlow(flipped), /失效/);
  const expired = unicom.sealFlow({ exp: Date.now() - 1000 });
  assert.throws(() => unicom.openFlow(expired), /失效/);
});

/* ============ 编排（假上游全链路） ============ */

test('全链路：send-code 触发 need_captcha → validate → 重发成功 → login 成功', async () => {
  const requests = [];
  const upstream = await startHttp((req, res, raw) => {
    const body = raw.toString('utf8');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const isForm = req.headers['content-type'] && String(req.headers['content-type']).includes('form-urlencoded');
    const fields = isForm
      ? Object.fromEntries(body.split('&').map((p) => p.split('=').map(decodeURIComponent)))
      : JSON.parse(body);
    requests.push({ path: req.url, body, fields });
    if (req.url.includes('sendRadomNum')) {
      const mobile = fields.mobile;
      // 第一次无 resultToken → 要验证码；第二次带 resultToken → 成功
      res.end(JSON.stringify(fields.resultToken
        ? { code: '0000', desc: 'ok' }
        : { code: 'ECS99998', dsc: '需要安全验证 ECS99998', mobile }));
    } else if (req.url.includes('validateTencentCaptcha')) {
      res.end(JSON.stringify({ code: '0000', msg: 'ok', data: { resultToken: 'rt-123' } }));
    } else if (req.url.includes('radomLogin')) {
      res.end(JSON.stringify({ code: '0000', desc: 'ok', token_online: 'tok-on', ecs_token: 'ecs-tok' }));
    } else {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{}');
    }
  });
  process.env.DUMATE_UNICOM_BASE = upstream.url;
  const u = require('./helpers/tmpdata').reload(UNICOM_PATH);
  process.env.DUMATE_UNICOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';

  try {
    const first = await u.sendCode({ phone: '13800138000', appid: 'x'.repeat(64), flow: '' });
    assert.strictEqual(first.status, 'need_captcha');
    assert.ok(first.mobile, 'need_captcha 必须带回 mobile 十六进制串');
    assert.ok(first.flow);
    await assert.rejects(
      () => u.sendCode({ phone: '13900139000', appid: 'y'.repeat(64), flow: first.flow }),
      /手机号不匹配/,
    );

    const v = await u.validateCaptcha({
      flow: first.flow,
      ticket: 'ticket-1',
      randstr: 'rand-1',
      mobileHex: first.mobile,
      phone: '13800138000',
      // flow 已锁定 appid；校验阶段传入其它值不能切换该流程。
      appid: 'y'.repeat(64),
    });
    assert.strictEqual(v.status, 'success');
    assert.strictEqual(v.resultToken, 'rt-123');

    const resend = await u.sendCode({
      phone: '13800138000',
      // 客户端传入新 appid 时仍必须沿用该 flow 中首次发送时固定的值。
      appid: 'y'.repeat(64),
      flow: v.flow,
      resultToken: v.resultToken,
    });
    assert.strictEqual(resend.status, 'success');

    await assert.rejects(
      () => u.login({ phone: '13900139000', code: '123456', appid: 'x'.repeat(64), flow: resend.flow }),
      /手机号不匹配/,
    );

    const login = await u.login({
      phone: '13800138000',
      code: '123456',
      appid: 'z'.repeat(64),
      flow: resend.flow,
    });
    assert.strictEqual(login.status, 'success');
    assert.strictEqual(login.full, '13800138000#123456#tok-on#ecs-tok#' + 'x'.repeat(64));
    assert.strictEqual(requests.filter((r) => r.path.includes('radomLogin'))[0].fields.appId, 'x'.repeat(64));
    assert.strictEqual(requests.filter((r) => r.path.includes('sendRadomNum'))[1].fields.appId, 'x'.repeat(64));
  } finally {
    await upstream.close();
  }
});

test('发送直接成功：不触发验证码链路', async () => {
  const upstream = await startHttp((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: '0000', desc: 'ok' }));
  });
  process.env.DUMATE_UNICOM_BASE = upstream.url;
  const u = require('./helpers/tmpdata').reload(UNICOM_PATH);
  process.env.DUMATE_UNICOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    const r = await u.sendCode({ phone: '13800138000', appid: '', flow: '' });
    assert.strictEqual(r.status, 'success');
    assert.ok(r.flow);
  } finally {
    await upstream.close();
  }
});

test('登录失败：透传上游 desc 与 code', async () => {
  const upstream = await startHttp((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 'E10001', desc: '验证码错误' }));
  });
  process.env.DUMATE_UNICOM_BASE = upstream.url;
  const u = require('./helpers/tmpdata').reload(UNICOM_PATH);
  process.env.DUMATE_UNICOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    const r = await u.login({ phone: '13800138000', code: '000000', appid: '', flow: '' });
    assert.strictEqual(r.status, 'fail');
    assert.match(r.msg, /验证码错误/);
    assert.match(r.msg, /E10001/);
  } finally {
    await upstream.close();
  }
});

test('设备 id 跨步保持：同一流程内 deviceId 不变', async () => {
  const seen = [];
  const upstream = await startHttp((req, res, raw) => {
    const body = raw.toString('utf8');
    const fields = Object.fromEntries(body.split('&').map((p) => p.split('=').map(decodeURIComponent)));
    seen.push(fields.deviceId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: '0000', desc: 'ok' }));
  });
  process.env.DUMATE_UNICOM_BASE = upstream.url;
  const u = require('./helpers/tmpdata').reload(UNICOM_PATH);
  process.env.DUMATE_UNICOM_FLOW_SECRET = 'test-secret-32-chars-minimum-0000';
  try {
    const send = await u.sendCode({ phone: '13800138000', appid: '', flow: '' });
    await u.login({ phone: '13800138000', code: '123456', appid: '', flow: send.flow });
    assert.strictEqual(seen.length, 2);
    assert.strictEqual(seen[0], seen[1]);
  } finally {
    await upstream.close();
  }
});
