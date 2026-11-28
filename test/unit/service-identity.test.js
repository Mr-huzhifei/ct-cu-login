// test/unit/service-identity.test.js - 进程身份
const { test } = require('node:test');
const assert = require('node:assert');
const si = require('../../src/service-identity');

test('identity：service 恒 dumate2api，role 按入口', () => {
  const prev = process.env.DUMATE_ROLE;
  delete process.env.DUMATE_ROLE;
  try {
    assert.deepEqual(si.identity('admin'), { service: 'dumate2api', role: 'admin' });
    assert.deepEqual(si.identity(), { service: 'dumate2api', role: 'admin' });
  } finally {
    if (prev !== undefined) process.env.DUMATE_ROLE = prev;
  }
});

test('identity：DUMATE_ROLE 环境变量可覆盖默认角色', () => {
  const prev = process.env.DUMATE_ROLE;
  process.env.DUMATE_ROLE = 'admin-custom';
  try {
    assert.equal(si.identity('admin').role, 'admin-custom');
  } finally {
    if (prev === undefined) delete process.env.DUMATE_ROLE;
    else process.env.DUMATE_ROLE = prev;
  }
});
