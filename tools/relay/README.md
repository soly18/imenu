# iMenu25 print relay

Needed when the iMenu25 server is **not on the restaurant's network** (cloud / data center), because then it cannot reach the LAN printers
(`10.0.0.148:9100`, `192.168.x.x:9100`). The relay is a small program on a PC in the restaurant that is always on:
it connects **out** to the server, picks up print jobs and sends them to the printers. No router settings, no open ports.

When the relay is connected the server prints through it automatically; when it is not, the server tries to reach the printers itself
(so a server inside the restaurant still works without a relay). Back Office → Printers shows whether the relay is connected.

## Server (once)
In the server's `backend\.env` add a long random `RELAY_TOKEN=` (16+ characters) and restart the backend service.

## Restaurant PC (once)
1. Install Node.js 18 or newer (https://nodejs.org) and check `node -v`.
2. Copy this folder (`imenu-relay.js`, `start-relay.bat`, `relay.config.example.json`) to the PC, e.g. `C:\imenu-relay`.
3. Copy `relay.config.example.json` to `relay.config.json` and fill in the server address and the same token.
4. Run `start-relay.bat`. You should see `iMenu25 print relay started` and later `printed 10.0.0.148:9100` when a bon is printed.
5. To start it with Windows: press Win+R, type `shell:startup`, and put a shortcut to `start-relay.bat` there.

## Safety
The relay only prints to private addresses (10.x, 172.16–31.x, 192.168.x) on port 9100, so the token cannot be used to reach anything else.
Keep the token secret like a password.
