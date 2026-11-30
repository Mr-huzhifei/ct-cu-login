# CLAUDE.md

## 1. 项目概览

**飞星阁控制台**——轻量级运营商登录凭证获取工具。后端零第三方依赖（仅使用 Node.js >= 18 内置模块），前端基于 Vue 3 + Ant Design Vue 4 + Vite。

全站僅运行一个服务进程（默认监听 `127.0.0.1:9112`），包含三个功能页面：

| 页面 | 路由 | 功能说明 | 输出产物 |
|---|---|---|---|
| **电信登录** | `#/telecom` | 图形验证码 → 短信验证码（60s 冷却）→ 绑定虚拟设备；支持页面内存多账号暂存与 `&` 拼接 | `androidId`（16 位 hex）或 `手机号#密码#androidId` |
| **联通登录** | `#/unicom` | 短信登录（自动衔接腾讯防水墙滑块）→ 获取凭证；支持页面内存多账号暂存与 `&` 拼接 | 完整 5 段 `手机号#验证码#token_online#ecs_token#appid` 或精简 2 段 `token_online#appid` |
| **账户管理** | `#/users` | 管理端多账户增删改、角色切换（`admin` / `viewer`）、审计日志查询与一键清空 | — |

---

## 2. 目录结构

```text
├── Dockerfile                  # 生产镜像（优先直接复用 web/dist，秒级构建）
├── docker-compose.yml          # 容器编排（宿主机仅绑 127.0.0.1:9112 供宝塔反代）
├── start.bat                   # Windows 电脑端双击直接运行并打开浏览器（纯 ASCII）
├── launcher/
│   ├── dumate2api-tray.ps1     # Windows 托盘控制台（必须保持 UTF-8 带 BOM）
│   └── dumate2api-tray.vbs     # Windows 无黑框托盘启动入口
├── scripts/
│   └── gen-secrets.js          # 手工生成/复用 data/local-secrets.ps1
├── src/
│   ├── admin/
│   │   ├── server.js           # 后端唯一入口（端口 9112，自动加载/生成通道密钥）
│   │   ├── router.js           # /api/admin/* 路由分发与鉴权
│   │   ├── auth.js             # scrypt 密码哈希、HMAC 会话、登录限流、审计读写与清空
│   │   ├── store.js            # data/ 下 JSON / JSONL 原子读写与清空
│   │   ├── iputil.js           # 客户端 IP 提取（支持 DUMATE_TRUST_PROXY=1 反代透传）
│   │   └── routes/
│   │       ├── auth.js         # /api/admin/auth/*（登录/登出/账户管理/审计查询与清空）
│   │       ├── telecom.js      # /api/admin/telecom/*（captcha / send-code / login / status）
│   │       └── unicom.js       # /api/admin/unicom/*（send-code / validate / login / status）
│   ├── telecom/index.js        # 电信协议实现（码位+2 偏移、RSA、AES-256-GCM flow token、滑动窗口限流）
│   ├── unicom/index.js         # 联通协议实现（RSA-1024、腾讯验证码校验、AES-256-GCM flow token）
│   ├── cors.js                 # CORS 白名单（默认 fail-closed）
│   ├── filelock.js             # 跨进程文件锁与原子 rename
│   ├── fileperm.js             # 数据目录与文件权限收紧
│   ├── jsonl.js                # JSONL 16MB 轮转与原子追加
│   ├── offthread.js            # Worker 线程调度（scrypt 异步计算，防阻塞事件循环）
│   ├── scrypt-task.js          # Worker 侧 scrypt 实现
│   └── service-identity.js     # /api/admin/healthz 身份响应
├── web/                        # 前端工程（Vue 3 + Ant Design Vue 4 + Tailwind）
│   ├── vite.config.ts          # 开发代理 (/api -> 127.0.0.1:9112) 与 vendor/antd 分包配置
│   └── src/
│       ├── views/              # LoginView / TelecomLoginView / UnicomLoginView / UsersView
│       ├── layouts/            # MainLayout.vue
│       ├── router/index.ts     # 路由表（默认跳 #/telecom）
│       ├── api/                # client.ts / telecom.ts / unicom.ts
│       ├── stores/             # auth.ts
│       ├── utils/              # clipboard.ts（HTTPS 与局域网 HTTP 双环境剪贴板兼容）
│       ├── components/         # AppLogo.vue / PageHeader.vue
│       └── style.css           # 全局主题变量（--lab-*）与 .carrier-* 公共组件样式
└── test/                       # Node 内置 node:test 离线自动化测试（77 项）
```

