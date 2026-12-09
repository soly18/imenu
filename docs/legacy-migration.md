# Migrating a customer from Delphi iMenu to iMenu25

Goal: take a real customer's existing MySQL database and bring it into the new cloud system
**without touching the customer's live database, and in a way that can be repeated** (one
customer today, many later).

## Automatic migration (built)
In iMenu25 (as admin): **Migration** in the top bar.
1. Connect this device to the old computer's network (same Wi-Fi, or USB network/tethering: both just give each device an IP).
2. On the old computer run `tools/legacy/setup-win7.bat` once (read-only MySQL user + firewall). It prints the values to type.
3. **Find the old computer** (scans this device's networks for MySQL and reads the server's greeting, no password needed) → enter user/password/database → **Test** → **Save**.
4. Press **Check now**: it reads the old database and shows exactly what would be created, per entity, with samples and warnings. Nothing is written.
5. If the report is right, **Approve and import**. From then on, with **Automatic** on, the system re-checks every time the old computer becomes reachable (and every 10 minutes while it is) and syncs by itself.

Safety built in: the old database is only read (SELECT/SHOW are the only statements the code can send);
the password is stored encrypted; an approval is tied to the old database's exact table/column layout,
so if the layout changes, automatic import stops and asks for a new approval; every imported row is
remembered, so repeated syncs never duplicate; rows created in the new system are never touched.

What is imported today: floor plan + tables, menu groups, menu items (price, take-away price, VAT, active),
employees (PIN re-hashed; imported **inactive** if the PIN is missing, non-numeric, or clashes).
Not yet: sales history, Z reports, modifiers/combos, customers: these need the real schema.

> **Important:** the column mapping uses the names seen in the Delphi sources (`EmployeeID`, `empPrimeLang`,
> `zoneID`, `OrdersPrice`, …) plus common alternatives, but the real schema has not been seen. The
> check-first design exists for exactly that: if a required column is not found, that entity is skipped
> and the report says which columns exist. Send the downloaded database profile (button on the page)
> and I fix the mapping.

> Status of the rest: this is the plan. The importer itself cannot be written before we see the real
> legacy schema. Step 1 below produces exactly what is needed.

## Principles
1. **Never write to the legacy database.** Everything works on a *copy* (a `mysqldump` file).
2. **Never import blindly.** Every run is a *dry run first*: it prints what it would create,
   what it could not map, and totals to compare with the old system.
3. **Repeatable.** Re-running the import must not create duplicates. Every imported row is
   recorded in a `legacy_map(entity, legacy_id, new_id)` table, so the second run updates
   instead of inserting.
4. **Reconcile with money.** The import is accepted only when totals match the old system's
   own reports (see "Proof").
5. **Masters first, history optional.** The restaurant can run tomorrow with menu +
   employees + tables. Old sales history is a separate, lower-risk step.

## What moves, in what order
| # | Data | Why this order | Notes |
|---|------|----------------|-------|
| 1 | Branch / settings | everything hangs on it | VAT rate, currency, names |
| 2 | Employees (+ roles, PINs) | needed to log in | **PINs are re-hashed** (bcrypt); see "Security" |
| 3 | Floor plan + tables | tables map | Delphi positions/sizes → `pos_x/pos_y/width/height` |
| 4 | Menu groups, items, prices, VAT per item | the POS | Hebrew names → `name_primary`, other language → `name_secondary` |
| 5 | Choices / modifiers / extras | order screen | Delphi "combo / pizza" structures may need a mapping table |
| 6 | Customers / members / tabs | optional | only if the customer uses them |
| 7 | **History**: closed orders, payments, Z reports | reports, audits | optional; see below |

Open (unpaid) orders at cutover are **not** migrated: the customer runs a Z in Delphi first
(see "Cutover").

## Step 1: look at the real database (needs you, on the Win7 machine)
Run `tools/legacy/inspect.sql` (read-only, MySQL 5.5):

    mysql -u root -p --default-character-set=utf8 DBNAME < inspect.sql > legacy-profile.txt

It lists tables, columns, keys, row counts and charset. It contains **no customer data**.
From it I write the exact mapping and the importer. Please also tell me which Delphi
version/build of iMenu the customer runs, since schemas differ between versions.

