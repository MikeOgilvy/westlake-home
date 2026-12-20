# 西湖学生主页 · Westlake Student Home

一个**自己部署、自己使用**的西湖大学学生主页。打开就能看到个人信息、一卡通余额、未读邮件、在借图书、今日日程、事务（待办 / 知会 / 已发 / 已办）、通知公告和校园活动，下面是常用系统的直达入口，不用再等 my.westlake.edu.cn 慢慢加载。

> **非官方项目。** 与西湖大学及其信息技术中心无关，使用的是门户网页自己调用的内部接口，学校随时可能改动。请只用自己的账号、只给自己用。

[English summary](#english)

---

## 功能

- **登录走学校真实的统一认证**（iam.westlake.edu.cn）：后台无头浏览器预先打开学校登录页，你在主页填账号密码，它填进学校的表单完成登录，加密和校验都由学校完成。
- **免密续登**：登录成功后记住统一认证的登录状态（只存 cookie，不存密码），门户会话过期时先自动免密重新登录。点“退出”会一并清除。
- **快**：预热登录页、跳过门户前端加载、后端直接换取令牌，从点登录到进入主页通常 6～8 秒，大部分是学校服务器之间的跳转。
- 深色 / 浅色切换，中文 / English 全套双语（门户里有英文的内容也会切成英文）。
- 30+ 个常用系统入口，支持中英文搜索，按 <kbd>/</kbd> 聚焦、<kbd>Enter</kbd> 打开。
- 零 npm 依赖：只需要 Node.js 24+ 和 Chrome / Chromium。

## 本机运行

```bash
git clone <本仓库地址> westlake-home
cd westlake-home
node server.mjs
```

打开 <http://127.0.0.1:8731/> 登录即可。需要 Node.js 24 或更高版本（用到内置 WebSocket），以及 Google Chrome（或用 `CHROME_BIN` 指定 Chromium 路径）。

本机模式下，如果学校要求滑块验证、二次验证等，登录框下方的“改用学校页面登录”会弹出一个独立的学校登录窗口，在里面手动完成。

### 可选：显示学校校徽

校徽属于西湖大学，没有放进仓库，默认显示自带图标。想在自己电脑上显示校徽：

```bash
./scripts/fetch-logo.sh
```

## 部署到自己的服务器（Docker）

适合想在手机、多台电脑上随时打开的情况。**仍然是一人一份**：服务器上只保存你自己的会话。

```bash
# 在服务器上
git clone <本仓库地址> ~/westlake-home
cd ~/westlake-home
./deploy.sh            # 构建镜像并启动容器，监听 127.0.0.1:8731，开机自启
```

- 镜像自带 Node 24 和 Chromium，服务器上不需要装别的；运行用户需要能用 `docker`。
- 端口只开在服务器本机，**必须**通过反向代理对外，并且**必须加访问控制**——否则任何知道网址的人都能看到你的主页、替你退出，甚至用他们自己的账号登录（那样他们的密码就会经过你的服务器）。
- 服务器上没有图形界面，“改用学校页面登录”不可用。
- 数据（会话、统一认证 cookie）在 `~/.local/share/westlake-home/`，可用 `DATA=… ./deploy.sh` 改位置，`PORT=… ./deploy.sh` 改端口。
- 更新：`git pull && ./deploy.sh`。

### 推荐：Cloudflare Tunnel + Cloudflare Access

1. **Zero Trust → Networks → Tunnels**：给你的 tunnel 加一个 Public Hostname，例如 `home.example.com`，Service 选 `HTTP`，URL 填 `localhost:8731`。
2. **Zero Trust → Access → Applications → Add an application → Self-hosted**：Application domain 填同一个子域名，Path 留空（整个站点都保护）。
3. 给应用加一条 Policy：Action `Allow`，Include → `Emails` → **只填你自己的邮箱**。登录方式用默认的 One-time PIN 即可。
4. 用无痕窗口访问，应先看到 Cloudflare 的验证页，验证后才看到主页。**没确认这一步之前不要在服务器上登录。**

用别的反向代理（nginx、Caddy 等）也可以，但一定要加上等效的身份验证。服务端在服务器模式下会要求所有写请求的 Origin 与 Host 一致，但这不能代替访问控制。

## 不要做的事

- **不要把它做成给别人用的公共服务。** 别人的统一认证密码会经过你的服务器，你也会握着他们的门户会话——一旦出事，泄露的是所有人的学校账号，而且这样的页面和钓鱼网站无从区分。想给同学用，就让他们各自部署一份。
- 不要拿别人的账号登录，不要分享自己的 `session.json` / `sso.json`。
- 不要试图绕过学校的验证码、滑块验证或二次验证；本项目遇到这些情况只会交还给学校页面处理。

## 工作原理

| 文件 | 作用 |
|---|---|
| `server.mjs` | 本地 / 服务器后端：静态页面、登录、数据聚合、会话保活 |
| `login.mjs` | 快速登录：无头 Chrome 预热学校登录页、代填表单、拦截门户回跳直接换令牌、免密续登 |
| `cdp.mjs` | 极简 Chrome DevTools Protocol 客户端 |
| `portal.mjs` | 调用 my.westlake.edu.cn 门户接口，整理成主页数据（中英文） |
| `public/index.html` | 主页前端 |
| `Dockerfile` / `deploy.sh` | 服务器部署 |

登录后的数据请求全部由后端带着你的门户会话发给 my.westlake.edu.cn；密码只在登录那一刻被填进学校的登录页，不写盘、不打日志。本地文件（权限 600）：

- `session.json`：门户会话 cookie
- `sso.json`：统一认证 / 网关的登录 cookie，用于免密续登
- `portal-auth-url.json`：门户跳转统一认证的固定地址，用来跳过门户前端加载

门户接口没有公开文档，学校升级后可能失效，需要跟着改 `portal.mjs`。

---

## English

A **self-hosted, single-user** home page for Westlake University students. It shows your profile, campus-card balance, unread mail, library loans, today's events, workflow items, announcements and campus events, plus quick links to 30+ university systems — without waiting for my.westlake.edu.cn to load.

**Unofficial.** Not affiliated with Westlake University. It relies on the portal's undocumented internal APIs, which may change at any time. Use it only with your own account.

- **Run locally:** `node server.mjs`, then open <http://127.0.0.1:8731/>. Requires Node.js 24+ and Chrome/Chromium.
- **Sign-in** happens on the university's real SSO page, driven by a headless browser; the password is only typed into that page and never stored. After the first sign-in, the SSO cookies are kept locally so expired sessions are renewed without a password. Signing out clears them.
- **Server deployment:** `./deploy.sh` builds a Docker image (Node 24 + Chromium) bound to `127.0.0.1:8731`. Put it behind a reverse proxy **with authentication** (e.g. Cloudflare Tunnel + Cloudflare Access allowing only your own email). Without that, anyone with the URL can see your data.
- **Don't** run it as a shared service for other people: their passwords and sessions would pass through your server. Let each person deploy their own copy.
- The university logo is not included; run `./scripts/fetch-logo.sh` to fetch it for personal use.

## License

[MIT](LICENSE)
