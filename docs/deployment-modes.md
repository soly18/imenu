# iMenu25 – two deployment modes, one installer

Decided on the day of installation, never in the code. One codebase, one backend, one frontend; the installer asks once.

| | **Mode A – Local server** (medium / large business) | **Mode B – Cloud + shop backup** (kiosk, pizzeria, small shop) |
|---|---|---|
| Who the devices talk to | the **shop node** (always) | the **cloud** (first), the **shop node** when the cloud is unreachable |
| Master of the data | shop node | cloud; the shop node while the internet is down |
| Cloud's role | read-only mirror: console, owner's remote reports, backup | the system itself |
| Internet outage | invisible | devices switch to the shop node, switch back when the data is uploaded |

## 1. The pieces

* **Cloud server** (as today, analyzadata): MariaDB, backend (`NODE_ROLE=cloud`), console, the web app. Always on.
* **Shop node** (a mini PC / PC with Windows, 1 per shop, **required in both modes** when the shop has LAN printers or lights, because the cloud cannot reach them):
  MariaDB, the same backend (`NODE_ROLE=shop`), the web app files, the **sync agent** and the **relay services** (printers, lights).
* **Devices** (tablets, handhelds, scale terminal, till, KDS): the web app / apps, configured with two addresses: `primary` and `fallback`.

## 2. One rule that removes the hard part: a single writer at a time

Operational data (orders, items, payments, kitchen bons, shifts, documents, cash movements) has **exactly one writer at any moment**.
Because two nodes never write the same tables at the same time there is **nothing to merge**: the other side just receives rows in order.

| Data | Owner in A | Owner in B |
|---|---|---|
| Operational (orders, payments, kitchen, shifts, documents, counters) | shop node | cloud; **shop node while it holds the lease** |
| Configuration (menu, prices, employees, tables, settings) | shop node (edited in the shop's Back Office) | cloud (edited online; flows down to the shop node) |
| Customers / club | shop node, mirrored up | cloud, mirrored down |

## 3. Sync (outbound HTTPS only – no ports opened at the shop, no VPN)

* **Outbox**: DB triggers on the operational tables write every insert / update into `sync_log (seq, table, pk, op, row-json, node, epoch, time)`.
* **Agent** (service `iMenu25-Sync`): sends the log to the other side in order, in batches, with an idempotency key; the other side applies it and acknowledges; the agent deletes what was acknowledged. Offline = the log simply grows; it is sent when the line is back (survives restarts and power cuts).
* **Down-sync of configuration**: the agent asks "what changed since version N" every few seconds and applies it.
* **Ids**: rows keep the id of the writer. The single-writer rule makes that safe. An id clash (cloud wrote a row a moment before it died and it had not been copied yet) is detected on hand-back, remapped with its child rows, and shown to the admin.
* **Numbering** (order numbers, receipts, invoices must stay sequential, no gaps): counters are part of the replicated data; the writer continues the sequence. Tax invoices that need an allocation number wait for the internet and are issued when it is back; orders and payments never wait.

## 4. Mode B in detail (the failover)

1. Normal: devices use the cloud; the shop node holds a warm copy (config + open orders + counters), refreshed continuously; it also relays printers and lights.
2. A device cannot reach the cloud for ~5 s (health check `/api/ping`) → it tries the fallback node. The node checks the cloud itself and, if the cloud is really unreachable, takes the **lease**: it becomes the writer (`epoch + 1`) and says so in `/api/node/status`.
3. While the node is the writer, **allowed**: open / change orders, send to kitchen, take payments, cash drawer, time clock, receipts. **Held until online**: menu / price / employee edits, customer credit limits, tax invoices that need an allocation number, anything that needs the cloud.
4. Internet returns: the agent **drains** its log to the cloud (cloud applies in order). Devices **stay on the shop node until the log is empty**, then the node releases the lease and devices return to the cloud. Never two writers.
5. Safety nets: a device that can reach the cloud but finds a node with an active lease keeps using the node until it is drained; a lease that is not renewed for 12 h is shown to the admin, not taken silently.

## 5. Mode A in detail

Devices only know the shop node. The agent uploads the log to the cloud (cloud = mirror: console, reports, backup, restore of a dead shop PC from the mirror). Nothing to fail over; if the shop PC dies the shop stops until it is replaced and restored. Needs a small UPS and the nightly backup (below).

## 6. The installer (one script, one wizard)

`setup` on the shop PC (and on the cloud server, same stack):

1. Asks: **Role** = cloud server / shop node; for a shop node: **Mode** = A (local) / B (cloud + backup); the **enrolment code** created in the console for this shop; the shop-PC address (fixed IP).
2. Installs everything **portable, no side effects** (as on analyzadata): Node, MariaDB (own port), nssm, the project, the built web app; creates the databases and the secrets.
3. Registers the services: `iMenu25-DB`, `iMenu25-Backend` (serves the API **and** the web app), `iMenu25-Sync`, relay endpoints (`/api/relay/print`, `/api/relay/light`) inside the backend; firewall rule for the shop LAN only.
4. Enrols the node (the console hands back the shop id, token, first snapshot) and prints the **addresses to type into the devices** (`primary` / `fallback`, or the QR code).
5. Nightly backup (zip of the DB, 14 days kept, optional copy to the cloud) and the update job (`update-services.ps1`, pinned version from the console).

## 7. Build order

1. **Foundation**: `NODE_ROLE` / `DEPLOY_MODE` settings, backend serves the web app, `/api/node/status`, device "primary + fallback" with health check and a clear "no connection to the server" bar.
2. **Shop-node installer + backup + enrolment** (generalise `tools/windows/install-services.ps1`).
3. **Relay endpoints** for lights and printers (the cloud sends light / print jobs to the shop node).
4. **Sync agent**: outbox triggers, upload, ack, idempotency; config down-sync. This finishes **Mode A**.
5. **Mode B**: lease / epoch, restricted offline mode, drain and hand-back, failover in the apps.
6. **Chaos tests**: cable pulled mid-order, power cut during sync, cloud restart, two devices on different sides.

## 8. Decisions taken (change them now or never)

* The shop node is required in both modes whenever the shop has LAN printers or lights.
* In Mode A the cloud is a **read-only mirror** (menu is edited in the shop).
* In Mode B nothing is edited in the shop while offline except the day's work.
* Outbound HTTPS only; no VPN, no open ports.