## Step 2: take a safe copy
On the Win7 machine, with the restaurant closed or at a quiet moment:

    mysqldump -u root -p --single-transaction --default-character-set=utf8 DBNAME > customer.sql

Copy `customer.sql` to the Mac and load it into a **scratch** database called `legacy_<customer>`.
The importer reads only from there.

## Step 3: the importer (to be written after Step 1)
A script `backend/src/tools/importLegacy.ts` that:
- connects to `legacy_<customer>` (read-only user) and to the new database;
- takes `--customer <branch id>`, `--only <entity,entity>`, and `--dry-run` (default);
- converts each entity with an explicit, reviewable mapping, one file per entity;
- records `legacy_map`, and writes a human-readable report (counts, skipped rows and why).

## Known risk areas (all Delphi-era classics)
- **Hebrew encoding.** Old databases are often `latin1` or `cp1255` with Hebrew stored as
  mis-tagged bytes. The inspection tells us the charset; if it is wrong the importer converts
  explicitly (never relies on the connection). We test with a few Hebrew item names first.
- **Money as FLOAT/DOUBLE.** Values like `12.299999` are rounded to 2 decimals on import
  and the rounding difference is reported.
- **No foreign keys / orphan rows** (menu items pointing to deleted groups etc.). Orphans
  are listed in the report, not silently dropped.
- **Soft deletes and "hidden" flags.** Deleted/hidden items are imported as inactive, so old
  sales still resolve their names.
- **Order numbers** from the old system are kept in `order_number` for history, so a customer
  can still look up "order 10432".
- **Time zones.** The new system stores UTC. The importer needs the customer's local zone
  (Israel: handles DST) to convert old local timestamps.
- **Z reports.** Old Z reports are imported as frozen history rows (numbers kept), and the
  new numbering continues after the last one.

## Cutover (day the customer switches)
1. Final import of masters (menu/prices/employees) from a fresh dump the evening before.
2. In Delphi: close all tables, run the **last Z**, take the **final dump**.
3. Import history up to that Z (if wanted), set the next Z number = last Z + 1.
4. Start iMenu25. Keep the Delphi machine untouched for 2 weeks as a fallback.

## Proof (acceptance checks, automated in the dry-run report)
- Item count and price list identical (spot-check the 20 best sellers by hand).
- Employee count and roles identical.
- For history: per Z report, **net sales, VAT, and per-payment-method totals equal the old
  Z report to the agora**; any difference blocks acceptance.
- A manager prints one old Z and one imported Z side by side.

## Security
- Delphi PINs/passwords may be stored in clear text or with a weak hash. They are never
  copied as-is: the importer hashes them with bcrypt, and the dump file is deleted from
  shared machines after import.
- `customer.sql` contains the customer's business data: keep it off GitHub (it is in
  `.gitignore`) and delete the scratch database after acceptance.

## Multi-customer later
The new schema is already per-`branch_id`. A second customer is a second branch (or a
separate database), imported with the same tool and a different `--customer`.

## Mapping verified against the real iMenu25 schema (`imenu_light`, MySQL 5.5)

| Old table.column | New |
|---|---|
| `zones` (`zoneID`, `primeLang`) | floor plans |
| `storetables` (`storeTableID`, `primeLang`, `tableLeft/Top/Width/Height`, `maxDiners`, `isActive`, `zoneID`) | tables with position, size, seats. `ObjType > 0` (walls/decoration) is skipped |
| `itemsgroups` (`GroupprimeLang`, `GroupsecLang`, `groupColor`, `place`, `groupActive`, `imageName`) | menu groups. `parentGroup` sub-groups are imported as normal groups (the new menu has one level) |
| `items` (`primeLang`, `secLang`, `price`, `takeawayPrice`, `ItemGroupID`, `itemPlace`, `itemActive`, `iBarcode`, `ItemImage`) | menu items |
| `items_unicode` (`iu_itemID`, `iu_name`) | Arabic / Russian item names (language detected from the script of the text) |
| `choice`, `choice_details`, `subitems`, `items_choice` | option groups + options (see below) |
| `employees` (`empPrimeLang`, `employeeIdent`, `EmployeeActive`, `empGroupID`) + `employeesgroups` | employees. `employeeIdent` (the code typed at login in the old system) becomes the PIN if it is 3–8 digits and unique. Role guessed from the group name (manager / cashier, else waiter); nobody becomes admin |

