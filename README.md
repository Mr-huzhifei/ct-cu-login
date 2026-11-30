# 飞星阁控制台（ct-cu-login）

飞星阁是一个自托管的运营商登录控制台，支持中国电信设备绑定、中国联通短信登录和控制台账户管理。后端只使用 Node.js 内置模块，前端基于 Vue 3、Ant Design Vue 和 Vite。默认只监听本机 `127.0.0.1:9112`。

> 只用于你有权操作的账户。手机号、短信验证码、服务密码和登录凭证都属于敏感信息，不要发到 GitHub Issue、聊天群或公开截图里。

## 功能一览

| 页面 | 路由 | 能做什么 |
| --- | --- | --- |
| 电信登录 | `#/telecom` | 获取图形验证码、发送短信验证码并绑定设备。结果可复制为 16 位十六进制 `androidId`，也可按 `手机号#密码#androidId` 格式复制。可选服务密码只用于浏览器内拼接，不上传后端。 |
| 联通登录 | `#/unicom` | 发送短信验证码；运营商要求时，在页面内完成腾讯滑块验证。结果支持完整格式 `手机号#验证码#token_online#ecs_token#appid` 和精简格式 `token_online#appid`。 |
| 账户管理 | `#/users` | 新建或删除控制台账户、修改密码及角色，以及筛选、清空审计日志。`admin` 可使用控制台；`viewer` 是受限角色，当前界面不提供其可用的管理页面。 |

电信和联通页面均支持把多个结果暂存在当前页面，并用 `&` 拼接复制。暂存不写入后端或浏览器持久存储，刷新页面就会清空。

## 快速开始：Windows

