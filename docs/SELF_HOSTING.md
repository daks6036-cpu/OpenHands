# Self-Hosting Agent Canvas on a Virtual Machine

This guide walks through running Agent Canvas on a virtual machine (VM) so you
can reach it from anywhere via a browser.

> [!WARNING]
> Agent Canvas drives an agent that can read and write the filesystem of the
> machine it runs on, execute shell commands, and reach the network. Anyone who
> can talk to the agent server can do the same. **Treat the VM as you would any
> machine that holds production credentials**, and lock it down before exposing
> it to the public internet.

## Quickstart

1. **Provision a machine** — a cloud VM or dedicated hardware (Mac Mini, NUC, etc.)
2. **Secure the machine** — lock down the network firewall
3. **Run Agent Canvas** — generate a key with `openssl rand -base64 32`, then `export LOCAL_BACKEND_API_KEY=<key>` and `npx @openhands/agent-canvas --public`
4. **(Optional) Get a domain** — point a domain at the machine with nginx + Let's Encrypt for TLS
5. **(Optional) Connect locally** — add the remote as a backend in your local Agent Canvas

## Details

The deployment model:

```mermaid
flowchart LR
    user(["🧑 You"])
    subgraph vm["Your VM (single host)"]
        direction LR
        nginx["nginx :443<br/>(TLS)"]
        ingress["Ingress proxy<br/>127.0.0.1:8000"]
        static["Static server<br/>:3001"]
        agent["Agent server<br/>:18000<br/>(LOCAL_BACKEND_API_KEY)"]
        automation["Automation backend<br/>:18001"]
        nginx --> ingress
        ingress -- "/*" --> static
        ingress -- "/api/*, /sockets" --> agent
        ingress -- "/api/automation/*" --> automation
    end
    user -- "HTTPS / 443" --> nginx
```

`npx @openhands/agent-canvas --public` spins up the static frontend server,
the agent server, and the automation backend, fronted by an ingress proxy on
`127.0.0.1:8000` that routes by path. nginx only needs to know about that
single ingress port.

The `--public` flag enables **public mode**: the API key is _not_ baked into
the frontend. Instead, users see an API key entry screen when they first load
the UI and must paste the `LOCAL_BACKEND_API_KEY` to proceed.

The defenses layered on top of this:

1. **Cloud / network firewall (step 2)** — by default nothing inbound is
   reachable except SSH from your IP. If you do step 4, you additionally open
   80 and 443 (ideally still restricted to your IP allow-list on 443).
2. **`LOCAL_BACKEND_API_KEY` + public mode (step 3)** — every `/api/*` call
   must carry a matching `X-Session-API-Key` header, and the UI requires
   users to enter the key before they can interact with the agent.

## 1. Provision a machine

Any always-on Linux (or macOS) host with a stable network connection will do:

- **A cloud VM** — DigitalOcean, AWS EC2, GCP, Hetzner, Linode, etc.
  Ubuntu 24.04 LTS is a good default. 2 vCPU / 4 GB RAM is plenty for a
  single user.
- **Dedicated hardware** — a Mac Mini, an Intel NUC, a spare laptop.
  Keep in mind that anything reachable from your LAN is part of the threat
  model.

## 2. Secure the machine

> [!IMPORTANT]
> Do this **before** you start the agent server for the first time.

The default posture should be: **nothing inbound is reachable from the public
internet** except SSH (and only from your own IP). All services bind to
`127.0.0.1` (see step 3), but the network firewall is what guarantees no one
else can reach them even if something binds wrong.

Restrict inbound traffic at the cloud-provider / network level (DigitalOcean
Cloud Firewall, AWS Security Group, GCP firewall rule, etc.):

- **Inbound 22 (SSH)** — restrict to your own IP / VPN CIDR.
- **Everything else** — drop. The ingress port (`:8000`), agent server
  (`:18000`), automation backend (`:18001`), and static server (`:3001`)
  must not be reachable from outside the host.

At this point your machine is reachable only over SSH. That's enough to run
the agent (step 3) and access the UI through an SSH tunnel. If you also want
to reach it from a browser without tunneling, you'll open ports 80 and 443
in step 4.