### Pictures
The old system stores only a path relative to its program folder (e.g. `\images\items\pizza.jpg`); the files are on the old PC.
1. Copy the old program's picture folder (the one containing `images`) to the new server, e.g. `backend/legacy-images/` (default) or any folder, and type its path in the **Pictures folder** box of the Migration page (press *Check folder* to see how many pictures the server can read). `LEGACY_IMAGES_DIR` in `backend/.env` is only the fallback when the box is empty. The path is on the computer that runs the backend, not on the tablet or phone you are using.
   Pictures are read from the picture field of the old groups (`imageName`), items (`ItemImage`) and choices (`imageName`); Windows paths (`C:\\iMenu\\pics\\a.jpg`) and sub-folders are handled by file name. Add-ons that come from menu items (`subitems`) get their own copy of the item's picture and icon.
2. Run the import again: pictures are matched by path (or by file name, case-insensitive) and copied into `backend/uploads/menu/`.
The preview report says how many were copied and how many were referenced but not found.

### Choices / add-ons
The old `choice` table holds both groups and options, so the importer works out which is which:
- a choice that has rows in `choice_details` (as `choiceID1`) or is another choice's `parentChoice` is an **option group**; its `choiceID2` / child rows are its **options** (with `price` as the extra price);
- `isMandatory` and `maxAllowed` become the group's *must choose* and *max choices* rules;
- **`subitems(choiceID, itemID)`** lists the *menu items* offered inside a choice (e.g. choice "Drink add-on" → Cola, Sprite). That choice becomes a group whose options are those items: name and translations come from the item, and the extra price defaults to the item's price (edit it on Back Office → Options if the old system charged differently);
- `items_choice` attaches a group to an item. A choice with no children attached straight to an item is a loose add-on: items sharing the same loose add-ons share one auto-created **Extras** group.

In the new system these are **Back Office → Options**: groups are shared, attached to items from the item screen, translated to Arabic/Russian there, and offered on the POS in a picker (required groups block *Add to order* until chosen). Only imported groups are replaced on re-import; groups you build by hand stay. Please check mandatory / max-allowed on a few real items after the first import, since the old rules were never visible to us.

Older flat per-item add-ons (the previous `menu_choices` table) are converted automatically into one group per item at the next `npm run migrate`.

`choice_3338`, `choice_4531` and `add_items_choice` look like per-customer or history copies and are not imported.

### Not imported yet
Pizza and combo definitions, discounts, members, order history, payments. These need their own screens in the new system first.


## Pictures from the web

In the item / group editor and in the add-on picture dialog there is a **From the web** button. Type search words (prefilled from the dish name) or paste a picture address. A row of source buttons lets you choose the site: **Openverse** and **Wikimedia Commons** (photos, no key), **Icons & emoji** (Iconify: Noto, Twemoji, OpenMoji… no key), and **Pixabay / Pexels / Unsplash** (photos, need a free key: `PIXABAY_KEY`, `PEXELS_KEY`, `UNSPLASH_KEY` in `backend/.env`; sites without a key show 🔑). The server downloads the chosen picture (http/https only, no private addresses, max 8 MB) and it is saved like any uploaded picture, into `<UPLOAD_DIR>/menu` (`UPLOAD_DIR` in `backend/.env`, default `backend/uploads`). Check the licence shown on each picture before using it commercially.

## Discounts and tips

- **Discount on the whole order**: on the POS press 🏷️ Discount. Waiters/cashiers pick a ready-made discount; managers and admins can also type any percentage or amount. One discount per order (a new one replaces the old). Ready-made discounts are managed in Back Office → Discounts (a discount can be "manager only"). VAT, the order total and the X/Z reports follow the discounted total.
- **Tip**: chosen in the Pay window (No tip / 10% / 12% / 15% / any amount). The tip is not part of sales or VAT; it is stored per payment (cash tip vs card tip) and shown in the X/Z reports (summary, per payment method, per employee). The cash/card "expected" in the end-of-day declaration includes the tips paid that way.
- Needs `npm run migrate` (adds `payments.tip`, `orders.tip_total`).
- **Discount on one dish**: on the POS press 🏷️ next to the dish (percentage off the line, or an amount off the line; same rules as the order discount). The order discount is then taken from what is left after the dish discounts. Reports show "Dish discount" rows separately. Needs `npm run db:migrate`.
- **Tip sharing**: Back Office → Settings. Choose how much of each tip the order's waiter keeps, which roles share the rest (kitchen, cashier…) and whether the pool is split by hours clocked in or equally. Only staff who clocked in during the period get a pool share. The split is shown in the X report and frozen in each Z report. Needs `npm run db:migrate` (table `tip_settings`).