1. 安装 [Node.js](https://nodejs.org/)（后端最低要求 18，推荐仍受支持的 LTS 版本），确认 `node --version` 能正常执行。
2. 从 [GitHub 仓库](https://github.com/Mr-huzhifei/ct-cu-login) 下载 ZIP 并解压，或者运行：

   ```powershell
   git clone https://github.com/Mr-huzhifei/ct-cu-login.git
   cd ct-cu-login
   ```

3. 双击根目录的 **`start.bat`**。服务就绪后会打开 <http://127.0.0.1:9112>。想在后台运行，可双击 `launcher/dumate2api-tray.vbs`，再从系统托盘打开或退出控制台。

也可以在项目根目录执行 `npm start`，方便直接查看启动日志；按 `Ctrl+C` 停止。仓库已带 `web/dist`，直接运行不需要安装前端依赖。

**首次登录：**管理员用户名是 `huzf`，初始密码只在首次创建账户时输出。用 `start.bat` 或 `npm start` 启动时看终端；使用托盘启动器时看 `data/launcher-9112.log`；Docker 部署则看容器日志。建议登录后在「账户管理」修改初始密码。已有账户时，重启不会重新生成密码。

## Docker 部署：Linux / 宝塔

需要 Docker 和 Docker Compose v2。拉取仓库后在项目根目录执行：

```bash
git clone https://github.com/Mr-huzhifei/ct-cu-login.git
cd ct-cu-login
docker compose up -d --build
docker compose logs --tail=100 carrier-admin
```

默认复用仓库里的 `web/dist`。容器内监听 `0.0.0.0:9112`，但宿主机只映射到 `127.0.0.1:9112`；从服务器本机或服务器上的反向代理访问。运行数据通过 `./data:/app/data` 保留，容器重建不会清空宿主机的 `./data`。

```bash
# 在服务器本机确认后端已启动
curl -fsS http://127.0.0.1:9112/api/admin/healthz

# Git 克隆部署后更新代码和镜像
git pull --ff-only
docker compose up -d --build

# 查看服务或停止容器
docker compose ps
docker compose down
```

### 宝塔 / Nginx 反向代理

1. 宝塔 → 网站 → 添加站点，绑定域名，站点类型可选纯静态。
2. 站点设置 → 反向代理，目标填 `http://127.0.0.1:9112`，发送域名填 `$host`。代理整个站点，不仅是 `/api`，否则页面和 API 可能不在同一来源。
3. Compose 默认启用 `DUMATE_TRUST_PROXY=1`。由这一层可信反代覆盖客户端提供的来源 IP 头，避免限流使用未经验证的地址。单层 Nginx 可在代理位置设置：

   ```nginx
   proxy_set_header X-Forwarded-For $remote_addr;
   proxy_set_header X-Real-IP $remote_addr;
   ```

4. 启用站点 HTTPS。确认只经 HTTPS 使用后，在 Compose 的服务 `environment` 中加 `DUMATE_ADMIN_SECURE_COOKIE: "1"`，执行 `docker compose up -d` 应用。不要在仅用 HTTP 的本地部署开启此项。

不要把容器端口直接映射到公网。如果后台只供自己或小团队使用，优先限制到内网、VPN 或可信 IP。

## 管理员密码丢失怎么办

在项目根目录执行对应命令，程序会生成并打印新的随机密码，然后退出：

```powershell
# Windows / 直接运行 Node.js
node src/admin/server.js --reset-admin --exit
```

```bash
# Docker：在已有容器里操作同一份账户数据
docker compose exec carrier-admin node src/admin/server.js --reset-admin --exit
```

如果启动时自定义了 `DUMATE_ADMIN_DATA`，直接运行重置命令时也要指向同一个目录。重置后 `huzf` 的旧会话失效，需要用新密码重新登录。别把输出密码的终端或容器日志贴到公开渠道。

## 常用配置

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `DUMATE_ADMIN_HOST` | `127.0.0.1` | 后端监听地址。Compose 内设为 `0.0.0.0`，但宿主机仍只映射回环地址。 |
| `DUMATE_ADMIN_PORT` | `9112` | 后端端口。改端口后同步调整访问 URL 和代理目标；Windows 启动脚本按默认端口工作。 |
| `DUMATE_ADMIN_DATA` | 项目下的 `data/` | 账户、会话签名密钥、通道密钥和审计日志的存放目录。 |
| `DUMATE_ADMIN_PASSWORD` | 自动生成 | 仅在首次创建管理员时使用；不会覆盖已有账户密码。 |
| `DUMATE_ADMIN_LOGIN_RATE` | `20` | 每 IP 每分钟可尝试登录的次数；无效值回退到默认。 |
| `DUMATE_TRUST_PROXY` | 未开启 | 设为 `1` 时采用代理提供的来源 IP。仅在可信反代后开启。 |
| `DUMATE_ADMIN_SECURE_COOKIE` | 未开启 | 设为 `1` 时给会话 Cookie 加 `Secure`；仅在 HTTPS 部署启用。 |
| `DUMATE_CORS_ORIGINS` | 无跨域白名单 | 同源部署不用设置；确需跨域时显式列出允许的 Origin，以逗号分隔。 |
| `DUMATE_TELECOM_FLOW_SECRET` / `DUMATE_UNICOM_FLOW_SECRET` | 启动时读取或生成 | 通道会话加密密钥，每个至少 32 字符。未显式提供时，在数据目录的 `local-secrets.ps1` 中读取或生成；Docker 也使用这个文件名。 |
| `VITE_ADMIN_PROXY` | `http://127.0.0.1:9112` | 仅供 Vite 开发服务器使用，指定 `/api` 的本地后端地址。 |

运营商流程状态由短时有效的加密 `flow` 携带，服务端不把流程状态落盘。部署时应定期备份 `data/`，把备份和密码输出当作密钥保管，不要提交到 Git。改动通道密钥会使使用旧密钥的进行中流程失效。

## 本地开发与测试

在根目录启动后端：

```bash
npm start
```

再开一个终端运行前端开发服务器：

```bash
cd web
npm install
npm run dev
```

访问 <http://localhost:5173>。Vite 会把 `/api` 转发到 `127.0.0.1:9112`。修改后端 `src/` 后要重启 Node 进程；修改前端后，如需让生产入口 `:9112` 使用新页面，就在 `web/` 执行 `npm run build` 更新 `web/dist`。

在项目根目录执行 `npm test` 运行离线单测。运营商流程用本地 mock，不发送真实短信，也不会使用正式的 `data/`。覆盖范围及单文件命令见 [测试说明](test/README.md)。

```text
src/admin/          后端入口、管理路由、认证与审计
src/telecom/        电信流程
src/unicom/         联通流程
web/src/            Vue 源码
web/dist/           后端直接托管的前端产物
launcher/           Windows 托盘启动器
test/               离线单测与本地 mock
```

## 常见问题

| 现象 | 先查什么 |
| --- | --- |
| 浏览器打开了，但不是飞星阁 | `start.bat` 会在发现 `9112` 已被监听时直接打开网页。访问 `http://127.0.0.1:9112/api/admin/healthz`，正常响应包含 `"status":"ok"` 和 `"service":"dumate2api"`。如果是其他服务，先盘点端口占用，不要直接结束不明进程。 |
| 健康接口正常，网页却是 404 或旧版 | 检查 `web/dist/index.html` 是否存在；本地修改前端后重新构建，Docker 中则重新构建镜像并启动。 |
| 反代后登录成功却又跳回登录页 | 确认网页与 API 同源、域名和协议一致。本地 HTTP 不应开启 `Secure` Cookie；生产建议统一使用 HTTPS。 |
| 联通页面提示验证码组件未加载 | 检查浏览器是否能加载腾讯验证码脚本，以及内容拦截器或网络策略是否挡住它。实际短信登录仍依赖运营商上游可用。 |
| 换了手机号或提示流程过期 | 点页面上的「重新开始」，用当前手机号从第一步走；不要把不同流程的验证码或标识混用。 |
| 提示登录尝试过多 | 按页面提示等待后再试。反代部署若多个用户同时触发，先检查代理传入的来源 IP 是否正确。 |

## 许可证

[MIT](LICENSE)