---

## 3. 快速启动与部署

### A. Linux / 宝塔面板 Docker 部署（推荐生产使用）

容器在宿主机仅监听 `127.0.0.1:9112`，专门配合宝塔面板 Nginx 反向代理（通道密钥首次启动自动生成并持久化到 `./data/local-secrets.ps1`）：

```bash
# 构建并启动容器：
docker compose up -d --build

# 重置管理员（huzf）密码：
docker exec carrier-admin node src/admin/server.js --reset-admin --password=<新密码> --exit

# 查看运行日志 / 重启 / 停止：
docker logs -f carrier-admin
docker compose restart
docker compose down
```

**宝塔面板反代设置**：
1. **网站** → **添加站点**（填写域名，PHP 选「纯静态」）。
2. **站点设置** → **反向代理** → **添加反向代理**：
   - 目标 URL：`http://127.0.0.1:9112`
   - 发送域名：`$host`

### B. Windows 本地运行与开发

```bash
# 方式 1：直接双击根目录下的 start.bat（自动启动 9112 并打开浏览器）
start.bat

# 方式 2：双击托盘启动器（无黑框后台运行，右下角托盘图标可打开页面或退出）
launcher/dumate2api-tray.vbs

# 方式 3：命令行直接启动（首次启动自动生成并加载 data/local-secrets.ps1 密钥）
npm start

# 重置管理员（huzf）密码（至少 6 位）：
node src/admin/server.js --reset-admin --password=<新密码> --exit

# 前端热更新开发（http://localhost:5173）：
cd web && npm run dev

# 前端生产打包（输出到 web/dist）：
cd web && npm run build

# 运行全量离线单测：
npm test
```

---

## 4. 关键环境变量

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `DUMATE_ADMIN_PORT` | `9112` | 服务监听端口 |
| `DUMATE_ADMIN_HOST` | `127.0.0.1` | 监听地址（Docker 容器内设为 `0.0.0.0`，宿主机映射绑 `127.0.0.1:9112`） |
| `DUMATE_ADMIN_DATA` | `<repo>/data` | 运行时数据目录（账户、会话密钥、审计日志、自动生成的通道密钥） |
| `DUMATE_TELECOM_FLOW_SECRET` | 自动生成 | 电信 flow token 加密密钥（≥32 字符；未设时自动读写 `data/local-secrets.ps1`） |
| `DUMATE_UNICOM_FLOW_SECRET` | 自动生成 | 联通 flow token 加密密钥（≥32 字符；未设时自动读写 `data/local-secrets.ps1`） |
| `DUMATE_TRUST_PROXY` | 未设 | 设为 `1` 时信任反代 `X-Forwarded-For` / `X-Real-IP`（Docker 部署已默认开启） |
| `DUMATE_ADMIN_SECURE_COOKIE` | `0` | 设为 `1` 时会话 Cookie 附加 `Secure` 属性（仅全站 HTTPS 时开启） |
| `DUMATE_ADMIN_LOGIN_RATE` | `20` | 单 IP 每分钟最大登录尝试次数 |
| `DUMATE_CORS_ORIGINS` | 未设 | 可选跨域白名单（逗号分隔，默认同源无需配置） |
| `DUMATE_TELECOM_BASE` / `DUMATE_UNICOM_BASE` | 未设 | **仅单测使用**：覆盖运营商上游地址指向本地 mock，生产严禁设置 |

---

## 5. 开发约定与注意事项

1. **隐私与无状态纪律**：电信/联通登录流程状态全部经 AES-256-GCM 封装在前端携带的 `flow` token（10 分钟有效）中，服务端**绝不落盘、不写日志**；前端多账号暂存列表也仅保存在当前页面内存中，刷新即焚。
2. **协议编码不可改动**：
   - 电信接口依赖 `encodeOffset`（每个字符码位 `+2`）与 2048 位 RSA，改动即报 `422`。
   - 联通接口依赖 1024 位 RSA PKCS#1 v1.5（手机号与验证码无需分块）。
3. **前后端生效机制**：
   - 改后端 `src/` 代码后**必须重启进程**（Node 启动时一次性 `require`）。
   - 改前端 `web/src/` 代码后需执行 `cd web && npm run build` 更新 `web/dist`（服务端每次请求实时读取 `web/dist`，无需重启后端）。
4. **Windows 脚本编码**：`launcher/dumate2api-tray.ps1` 必须保持 **UTF-8 带 BOM**，否则 PowerShell 5.1 会按 ANSI 解码导致中文乱码报错。
