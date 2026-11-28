// src/admin/server.js - 管理系统入口：管理 API + 静态前端托管
//
// 独立进程、监听默认端口 9112，提供运营商登录通道（电信 / 联通）与账户管理 API，
// 同时托管 web/dist 前端静态资源。
const http = require('http');
const fs = require('fs');
const path = require('path');

const router = require('./router');
const auth = require('./auth');
const cors = require('../cors');
const { ensureDir } = require('./store');
const { routes: authRoutes } = require('./routes/auth');
const { routes: telecomRoutes } = require('./routes/telecom');
const { routes: unicomRoutes } = require('./routes/unicom');

const PORT = parseInt(process.env.DUMATE_ADMIN_PORT || '9112', 10);
const HOST = process.env.DUMATE_ADMIN_HOST || '127.0.0.1';
const DIST = path.resolve(__dirname, '..', '..', 'web', 'dist');
const PREFIX = '/api/admin';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.map': 'application/json; charset=utf-8',
};

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

function serveStatic(req, res, urlPath) {
  // 去掉查询串，规范化成 dist 内的相对路径；若越界则回退 index.html。
  // decodeURIComponent 对非法百分号转义会抛 URIError，而本函数由
  // http.createServer 回调直接调用、不在 router.handle 的 catch 之内——
  // 未捕获异常会直接结束进程，且触发条件是未认证的（`/%ZZ` 即可）。
  let clean;
  try {
    clean = decodeURIComponent(urlPath.split('?')[0]);
  } catch (e) {
    return sendFile(req, res, path.join(DIST, 'index.html'));
  }
  const rel = clean.replace(/^\/+/, '');
  const target = path.resolve(DIST, rel);
  const inside = target === DIST || target.startsWith(DIST + path.sep);
  const candidate = inside && rel ? target : path.join(DIST, 'index.html');

  fs.stat(candidate, (err, st) => {
    if (err || !st.isFile()) {
      return sendFile(req, res, path.join(DIST, 'index.html'));
    }
    return sendFile(req, res, candidate);
  });
}

function sendFile(req, res, file) {
  const ext = path.extname(file).toLowerCase();
  const isEntry = ext === '.html';
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('not found');
    }
    // 静态资源的缓存策略分两类：
    //   index.html      必须 no-cache —— 它是入口清单，写死了本次构建的 chunk hash。
    //   带 hash 的资源  immutable 长缓存 —— 内容变文件名就变，缓存越久越好。
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
    };
    if (isEntry) {
      const etag = `"${require('crypto').createHash('sha1').update(buf).digest('hex').slice(0, 16)}"`;
      headers['ETag'] = etag;
      headers['Cache-Control'] = 'no-cache';
      if (String((req && req.headers && req.headers['if-none-match']) || '') === etag) {
        res.writeHead(304, headers);
        return res.end();
      }
    } else {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }
    res.writeHead(200, headers);
    res.end(buf);
  });
}

function sendJSON(res, status, data, extraHeaders) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    ...(res._cors || {}),
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

router.mount(PREFIX + '/auth', authRoutes.map((r) => ({ ...r, path: r.path.replace(/^\/auth/, '') })));
router.mount(PREFIX + '/telecom', telecomRoutes);
router.mount(PREFIX + '/unicom', unicomRoutes);

const server = http.createServer((req, res) => {
  try {
    handleRequest(req, res);
  } catch (err) {
    log('request error:', err.message);
    if (!res.headersSent) sendJSON(res, 500, { error: 'internal_error' });
    else res.end();
  }
});

function handleRequest(req, res) {
  res._cors = cors.headersFor(req);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      ...res._cors,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    return res.end();
  }

  const url = req.url.split('?')[0];

  if (url === PREFIX + '/healthz') {
    const identity = require('../service-identity').identity('admin');
    return sendJSON(res, 200, {
      status: 'ok',
      service: identity.service,
      role: identity.role,
    }, { 'X-Service': identity.service });
  }

  if (url.startsWith(PREFIX + '/')) {
    return router.handle(req, res, url).catch((err) => {
      log('route error:', err.message);
      if (!res.headersSent) sendJSON(res, 500, { error: 'internal_error' });
      else res.end();
    });
  }

  return serveStatic(req, res, url);
}

function ensureCarrierSecrets() {
  const names = ['DUMATE_TELECOM_FLOW_SECRET', 'DUMATE_UNICOM_FLOW_SECRET'];
  if (names.every((n) => String(process.env[n] || '').length >= 32)) return;

  const secretFile = path.join(ensureDir(), 'local-secrets.ps1');
  const existing = {};
  if (fs.existsSync(secretFile)) {
    try {
      for (const line of fs.readFileSync(secretFile, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*\$env:(DUMATE_(?:TELECOM|UNICOM)_FLOW_SECRET)\s*=\s*"(.*)"\s*$/);
        if (m && m[2].length >= 32) existing[m[1]] = m[2];
      }
    } catch (e) { /* 忽略读取异常，走自动生成 */ }
  }

  let changed = false;
  const crypto = require('crypto');
  for (const name of names) {
    if (String(process.env[name] || '').length >= 32) {
      existing[name] = process.env[name];
    } else if (existing[name]) {
      process.env[name] = existing[name];
    } else {
      const generated = crypto.randomBytes(32).toString('base64');
      existing[name] = generated;
      process.env[name] = generated;
      changed = true;
    }
  }

  if (changed || !fs.existsSync(secretFile)) {
    try {
      const body = [
        '# dumate2api local secrets (auto-generated, do NOT commit).',
        ...names.map((n) => `$env:${n} = "${existing[n]}"`),
        '',
      ].join('\n');
      fs.writeFileSync(secretFile, body, { encoding: 'utf8', mode: 0o600 });
    } catch (e) { /* 只读挂载时仅活在进程内存 */ }
  }
}

function start() {
  ensureDir();
  ensureCarrierSecrets();
  log('admin server starting...');

  if (process.argv.includes('--reset-admin')) {
    const arg = process.argv.find((a) => a.startsWith('--password='));
    const plain = arg ? arg.slice('--password='.length) : null;
    if (plain !== null && plain.length < 6) {
      log('  ✗ 密码至少 6 位，未做修改');
      process.exit(1);
    }
    const pwd = auth.resetAdminPassword(plain);
    log('');
    log('  管理员密码已重设');
    log('    用户名: huzf');
    log(`    密码:   ${pwd}`);
    log('  旧会话已全部失效。');
    log('');
    if (process.argv.includes('--exit')) {
      process.exit(0);
    }
  } else {
    const { created } = auth.bootstrapUsers();
    if (created) {
      log('');
      log('  初始管理员已创建');
      log('    用户名: huzf');
      log(`    密码:   ${created}`);
      log('  请登录后立即修改，此密码不会再显示。');
      log('');
    }
  }

  server.listen(PORT, HOST, () => {
    log(`✓ admin listening on http://${HOST}:${PORT}`);
    if (!fs.existsSync(path.join(DIST, 'index.html'))) {
      log('⚠ web/dist/index.html missing — run `cd web && npm run build` to serve the UI');
    }
  });
}

start();

module.exports = { server };