## Print functions, printers and the KDS

Model (same as the old program): **item / add-on / group → print function** (Kitchen, Bar…) → **printers, per terminal** (in order, several allowed) → every printer is a **tab on the KDS screen**.

- **Back Office → Printers**: top = **Terminals** (every till, tablet or payment terminal; for each one, per function, the printer(s) its bon goes to; a function with no printer there prints nowhere from that terminal). A terminal with no settings at all uses the **Defaults** card. Then *Print functions* (names, default) and *Printers* (KDS tab or network printer). "This device is this terminal" (inside the terminal) tells a till which terminal it is (saved on the device); the order remembers it, so change and cancel tickets go to the same printers.
- **Items / Options / Groups**: "Print on" chooses functions. An add-on with nothing chosen follows its dish; a printer that receives only an add-on gets the dish name with just that add-on. In Groups, "Apply to all dishes of this group" copies the group's functions to its dishes.
- **Import** (needs the real legacy tables): `printfunctions` with `billType = 1` (order bons) → print functions (bills, reports and labels are not imported); `terminals` → terminals (name and IP only — licences, passwords, payment settings are never copied); `terminalsprinters` (active) → function ↔ printer per terminal, in `tpOrder`; `printterminals` used by an order bon → printers (receipt/report printers are listed and skipped); `items_printfunctions` → item ↔ function, rows with only a `GroupID` → group (applied to its dishes without their own setting); add-ons made from menu items copy their item's functions; `tips_values` → tip buttons. Imported printers start as KDS tabs: for a paper printer open it, choose "Network printer", enter its `IP:9100` and the paper width, and press "Print a test bon". Run the migration preview again after updating, then import.

## Paper bons (network printers, Epson ESC/POS)

A printer of type "Network printer" prints every ticket it receives (new, change, cancel) on paper, in addition to showing it on its KDS tab. The bon is drawn as a picture (Noto Sans fonts in `backend/assets/fonts`, SIL OFL) and sent as an ESC/POS raster image with a partial cut, so Hebrew, Arabic and Russian are right on any printer. Paper width: 80 mm (576 dots, default), 72 mm, 58 mm. One bon per printer per send (several dishes on one paper); a retry after 1.5 s; a ticket that could not be printed shows "The bon was not printed" with a **Print again** button on the KDS. **The server must be able to reach the printer's IP** (same network): run the server in the restaurant, or use a small print relay if the server is in the cloud (not built yet).

Bon language is a setting of each printer (Back Office → Printers → printer → "Bon language": Hebrew, English, Arabic, Russian, or "Same as the app" = the language of the device that sent the order): dish and add-on names use their Arabic / Russian / second-language name when it exists (otherwise the main name), and the header words are translated. Printing it again later keeps the same language.


## VAT: rate history and per-dish share

- **Rate history** (Back Office → Settings → VAT rate): a table of *effective date + percent*. An order/item uses the rate in force on its day (latest row whose date is on or before it). Created automatically: 17% (until 31.12.2024) and 18% from 1.1.2025 – check it. When the law changes just add a row; old orders keep the rate they were sold with.
- **VAT share per dish**: 100% = the full rate, 50% = half the rate (18% → 9%), 0% = exempt. Set in the dish editor (Full / Half / Exempt buttons or any number).
- **Groups**: a group has an optional VAT share; new dishes in the group start with it, and **Apply this VAT share to all dishes of this group** sets every dish of the group at once (like the printers button).
- **Import**: the legacy item VAT column is read as a *share* (0–100); the legacy table with a date and a percent (`stock_vat`, or any name containing vat/tva/maam/tax) is read as the rate history. If your table is not recognised the preview shows the columns – send them and the mapping is added.

## Documents (receipt, invoice-receipt, tax invoice, delivery note) and sending by SMS / WhatsApp

