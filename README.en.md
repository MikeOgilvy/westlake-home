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

</div>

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
| 🔗 **Quick links** | 30+ university systems, searchable in both languages; <kbd>/</kbd> to focus, <kbd>Enter</kbd> to open |
| 🌓 **Dark / light** | Follows your system by default, switchable |
| 🌐 **中文 / English** | Fully bilingual; portal content that has an English version switches too |

**Sign-in uses the university's real SSO** (iam.westlake.edu.cn): a headless browser pre-opens the university's sign-in page; you type your ID and password on the home page, and it fills them into the university's form. Encryption and checks are done by the university. After the first sign-in, the SSO cookies (not the password) are kept so an expired portal session is renewed without a password.

**Fast**: the sign-in page is pre-warmed, the portal front end is skipped, and the session token is exchanged directly. From clicking *Sign in* to the dashboard usually takes 6–8 s, mostly redirects between university servers.

**Zero npm dependencies**: just Node.js 24+ and Chrome / Chromium.

---

## 🚀 Option 1: run on your own computer

### 1. Prerequisites

**Node.js 24 or later** (for the built-in WebSocket) and **Google Chrome**.

```bash
node -v          # should print v24 or later
google-chrome --version
```

<details>
<summary>No Node.js 24? Install it with nvm</summary>

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc          # or ~/.zshrc
nvm install 24
nvm use 24
```

</details>

<details>
<summary>Using Chromium instead of Google Chrome</summary>

Point `CHROME_BIN` at it:

```bash
CHROME_BIN=/usr/bin/chromium node server.mjs
```

On macOS, Chrome lives at `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

</details>

### 2. Download and start

```bash
git clone https://github.com/MikeOgilvy/westlake-home.git
cd westlake-home
node server.mjs
```

Open **<http://127.0.0.1:8731/>** and sign in.

If the university asks for a slider check or a second verification step, click **"Use the university page instead"** below the form: a separate window opens the university's sign-in page for you to finish by hand.

### 3. (Optional) Show the university logo

The logo belongs to Westlake University, so it isn't in the repository; a built-in icon is shown instead. To show the logo on your own computer:

```bash
./scripts/fetch-logo.sh
```

### 4. (Optional) Start on login (Linux · systemd user service)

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
- Files kept locally (mode 600, by default in `~/.local/share/westlake-home/`):

  | File | Contents |
  |---|---|
  | `session.json` | Portal session cookies |
  | `sso.json` | SSO / gateway cookies, for password-less renewal |
  | `portal-auth-url.json` | The portal's fixed SSO redirect URL, used to skip loading the portal front end |

- *Sign out* (top right) deletes `session.json` and `sso.json`.
- In local mode the service only accepts requests to `127.0.0.1` and rejects write requests from other sites.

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
| `public/index.html` | Front end |
| `Dockerfile` · `deploy.sh` | Server deployment |
| `scripts/fetch-logo.sh` | Optional: download the university logo locally |

<details>
<summary>Environment variables</summary>

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8731` | Listen port |
| `BIND` | `127.0.0.1` | Listen address (`0.0.0.0` inside the container) |
| `WESTLAKE_HOME_DATA` | `~/.local/share/westlake-home` | Data directory |
| `CHROME_BIN` | `google-chrome` | Chrome / Chromium executable |
| `CHROME_ARGS` | — | Extra Chrome flags (`--no-sandbox` etc. inside the container) |
| `WESTLAKE_HOME_PUBLIC` | — | `1` = server mode (behind a reverse proxy) |
| `NO_WINDOW_LOGIN` | — | `1` = disable "use the university page" sign-in |

</details>

The portal APIs are undocumented and may break after a university upgrade; `portal.mjs` would then need updating. Issues and PRs are welcome.

## 📄 License

[MIT](LICENSE)
