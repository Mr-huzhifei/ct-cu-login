# test/ — 自动化单元测试

使用 Node.js >= 18 内置 `node:test` + `node:assert`，零第三方依赖，全程离线运行（不连外网、不读写 `data/` 真实目录）。

## 运行方式

```bash
# 运行全部 75 项单测（test/*.test.js + test/unit/*.test.js）
npm test

# 单独运行某个测试文件
node --test test/telecom.test.js
node --test test/unicom.test.js
node --test test/unit/admin-users.test.js
```

## 测试文件列表

| 文件 | 覆盖范围 |
|---|---|
| `test/telecom.test.js` | 电信三步流程、码位 `+2` 偏移、RSA 加密、AES-GCM flow token、频控限流 |
| `test/unicom.test.js` | 联通短信发送、腾讯防水墙验证重发、RSA-1024 加密、设备 ID 跨步保持 |
| `test/unit/admin-users.test.js` | 管理端账户初始化、scrypt 密码校验、会话吊销、审计日志读写与清空 |
| `test/unit/service-identity.test.js` | `/api/admin/healthz` 进程身份响应 |
| `test/cors.test.js` | CORS 白名单与默认 fail-closed 行为 |
| `test/filelock.test.js` | 跨进程文件锁、孤儿锁回收与原子 `rename` |
| `test/fileperm.test.js` | 数据目录与文件权限加固 |
| `test/jsonl.test.js` / `test/unit/jsonl-atomic-append.test.js` | JSONL 16MB 自动轮转与高并发原子追加 |
| `test/offthread.test.js` | Worker 线程异步计算通道与空闲自回收 |
| `test/helpers/` | 测试夹具（`http-mock.js` 本地假上游、`tmpdata.js` 临时目录与模块重载） |
