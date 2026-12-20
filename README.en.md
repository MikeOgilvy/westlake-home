<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/westlake-logo-white.png">
  <img src="docs/westlake-logo-color.png" alt="西湖大学 Westlake University" height="72">
</picture>

# Westlake Student Home

**A self-hosted, single-user home page for Westlake University students**

No more waiting for my.westlake.edu.cn to load: your profile, balances, workflows, announcements and quick links, right away.

![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=nodedotjs&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)
![Zero dependencies](https://img.shields.io/badge/npm%20deps-0-E8710A)
![License: MIT](https://img.shields.io/badge/License-MIT-blue)
![Unofficial](https://img.shields.io/badge/Unofficial-lightgrey)

[简体中文](README.md) · English

**[▶ Try the demo · No sign-in required](https://mikeogilvy.github.io/westlake-home/)**

</div>

Complete a task, register for an event, or open **BrandNewAMS** to explore the timetable, exams, student record and demo enrollment. The demo uses fictional data and never connects to university systems. Reload either page to restore its sample data, or select **Reset** on the home page.

> [!IMPORTANT]
> **This is an unofficial project**, not affiliated with Westlake University or its Office of Information Technology. It relies on the portal's undocumented internal APIs, which may change at any time. **Use it only with your own account, for yourself.**

---

## ✨ Features

| | |
|---|---|
| 👤 **Profile** | Name, student ID, residential college, email, avatar |
| 💳 **At a glance** | Campus-card balance · unread mail · books on loan · today's events |
| 📋 **My workflows** | To-do / CC / sent / done |
| 📢 **Announcements** | Latest 5, each linking to the original |
| 🎉 **Campus events** | Sign-up status, deadline, quota |
| 🎓 **Academics** | A separate page (Frequently Used → Academics): teaching week and what's open now, a week-by-week timetable, exams, student record, and course enrollment (category tabs and filters, seats, favorites, selected-course timetable, packaged and grouped classes, add / drop with confirmation) |
| 🔗 **Quick links** | 30+ university systems, searchable in both languages; <kbd>/</kbd> to focus, <kbd>Enter</kbd> to open |
| 🌓 **Dark / light** | Follows your system by default, switchable |
| 🌐 **中文 / English** | Fully bilingual; portal content that has an English version switches too |

**Sign-in uses the university's real SSO** (iam.westlake.edu.cn): a headless browser pre-opens the university's sign-in page; you type your ID and password on the home page, and it fills them into the university's form. Encryption and checks are done by the university. After the first sign-in, the SSO cookies (not the password) are kept so an expired portal session is renewed without a password.

**Fast**: the sign-in page is pre-warmed, the portal front end is skipped, and the session token is exchanged directly. From clicking *Sign in* to the dashboard usually takes 6–8 s, mostly redirects between university servers.

**Zero npm dependencies**: just Node.js 24+ and Chrome / Chromium.

---

## 🚀 Option 1: run on your own computer

Works on **Windows, macOS and Linux**. You need:

| | Requirement | Check |
|---|---|---|
| **Node.js** | 24 or later (for the built-in WebSocket) | `node -v` |
| **Browser** | Google Chrome (Chromium or Microsoft Edge are used if Chrome isn't found) | — |

### 1. Install Node.js 24+

<details>
<summary><b>Windows</b></summary>

In PowerShell (winget ships with Windows 10/11):

```powershell
winget install OpenJS.NodeJS.LTS
```

Or download the installer from <https://nodejs.org/>. **Reopen** PowerShell afterwards and check `node -v` shows v24 or later. Need Git too? `winget install Git.Git`.

</details>

<details>
<summary><b>macOS</b></summary>

With Homebrew:

```bash
brew install node
node -v
```

Or download the installer from <https://nodejs.org/>.

</details>

<details>
<summary><b>Linux</b></summary>

Distribution packages are often too old; nvm is recommended:

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc          # or ~/.zshrc
nvm install 24
node -v
```

</details>

Chrome in its default location is found automatically. If it lives elsewhere, or you want another Chromium-based browser, set `CHROME_BIN` to the executable's path.

### 2. Download and start

Same commands on all three systems (PowerShell on Windows):

```bash
git clone https://github.com/MikeOgilvy/westlake-home.git
cd westlake-home
node server.mjs
```

Once it prints `西湖学生主页: http://127.0.0.1:8731/`, open **<http://127.0.0.1:8731/>** and sign in. Closing the terminal stops the service.

> [!TIP]
> No Git? Use **Code → Download ZIP** on GitHub, unzip it, and run `node server.mjs` inside the folder.

If the university asks for a slider check or a second verification step, click **"Use the university page instead"** below the form: a separate window opens the university's sign-in page for you to finish by hand.

### 3. (Optional) Show the university logo

A built-in icon is shown by default. To show the logo on your own computer:

```bash
node scripts/fetch-logo.mjs
```

### 4. (Optional) Start automatically

Run these inside the `westlake-home` folder.

<details>
<summary><b>Windows</b>: Task Scheduler</summary>

In PowerShell:

```powershell
$node = (Get-Command node).Source
$dir  = (Get-Location).Path
$action  = New-ScheduledTaskAction -Execute $node -Argument "server.mjs" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$set     = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "WestlakeHome" -Action $action -Trigger $trigger -Settings $set
Start-ScheduledTask -TaskName "WestlakeHome"
```

It starts in the background when you log in (a minimized console window may appear). To remove: `Unregister-ScheduledTask -TaskName "WestlakeHome" -Confirm:$false`.

</details>

<details>
<summary><b>macOS</b>: launchd</summary>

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

To remove: `launchctl bootout gui/$(id -u)/local.westlake-home && rm ~/Library/LaunchAgents/local.westlake-home.plist`.

</details>

<details>
<summary><b>Linux</b>: systemd user service</summary>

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

To remove: `systemctl --user disable --now westlake-home`.

</details>

---

## 🐳 Option 2: deploy to your own server (Docker)

For opening it from your phone or several computers. **Still one copy per person**: the server only holds your own session.

> [!WARNING]
> The service listens only on the server's `127.0.0.1:8731`. You **must** expose it through a reverse proxy **with access control**. Otherwise anyone with the URL can see your dashboard, sign you out, or even sign in with their own account — sending their password through your server. **Don't sign in on the server until access control is confirmed working.**

### 1. Install Docker (Ubuntu / Debian)

Skip this if `docker ps` already works for your user.

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker            # or log out and back in
docker ps
```

### 2. Download and start

```bash
git clone https://github.com/MikeOgilvy/westlake-home.git ~/westlake-home
cd ~/westlake-home
./deploy.sh
```

`deploy.sh` builds the image (Node 24 + Chromium included) and starts the `westlake-home` container with restart-on-boot and restart-on-crash. Check it:

```bash
docker ps --filter name=westlake-home       # status should be Up
curl -s http://127.0.0.1:8731/api/status    # after a few seconds: "fast":"ready"
docker logs -f westlake-home                # logs (Ctrl+C to quit)
```

Change the port or data directory with environment variables:

```bash
PORT=9000 DATA=/srv/westlake-home ./deploy.sh
```

### 3. Expose it: Cloudflare Tunnel + Cloudflare Access (recommended)

**3.1 Create a tunnel** (if you already run one, skip to 3.2 and just add a Public Hostname)

The easiest way is the dashboard: **Zero Trust → Networks → Tunnels → Create a tunnel**, then run the install command it shows on your server. Add a Public Hostname:

- Subdomain: e.g. `home`, Domain: yours
- Service: Type `HTTP`, URL `localhost:8731`

<details>
<summary>Or do it all from the command line (cloudflared)</summary>

```bash
# Install cloudflared (Debian / Ubuntu)
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared

# Log in, create the tunnel, bind a subdomain (replace home.example.com)
cloudflared tunnel login
cloudflared tunnel create westlake-home
cloudflared tunnel route dns westlake-home home.example.com

# Config (replace <TUNNEL_ID> with the ID printed above)
mkdir -p ~/.cloudflared
cat > ~/.cloudflared/config.yml <<EOF
tunnel: <TUNNEL_ID>
credentials-file: $HOME/.cloudflared/<TUNNEL_ID>.json
ingress:
  - hostname: home.example.com
    service: http://localhost:8731
  - service: http_status:404
EOF

# Install as a system service
sudo cloudflared --config ~/.cloudflared/config.yml service install
sudo systemctl enable --now cloudflared
```

</details>

**3.2 Add Access so only you get in**

1. **Zero Trust → Access → Applications → Add an application → Self-hosted**
2. Application domain: the same subdomain, **Path left empty** (protects the whole site, including `/api/`)
3. Add a Policy: Action `Allow`, Include → `Emails` → **only your own email**
4. The default **One-time PIN** (email code) login is enough; with only one method you can turn on **Instant Auth**

**3.3 Verify**

```bash
curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" https://home.example.com/api/status
```

It should print `302` redirecting to `…cloudflareaccess.com/…`. Then open the URL in a private window: you should see Cloudflare's check first, and the dashboard only after it. **Sign in on the dashboard only after both checks pass.**

> [!NOTE]
> Other reverse proxies (nginx, Caddy, …) work too, but add equivalent authentication. In server mode the backend requires every write request's Origin to match its Host, but that is **not** a substitute for access control.
>
> The server has no display, so "Use the university page instead" is unavailable there; slider checks or second-step verification are reported instead.

### 4. Update and uninstall

```bash
# Update
cd ~/westlake-home && git pull && ./deploy.sh

# Uninstall (the last line deletes the session data)
docker rm -f westlake-home
docker rmi westlake-home
rm -rf ~/westlake-home ~/.local/share/westlake-home
```

---

## 🔒 Security & privacy

- The password is only typed into the university's sign-in page at sign-in time — **never written to disk or logged**.
- Files kept locally (mode 600) in: Windows `%APPDATA%\westlake-home`, macOS `~/Library/Application Support/westlake-home`, Linux `~/.local/share/westlake-home`. The actual path is printed at startup.

  | File | Contents |
  |---|---|
  | `session.json` | Portal session cookies |
  | `sso.json` | SSO / gateway cookies, for password-less renewal |
  | `portal-auth-url.json` | The portal's fixed SSO redirect URL, used to skip loading the portal front end |

- *Sign out* (top right) deletes `session.json`, `sso.json` and `ams.json` (the academic-system session).
- The student record on the Academics page shows academic fields only; ID numbers, contact details and family information are neither fetched nor shown.
- Every add / drop needs you to click *Confirm* in a dialog before it is submitted, just like the button in the academic system. There is no auto-enrollment.
- In local mode the service only accepts requests to `127.0.0.1` and rejects write requests from other sites.
- One deployment holds one signed-in person at a time; a new sign-in replaces the previous one. Switching accounts clears the previous person's academic data and caches, and the academic-system account is checked against the home-page account (student ID) before anything is shown; pages opened before the switch are asked to reload.

> [!CAUTION]
> **Don't run it as a shared service for other people.** Their SSO passwords would pass through your server and you'd hold their portal sessions — one incident would expose everyone's university account, and such a page is indistinguishable from phishing. Let each person deploy their own copy. Don't sign in with someone else's account, and don't try to bypass the university's captchas, slider checks or second-step verification.

---

## 🧩 Project layout

| File | Purpose |
|---|---|
| `server.mjs` | Backend: static page, sign-in, data aggregation, session keep-alive |
| `login.mjs` | Fast sign-in: pre-warming, form filling, token exchange, password-less renewal |
| `cdp.mjs` | Minimal Chrome DevTools Protocol client |
| `portal.mjs` | Calls the my.westlake.edu.cn portal APIs and shapes the data (zh / en) |
| `ams.mjs` | Academic system: enters ams.westlake.edu.cn with the SSO session; reads timetable, exams, record and enrollment data; submits add / drop |
| `public/index.html` | Front end |
| `public/academic.html` | Academics page |
| `Dockerfile` · `deploy.sh` | Server deployment |
| `scripts/fetch-logo.mjs` | Optional: download the university logo locally |

<details>
<summary>Environment variables</summary>

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8731` | Listen port |
| `BIND` | `127.0.0.1` | Listen address (`0.0.0.0` inside the container) |
| `WESTLAKE_HOME_DATA` | see “Security & privacy” | Data directory |
| `CHROME_BIN` | auto-detected | Chrome / Chromium / Edge executable |
| `CHROME_ARGS` | — | Extra Chrome flags (`--no-sandbox` etc. inside the container) |
| `WESTLAKE_HOME_PUBLIC` | — | `1` = server mode (behind a reverse proxy) |
| `NO_WINDOW_LOGIN` | — | `1` = disable "use the university page" sign-in |

</details>

The portal and academic-system APIs are undocumented and may break after a university upgrade; `portal.mjs` / `ams.mjs` would then need updating. Issues and PRs are welcome.

## 📄 License

[MIT](LICENSE)
