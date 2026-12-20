<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/westlake-logo-white.png">
  <img src="docs/westlake-logo-color.png" alt="西湖大学 Westlake University" height="72">
</picture>

# 西湖学生主页

**一个自己部署、自己使用的西湖大学学生主页**

不用再等 my.westlake.edu.cn 慢慢加载：打开就是个人信息、余额、事务、公告和常用入口。

![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)
![零依赖](https://img.shields.io/badge/npm%20依赖-0-E8710A)
![License: MIT](https://img.shields.io/badge/License-MIT-blue)
![非官方](https://img.shields.io/badge/非官方-Unofficial-lightgrey)

简体中文 · [English](README.en.md)

**[▶ 在线体验 · 免登录](https://mikeogilvy.github.io/westlake-home/)**

</div>

试试处理待办、报名校园活动，或打开「船鑫教务系统」体验课表、考试、学籍与模拟选课。演示版使用虚构数据，不连接学校系统。首页刷新或点击「重置演示」可恢复首页初始数据；教务演示页刷新可恢复选课与收藏。

> [!IMPORTANT]
> **这是非官方项目**，与西湖大学及其信息技术中心无关。它使用的是门户网页自己调用的内部接口，学校随时可能改动。请**只用自己的账号、只给自己用**。

---

## ✨ 功能

| | |
|---|---|
| 👤 **个人信息** | 姓名、学号、书院、邮箱、头像 |
| 💳 **数字一览** | 一卡通余额 · 未读邮件 · 在借图书 · 今日日程 |
| 📋 **我的事务** | 待办 / 知会 / 已发 / 已办 |
| 📢 **通知公告** | 最新 5 条，点开直达原文 |
| 🎉 **校园活动** | 报名状态、截止时间、名额 |
| 🎓 **教务** | 独立页面（常用 → 教务）：教学周与当前开放事项、按周看的课表、考试安排、学籍信息、选课（按类别和多条件筛选、余量、收藏、已选课表、打包和分组选课、选课/退课提交前确认） |
| 🔗 **常用入口** | 30+ 个系统，中英文搜索，<kbd>/</kbd> 聚焦、<kbd>Enter</kbd> 打开 |
| 🌓 **深色 / 浅色** | 默认跟随系统，可手动切换 |
| 🌐 **中文 / English** | 全套双语，门户里有英文的内容也会切成英文 |

**登录走学校真实的统一认证**（iam.westlake.edu.cn）：后台无头浏览器预先打开学校登录页，你在主页填账号密码，它把账号密码填进学校的表单完成登录，加密和校验都由学校完成。登录过一次后会记住统一认证的登录状态（只存 cookie，不存密码），门户会话过期时先自动免密续登。

**够快**：预热登录页、跳过门户前端加载、后端直接换取令牌。从点登录到进入主页通常 6～8 秒，大部分时间花在学校服务器之间的跳转上。

**零 npm 依赖**：只需要 Node.js 24+ 和 Chrome / Chromium。

---

## 🚀 方式一：在自己电脑上运行

支持 **Windows、macOS、Linux**。需要两样东西：

| | 要求 | 检查命令 |
|---|---|---|
| **Node.js** | 24 或更高版本（用到内置 WebSocket） | `node -v` |
| **浏览器** | Google Chrome（找不到时也会用 Chromium 或 Microsoft Edge） | — |

### 1. 安装 Node.js 24+

<details>
<summary><b>Windows</b></summary>

在 PowerShell 里运行（Windows 10/11 自带 winget）：

```powershell
winget install OpenJS.NodeJS.LTS
```

也可以到 <https://nodejs.org/> 下载安装包。装完**重新打开** PowerShell，再运行 `node -v` 确认是 v24 或更高。没有 Git 的话一并安装：`winget install Git.Git`。

</details>

<details>
<summary><b>macOS</b></summary>

用 Homebrew：

```bash
brew install node
node -v
```

或者到 <https://nodejs.org/> 下载安装包。

</details>

<details>
<summary><b>Linux</b></summary>

发行版自带的 Node 往往太旧，推荐用 nvm：

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc          # zsh 用户换成 ~/.zshrc
nvm install 24
node -v
```

</details>

Chrome 装在默认位置即可，程序会自己找。装在别处，或者想用别的 Chromium 系浏览器，用环境变量 `CHROME_BIN` 指定可执行文件路径。

### 2. 下载并启动

三个系统的命令都一样（Windows 在 PowerShell 里运行）：

```bash
git clone https://github.com/MikeOgilvy/westlake-home.git
cd westlake-home
node server.mjs
```

看到 `西湖学生主页: http://127.0.0.1:8731/` 后，用浏览器打开 **<http://127.0.0.1:8731/>** 登录即可。关掉这个终端窗口，服务也会停止。

> [!TIP]
> 不想用 Git，也可以在 GitHub 页面点 **Code → Download ZIP**，解压后在解压出的文件夹里运行 `node server.mjs`。

如果学校要求滑块验证、二次验证等，点登录框下方的“**改用学校页面登录**”，会弹出一个独立的学校登录窗口，在里面手动完成。

### 3.（可选）显示学校校徽

主页默认显示自带图标。想在自己电脑上显示校徽：

```bash
node scripts/fetch-logo.mjs
```

### 4.（可选）开机自动启动

以下命令都要在 `westlake-home` 文件夹里运行。

<details>
<summary><b>Windows</b>：任务计划程序</summary>

在 PowerShell 里运行：

```powershell
$node = (Get-Command node).Source
$dir  = (Get-Location).Path
$action  = New-ScheduledTaskAction -Execute $node -Argument "server.mjs" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set     = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "WestlakeHome" -Action $action -Trigger $trigger -Settings $set
Start-ScheduledTask -TaskName "WestlakeHome"
```

登录 Windows 后会在后台启动（可能会有一个最小化的控制台窗口）。取消自启：`Unregister-ScheduledTask -TaskName "WestlakeHome" -Confirm:$false`。

</details>

<details>
<summary><b>macOS</b>：launchd</summary>

```bash
mkdir -p ~/Library/LaunchAgents
cat > ~/Library/LaunchAgents/local.westlake-home.plist <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.westlake-home</string>
  <key>ProgramArguments</key>
  <array><string>$(command -v node)</string><string>server.mjs</string></array>
  <key>WorkingDirectory</key><string>$PWD</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>/tmp/westlake-home.log</string>
  <key>StandardErrorPath</key><string>/tmp/westlake-home.log</string>
</dict>
</plist>
EOF
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.westlake-home.plist
```

取消自启：`launchctl bootout gui/$(id -u)/local.westlake-home && rm ~/Library/LaunchAgents/local.westlake-home.plist`。

</details>

<details>
<summary><b>Linux</b>：systemd 用户服务</summary>

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/westlake-home.service <<EOF
[Unit]
Description=Westlake Student Home

[Service]
WorkingDirectory=$PWD
ExecStart=$(command -v node) server.mjs
Restart=on-failure

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now westlake-home
systemctl --user status westlake-home
```

取消自启：`systemctl --user disable --now westlake-home`。

</details>

---

## 🐳 方式二：部署到自己的服务器（Docker）

适合想在手机、多台电脑上随时打开的情况。**仍然是一人一份**：服务器上只保存你自己的会话。

> [!WARNING]
> 服务只监听服务器本机的 `127.0.0.1:8731`，**必须**经反向代理对外，并且**必须加访问控制**。否则任何知道网址的人都能看到你的主页、替你退出，甚至用他们自己的账号登录——那样他们的密码就会经过你的服务器。**确认访问控制生效之前，不要在服务器上登录。**

### 1. 安装 Docker（Ubuntu / Debian）

已经装好、当前用户能直接运行 `docker ps` 的话跳过这一步。

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker            # 或者退出重新登录，让 docker 组生效
docker ps                # 不报权限错误就行
```

### 2. 下载并启动

```bash
git clone https://github.com/MikeOgilvy/westlake-home.git ~/westlake-home
cd ~/westlake-home
./deploy.sh
```

`deploy.sh` 会构建镜像（自带 Node 24 和 Chromium）并启动容器 `westlake-home`，设置了开机自启和崩溃自动重启。检查一下：

```bash
docker ps --filter name=westlake-home       # 状态应为 Up
curl -s http://127.0.0.1:8731/api/status    # 几秒后应看到 "fast":"ready"
docker logs -f westlake-home                # 查看日志（Ctrl+C 退出）
```

可用环境变量改端口和数据目录：

```bash
PORT=9000 DATA=/srv/westlake-home ./deploy.sh
```

### 3. 对外访问：Cloudflare Tunnel + Cloudflare Access（推荐）

**3.1 建 Tunnel**（已经有在跑的 tunnel 就跳到 3.2，在后台加一条 Public Hostname 即可）

最简单的是在 Cloudflare 后台 **Zero Trust → Networks → Tunnels → Create a tunnel**，按页面提示在服务器上运行它给出的安装命令。然后添加 Public Hostname：

- Subdomain：例如 `home`，Domain：你的域名
- Service：Type 选 `HTTP`，URL 填 `localhost:8731`

<details>
<summary>也可以全程用命令行（cloudflared）</summary>

```bash
# 安装 cloudflared（Debian / Ubuntu）
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared

# 登录、建 tunnel、绑定子域名（把 home.example.com 换成你的）
cloudflared tunnel login
cloudflared tunnel create westlake-home
cloudflared tunnel route dns westlake-home home.example.com

# 写配置（<TUNNEL_ID> 换成上一步输出的 ID）
mkdir -p ~/.cloudflared
cat > ~/.cloudflared/config.yml <<EOF
tunnel: <TUNNEL_ID>
credentials-file: $HOME/.cloudflared/<TUNNEL_ID>.json
ingress:
  - hostname: home.example.com
    service: http://localhost:8731
  - service: http_status:404
EOF

# 装成系统服务
sudo cloudflared --config ~/.cloudflared/config.yml service install
sudo systemctl enable --now cloudflared
```

</details>

**3.2 加 Access，只放行你自己**

1. **Zero Trust → Access → Applications → Add an application → Self-hosted**
2. Application domain 填同一个子域名，**Path 留空**（整个站点都保护，包括 `/api/`）
3. 添加 Policy：Action 选 `Allow`，Include → `Emails` → **只填你自己的邮箱**
4. 登录方式用默认的 **One-time PIN**（邮箱验证码）即可；只留这一种时可以打开 **Instant Auth**

**3.3 验证**

```bash
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://home.example.com/api/status
```

应输出 `302` 并跳转到 `…cloudflareaccess.com/…`。再用无痕窗口打开网址：应该先看到 Cloudflare 的验证页，验证后才看到主页。**两项都确认之后**再在主页上登录。

> [!NOTE]
> 用 nginx、Caddy 等别的反向代理也可以，但一定要加上等效的身份验证。服务器模式下服务端会要求所有写请求的 Origin 与 Host 一致，但这**不能代替**访问控制。
>
> 服务器上没有图形界面，“改用学校页面登录”不可用；遇到滑块验证或二次验证时会直接提示。

### 4. 更新与卸载

```bash
# 更新
cd ~/westlake-home && git pull && ./deploy.sh

# 卸载（最后一行会删除会话等数据）
docker rm -f westlake-home
docker rmi westlake-home
rm -rf ~/westlake-home ~/.local/share/westlake-home
```

---

## 🔒 安全与隐私

- 密码只在登录那一刻被填进学校的登录页，**不写盘、不打日志**。
- 本地保存的文件（权限 600），位置：Windows `%APPDATA%\westlake-home`，macOS `~/Library/Application Support/westlake-home`，Linux `~/.local/share/westlake-home`。启动时终端里会打印实际路径。

  | 文件 | 内容 |
  |---|---|
  | `session.json` | 门户会话 cookie |
  | `sso.json` | 统一认证 / 网关的登录 cookie，用于免密续登 |
  | `portal-auth-url.json` | 门户跳转统一认证的固定地址，用于跳过门户前端加载 |
  | `ams.json` | 教务系统（ams.westlake.edu.cn）会话 cookie |

- 点主页右上角的“退出”，会删掉 `session.json`、`sso.json` 和 `ams.json`。
- 教务页的学籍信息只显示学业相关字段，证件号、联系方式、家庭信息不取也不显示。
- 选课 / 退课每次都要你在确认框里点“确定”才会提交，和在教务系统里点按钮一样；不提供自动抢课。
- 本机模式只接受来自 `127.0.0.1` 的请求，并拒绝其他网站发来的写请求。
- 一份部署同一时间只登录一个人，后登录的会顶掉前一个。换人时会清空上一个人的教务数据和缓存，并核对教务系统登录的学号和主页一致，对不上就拒绝显示；换人前打开的页面会提示刷新。

> [!CAUTION]
> **不要把它做成给别人用的公共服务。** 别人的统一认证密码会经过你的服务器，你也会握着他们的门户会话——一旦出事，泄露的是所有人的学校账号，而且这样的页面和钓鱼网站无从区分。想给同学用，就让他们各自部署一份。也不要拿别人的账号登录，不要试图绕过学校的验证码、滑块验证或二次验证。

---

## 🧩 项目结构

| 文件 | 作用 |
|---|---|
| `server.mjs` | 后端：静态页面、登录、数据聚合、会话保活 |
| `login.mjs` | 快速登录：预热学校登录页、代填表单、拦截门户回跳直接换令牌、免密续登 |
| `cdp.mjs` | 极简 Chrome DevTools Protocol 客户端 |
| `portal.mjs` | 调用 my.westlake.edu.cn 门户接口，整理成主页数据（中英文） |
| `ams.mjs` | 教务系统：用统一认证登录状态进入 ams.westlake.edu.cn，读取课表、考试、学籍、选课数据，提交选课 / 退课 |
| `public/index.html` | 主页前端 |
| `public/academic.html` | 教务页前端 |
| `Dockerfile` · `deploy.sh` | 服务器部署 |
| `scripts/fetch-logo.mjs` | 可选：下载学校校徽到本机 |

<details>
<summary>环境变量</summary>

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8731` | 监听端口 |
| `BIND` | `127.0.0.1` | 监听地址（容器内为 `0.0.0.0`） |
| `WESTLAKE_HOME_DATA` | 见上文“安全与隐私” | 数据目录 |
| `CHROME_BIN` | 自动查找 | Chrome / Chromium / Edge 可执行文件 |
| `CHROME_ARGS` | — | 额外的 Chrome 启动参数（容器内为 `--no-sandbox` 等） |
| `WESTLAKE_HOME_PUBLIC` | — | 设为 `1` 进入服务器模式（经反向代理访问） |
| `NO_WINDOW_LOGIN` | — | 设为 `1` 关闭“弹出学校页面登录” |

</details>

门户和教务系统的接口都没有公开文档，学校升级后可能失效，需要跟着改 `portal.mjs` / `ams.mjs`。欢迎提 Issue 和 PR。

## 📄 许可

[MIT](LICENSE)
