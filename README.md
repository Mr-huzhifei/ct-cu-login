# 飞星阁控制台 (ct-cu-login)

轻量级运营商登录凭证获取控制台（中国电信 `androidId` / 中国联通 `Token`），零第三方依赖 Node.js 后端 + Vue 3 前端，支持 Windows 本地运行与 Docker（宝塔反代）一键部署。

## 功能概览

| 页面 | 路由 | 说明 | 输出产物 |
|---|---|---|---|
| **电信登录** | `#/telecom` | 图形验证码 → 短信验证码（60s 冷却）→ 绑定虚拟设备；支持多账号内存暂存与 `&` 一键拼接 | `androidId`（16 位 hex）或 `手机号#密码#androidId` |
| **联通登录** | `#/unicom` | 短信登录（自动衔接腾讯防水墙滑块）→ 获取凭证；支持多账号内存暂存与 `&` 一键拼接 | `手机号#验证码#token_online#ecs_token#appid` 或 `token_online#appid` |
| **账户管理** | `#/users` | 管理端多账户管理（`admin` / `viewer`）、操作审计日志查询与一键清空 | — |

## 快速使用

### 1. Windows 电脑端直接运行
- 双击根目录下的 **`start.bat`**（自动启动 `127.0.0.1:9112` 服务并打开浏览器）；
- 或双击 `launcher/dumate2api-tray.vbs` 使用系统托盘控制台运行。

### 2. Linux / 宝塔面板 Docker 部署（绑定 `127.0.0.1:9112`）

```bash
git clone https://github.com/Mr-huzhifei/-ct-cu-login.git
cd -ct-cu-login
docker compose up -d --build
```

- **设置/重置管理员（`huzf`）密码**：
  ```bash
  docker exec carrier-admin node src/admin/server.js --reset-admin --password=你的新密码 --exit
  ```
- **宝塔面板反向代理**：添加站点后，在「反向代理」中将目标 URL 填为 `http://127.0.0.1:9112` 即可。