> [!NOTE]
> **The bundled editor shares the canvas's browser origin.** OpenVSCode is
> served under a path prefix (`/vscode` by default) on the proxy port rather
> than on a published port of its own — that is what keeps the deployment to a
> single port, but a path prefix routes requests, it does not isolate them.
> Script running anywhere on that origin, including editor content reached
> through an extension or a compromised asset, can read the canvas's
> `localStorage`, which holds the SESSION API key of _every_ backend registered
> in that browser. Tracked in
> [#16492](https://github.com/OpenHands/OpenHands/issues/16492).

## 3. Run Agent Canvas

Install the prerequisites on the machine. On Ubuntu:

```bash
apt-get update
apt-get install -y curl git
# Node.js 24.x (use nvm, asdf, or NodeSource — whatever you prefer)
# uv (for the agent-server uvx runtime):
curl -LsSf https://astral.sh/uv/install.sh | sh
```

On macOS (Mac Mini, etc.) install Node and `uv` via `brew` instead.

Start Agent Canvas in public mode:

```bash
export LOCAL_BACKEND_API_KEY=$(openssl rand -base64 32)   # generate once; store securely
npx @openhands/agent-canvas --public
```

Using `export` keeps the key out of the process list (`ps aux`). The
`openssl rand -base64 32` command generates a cryptographically random
256-bit key — copy the printed value somewhere safe before proceeding.

This single command downloads the latest release, starts the agent server,
the automation backend, and the static frontend, and fronts them with an
ingress proxy on `127.0.0.1:8000`.

To keep the service running after your SSH session ends, use a process manager.

**Option A — tmux (quick):**

```bash
export LOCAL_BACKEND_API_KEY=<your-saved-key>
tmux new-session -d -s canvas 'npx @openhands/agent-canvas --public'
# Reconnect later with: tmux attach -t canvas
```

**Option B — systemd (recommended for long-term deployments):**

Create `/etc/systemd/system/agent-canvas.service`:

```ini
[Unit]
Description=Agent Canvas
After=network.target

[Service]
Environment=LOCAL_BACKEND_API_KEY=<your-key>
ExecStart=npx @openhands/agent-canvas --public
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Then enable and start the unit:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now agent-canvas
```

> [!WARNING]
> The agent server runs **directly on the host** with full access to the
> machine's filesystem, environment, and network. The firewall (step 2) and
> the `LOCAL_BACKEND_API_KEY` are what stop a stranger from getting that
> same access.

The `--public` flag means anyone who opens the UI must enter the API key
before they can use it. Without `--public`, the key is auto-injected into
the frontend (convenient for local-only use, but unsafe for a
publicly-reachable deployment).

### Run this repository as an unattended 24/7 agent

The commands above install the published `@openhands/agent-canvas` package. The
Agents page with its 24/7 loops and swarms is part of this repository and runs
only with `npm run serve:real`, so start it from a checkout:

```bash
npm ci
npm run build
npm run serve:real -- --host 127.0.0.1
```

This needs Node.js and `uv` from above, and no Docker. Accounts, keys and loops
are in a SQLite database in `~/.evercode`.

Open `http://localhost:3000`, add a model key on the **Providers** page or press
**Use the free model**. On the home page choose **24/7**, pick a workspace, type
the goal and send it. Nothing asks for approval.

`serve:real` restarts the agent server, the automation service or the web server
when one exits or stops answering. Loops are saved, continue after a restart, and
end only when you remove them. systemd covers a crash of `serve:real` itself and
a reboot. Create `/etc/systemd/system/agent-canvas-24x7.service`:

```ini
[Unit]
Description=Agent Canvas, unattended
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=<user>
WorkingDirectory=/home/<user>/OpenHands
# The folders that hold node and uvx.
Environment=PATH=/home/<user>/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env node scripts/serve-preview-stack.mjs --port 3000 --host 127.0.0.1
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

These environment variables change the limits and defaults:

| Variable                            | Default       | Meaning                                      |
| ----------------------------------- | ------------- | -------------------------------------------- |
| `EVERCODE_LOOP_RUNS_PER_DAY`        | `200`         | Runs per loop and UTC day                    |
| `EVERCODE_LOOP_RUN_TIMEOUT_MINUTES` | `120`         | A longer run is stopped; the next skips it   |
| `EVERCODE_STATE_DIR`                | `~/.evercode` | Accounts, encrypted keys and saved loops     |
| `EVERCODE_ALLOW_FRAMING`            | off           | `1` lets other sites show the app in a frame |
| `EVERCODE_LOCAL_MODEL_PORT`         | `18002`       | Port of the free model, on this machine only |
| `EVERCODE_LOCAL_MODEL_FILE`         | download      | Your own GGUF file for the free model        |
| `EVERCODE_LLAMA_SERVER`             | download      | Your own `llama-server` for the free model   |

> [!WARNING]
> `serve:real` gives its API key to every visitor, and the agent runs commands
> without asking. Anyone who can open the port can run commands on the machine.
> Keep `--host 127.0.0.1` and use an SSH tunnel, or put a sign-in in front of it.
> The nginx setup in step 4 does not add one, and neither do the accounts below:
> they separate the data of each person, but they do not guard the agent server.

### Guests and the free model

**Continue as guest** needs no account. A chat still needs a model, and there
are two ways to get one:

- **A key.** Add it on the **Providers** page. The first working key becomes the
  model for all chats.
- **Use the free model**, on the home page and on the **Providers** page. The
  server downloads [llama.cpp](https://github.com/ggml-org/llama.cpp) and
  Qwen3.5 4B (Apache-2.0), checks both files against a fixed SHA-256, and runs
  them itself. Nothing is downloaded before someone presses the button. No text
  leaves the server.

The free model needs Linux (x64 or arm64) or a Mac with Apple silicon, 4 GB of
memory and 3 GB of disk space. With 6 GB or more it uses the better version of
the model. For another system, set `EVERCODE_LLAMA_SERVER`.

It is slow without a fast processor. The agent first reads about 11,000 tokens
of instructions. On a server with 2 processors and 4 GB of memory, the first
step of each chat took 7 to 9 minutes, and each later step 30 seconds to 3
minutes. It is also far less capable than a large paid model: in one test it
wrote a function with a mistake that its own tests did not find. Check its work.

### Google and Apple sign-in

The **Continue with Google** and **Continue with Apple** buttons of `serve:real`
work after you register the app at each provider and give the server the result.
Your server needs to reach the provider. The provider never connects to your
server, so it can stay private.

|                       | Google                                          | Apple                          |
| --------------------- | ----------------------------------------------- | ------------------------------ |
| Address of the app    | `https://` with a domain, or `http://localhost` | `https://` with a domain only  |
| Account that you need | Google Cloud (free)                             | Apple Developer Program (paid) |

**Google**

1. In the [Google Auth Platform](https://console.developers.google.com/auth/clients),
   create a client of the type **Web application**.
2. Add this authorized redirect URI, with the address that you open in the browser:
   `http://localhost:3000/evercode/api/accounts/oauth/google/callback`
3. On **Audience**, publish the app or add yourself as a test user.

**Apple**

1. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources),
   create an **App ID** with _Sign in with Apple_ on.
2. Create a **Services ID** for that App ID. Configure _Sign in with Apple_ with
   your domain and this return URL:
   `https://canvas.example.com/evercode/api/accounts/oauth/apple/callback`
3. Create a **key** with _Sign in with Apple_ on, and download its `.p8` file.
   Apple lets you download it once.

For the domain and HTTPS, use step 4 with `proxy_pass http://127.0.0.1:3000`.

**The server**

Put the values in `~/.evercode/sign-in.env`. Fill in one provider or both:

```ini
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=...

# The Services ID, not the App ID.
APPLE_CLIENT_ID=com.example.canvas.web
APPLE_TEAM_ID=ABCDE12345
APPLE_KEY_ID=FGHIJ67890
# A path, or a file name in this same folder.
APPLE_PRIVATE_KEY_FILE=AuthKey_FGHIJ67890.p8
```

```bash
chmod 600 ~/.evercode/sign-in.env ~/.evercode/*.p8
```

Restart `serve:real`. The **System check** page (`/system-check`) shows which sign-ins
are on, and the server log says what is missing. No new build is needed.

## 4. (Optional) Get a domain and put nginx + Let's Encrypt in front

If you want to reach the UI from a browser without an SSH tunnel — for
example, from a phone or a machine you can't easily forward ports from —
point a domain at the host and front it with nginx + TLS. nginx terminates
TLS and forwards to the ingress on `127.0.0.1:8000`.

### Point a domain at the machine

Create an `A` record pointing to the machine's public IPv4 — for example
`canvas.example.com`. Verify DNS has propagated:

```bash
dig +short canvas.example.com
```

### Open ports 80 and 443

Go back to your network firewall and additionally allow inbound:

- **Inbound 80 (HTTP)** — open to `0.0.0.0/0` (required for Let's Encrypt
  HTTP-01 challenges). nginx will redirect all traffic to HTTPS.
- **Inbound 443 (HTTPS)** — restrict to your own IP / VPN CIDR if you can.
  If you need it world-open (e.g. you roam often), `LOCAL_BACKEND_API_KEY`
  is your primary defense.

### Install nginx and certbot

```bash
apt-get install -y nginx certbot python3-certbot-nginx
```

### nginx site config

Drop this at `/etc/nginx/sites-available/canvas.example.com`, replacing
`canvas.example.com` with your domain:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name canvas.example.com;

    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSocket / SSE support — required for live agent events.
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

Enable, test, and issue a certificate:

```bash
ln -sf /etc/nginx/sites-available/canvas.example.com \
       /etc/nginx/sites-enabled/canvas.example.com
nginx -t && systemctl reload nginx

certbot --nginx -d canvas.example.com \
    --non-interactive --agree-tos \
    --email you@example.com \
    --redirect
```

`certbot` adds the `listen 443 ssl` block, a 301 redirect from HTTP to
HTTPS, and installs a systemd timer for auto-renewal.

### Verify

```bash
curl -I https://canvas.example.com/      # → 200 (shows API key entry screen)
curl -I http://canvas.example.com/       # → 301 to https
```

If you see `502 Bad Gateway`, the app on `127.0.0.1:8000` is down — check
whether the `npx` process is still running.

Open `https://canvas.example.com/` in a browser, enter your
`LOCAL_BACKEND_API_KEY`, and confirm that you land in Agent Canvas.

## 5. (Optional) Connect your local Agent Canvas to the remote machine

If you already run Agent Canvas locally, you can register the remote machine
as an additional backend and switch between local and remote from the UI.

1. In your local Agent Canvas, open **Manage backends** → **Add a backend**:
   - **Host Name** — anything memorable, e.g. `my-vm`.
   - **Host** — the URL from step 4, e.g. `https://canvas.example.com`.
     If using an SSH tunnel instead, use `http://localhost:8000`.
   - **Session API key** — the `LOCAL_BACKEND_API_KEY` you chose in step 3.
2. Save. The new backend should show as "Connected". Pick it from the
   backend switcher to talk to the remote machine.
