# Running the backend and the console as Windows services (analyzadata.co.il)

The server already hosts live sites and APIs for hundreds of customers, so this setup is **separate and additive**:
two new services on their own ports, their own databases and their own folder. Nothing in IIS or the other sites is changed.

| | Service | Port | Database | Config |
|---|---|---|---|---|
| POS backend | `iMenu25-Backend` | 3001 | `imenu25` | `backend\.env` |
| Supplier console | `iMenu25-Console` | 4000 | `imenu_console` | `console\.env` |

## Before you start (one time, ~15 minutes)
1. **Node.js 20 LTS** for Windows (check with `node -v`). If the server already runs another Node version for other apps, install 20 side by side in its own folder and put that folder first in the PATH of the service (nssm: `AppEnvironmentExtra PATH=...`).
2. **MySQL / MariaDB**: create a *dedicated* user, not root, for these two databases only:
   `CREATE DATABASE imenu25 CHARACTER SET utf8mb4; CREATE DATABASE imenu_console CHARACTER SET utf8mb4; CREATE USER 'imenu'@'localhost' IDENTIFIED BY '<long password>'; GRANT ALL ON imenu25.* TO 'imenu'@'localhost'; GRANT ALL ON imenu_console.* TO 'imenu'@'localhost';`
3. **NSSM** (https://nssm.cc/download): copy `nssm.exe` (64-bit) into `tools\windows\`.
4. Copy the project to e.g. `C:\imenu25` (git clone or zip; **not** inside `C:\inetpub`).
5. Create `backend\.env` and `console\.env` from the `.env.example` files. Must change: `DB_*`, `JWT_SECRET`, `JWT_REFRESH_SECRET` (long random strings), `PUBLIC_URL` / `FRONTEND_URL` (the public addresses), `TZ_NAME=Asia/Jerusalem`; for the console `CONSOLE_ADMIN_PASSWORD` and `CONSOLE_JWT_SECRET`.

## Install
Administrator PowerShell in `C:\imenu25`:
```
powershell -ExecutionPolicy Bypass -File tools\windows\install-services.ps1
```
It builds both apps, creates the tables, installs the two services (start automatically with Windows, restart after a crash, logs in `C:\imenu25\logs`) and starts them.
Check: `http://localhost:3001/api/ping` and `http://localhost:4000`.

Update later: `powershell -ExecutionPolicy Bypass -File tools\windows\update-services.ps1`.
Stop / start by hand: `Restart-Service iMenu25-Backend`.

## Making them reachable from outside
Put them behind IIS as **reverse-proxy sites** (URL Rewrite + Application Request Routing, `ARR proxy enabled`), each on its own host name with its own HTTPS certificate:
- `pos.analyzadata.co.il` → `http://localhost:3001` (also set WebSocket support on; the POS uses it for live updates)
- `console.analyzadata.co.il` → `http://localhost:4000`

Add the two host names in DNS and bindings only; do not edit the existing sites. Then in the apps: server address = `https://pos.analyzadata.co.il`, console address = `https://console.analyzadata.co.il`.
(Do not open ports 3001 / 4000 in the firewall to the internet; only IIS on 443 should be exposed.)

## Safety on a shared server
- Own folder, own DB user, own ports: a mistake here cannot break the other customers' APIs.
- Take a database backup of `imenu25` and `imenu_console` before each update (`mysqldump`), or schedule it with Task Scheduler.
- Keep the first week under watch: `logs\iMenu25-Backend.err.log`.