- **After payment** the POS opens a window: pick the document (קבלה / חשבונית מס קבלה / חשבונית מס / תעודת משלוח). Tax invoice and delivery note need the customer's name (tax id optional). Each issued document has a **printer selector** (default printer of that type, or any network printer) and **SMS / WhatsApp** buttons (phone typed once).
- **Back Office → Documents**: business details printed on top (name, legal name, tax id, address, phone, footer line), per type: on/off, default printer (or "ask each time"), copies, **start number** (use it to continue your old numbering), and **print automatically right after payment** (receipt / invoice-receipt only).
- **Numbering**: continuous and unique per branch and per type. An issued document is frozen (prices, VAT, names) and can be reprinted any time; it is never edited.
- **Printing** uses the same paper path as the bons (image over ESC/POS, 80 mm / 72 mm / 58 mm per printer, Hebrew / Arabic / Russian / English).
- **Sending**: the customer receives a link `…/d/<random token>` to a page with the document (print / save as PDF from the browser). The link needs the **public address** of the system (Back Office → Documents → Messaging). Without one (system running on a local machine) the SMS / WhatsApp carries the document as short text (business, document no., total, VAT, payments) instead of a link.
- **Pulseem**: settings = server address, authorization header name + API key (or user / password), sender, and for SMS and WhatsApp a request path and JSON body template with `{{phone}} {{phoneIntl}} {{message}} {{link}} {{sender}} {{user}} {{pass}} {{ref}}`. SMS comes pre-filled with the Pulseem "SendSms" fields; WhatsApp is pre-filled for the free-text `SendWhatsAppChat` (see below). Use the test buttons, the gateway's answer is shown on screen.
- **Not built**: requesting the Tax Authority allocation number (מספר הקצאה). The document already has a place for it (`documents.alloc_status / alloc_number`) and prints it when present, but the call to the Tax Authority (Shaam) is not implemented – it needs your credentials / registration. Until then the documents are issued by this system's own numbering.

### Update: automatic invoice-receipt and printer per device
- Every payment now **issues and prints the invoice-receipt automatically**, without asking (switch off per type in Back Office → Documents). The POS then shows a small window: where it printed (or the error and a *Print again* button) and, optionally, a phone number with **SMS / WhatsApp** buttons (disabled until a phone is typed).
- **Back Office → Documents → "Where to print — per device"**: for every till / tablet, the printer of each document type. A device without its own choice uses the type's default printer; with neither, the document is still issued and the window says no printer is set for this device. The device is the one chosen in "this device is terminal".
- Receipt, tax invoice and delivery note stay available in the API/settings for the near future; they are not shown in the POS window.

### Pulseem Direct Send API (read from api.pulseem.com/swagger)
- Host `https://api.pulseem.com`, header `APIKey`. SMS: `POST /api/v1/SmsApi/SendSms` with body `{sendId, isAsync, smsSendData:{fromNumber, toNumberList, referenceList, textList}}` (the data is nested – a flat body is answered with "Invalid From Number").
- The sender (name such as *Analyza*, or a number) must be verified in Pulseem → API Settings → *Verification of number to send*.
- WhatsApp: `POST /api/v1/WhatsappApi/SendWhatsAppChat` with `{sendId, waSendData:{fromNumber, toNumberList, textMessage}}`; `fromNumber` is your verified WhatsApp number in international format (setting *WhatsApp sender number*). Free text works only inside the 24-hour chat window; to start a conversation use `/api/v1/WhatsappApi/SendWhatsAppTemplate` (`waSendData:{templateId, fromNumber, variables, toNumberList}`) with an approved template.

## X / Z reports on the thermal printer

The Print button on the Reports page used the browser's print dialog, which does not exist inside the Android app.
It now sends the report to the printer chosen in **Back Office → Documents**: **X report** and **Z report** appear next to the
documents (default printer, copies, and "Where to print — per device"). A closed Z report can be printed again from History.

## Original / copy, aligned amounts, automatic Z

- Every document (receipt, invoice-receipt, tax invoice, delivery note) prints **מקור** (boxed) the first time it comes out of a printer — once in the document's whole life — and **העתק** on every later print. A print that fails (printer off) does not use up the original. Documents that existed before this change count as already printed.
- Amounts on every printed slip stand in one column with the decimal points on one vertical line (123.45 above 43.21 digit under digit).
- Closing the day (Z) prints the Z report by itself on the device's Z printer; a printer problem never undoes the Z (it is shown as a warning, and the report can be printed again from History).
