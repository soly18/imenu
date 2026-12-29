# Back-office modules (inside iMenu25)

Extra modules of the Back Office, built in the same stack as the rest of iMenu25 (React + Node/Express + MySQL), stored in this repository and backed up with it.
Every module is switched on in **Settings → Modules**; a module that is off shows nothing anywhere. Screens are made for tablets (keypad, chips, no keyboard unless a name must be typed).

| Phase | Module | Content | State |
|---|---|---|---|
| 1a | Inventory | items, suppliers, stock movements (receive, waste, count), low-stock flag, stock value | done |
| 1b | Purchasing | purchase orders (manual, standing), manager approval, send by WhatsApp / email | done |
| 1c | Goods receiving | delivery note against the order, shortages, partial delivery, price change, credit requests | done |
| 1d | Lots and expiry | expiry per lot, pull the oldest first, expiry alerts | done (expiry on receipt, alerts; oldest-first picking comes with recipes) |
| 1e | Stock count | per warehouse, approval, value; transfers between warehouses | done (single warehouse; transfers later) |
| 2a | Recipes and costing | dish recipe (recipe inside recipe, waste %), cost per dish, suggested price | done |
| 2b | Sales link | every closed order lowers stock by the recipe; gross profit per dish / day | done (stock is lowered when an order is paid; refunds after payment come later) |
| 2c | Leak detection, menu analysis | theoretical vs counted stock; promote / re-price / remove | |
| 3a | Staff scheduling | shifts, swaps, leave requests (clock-in and payroll already exist) | |
| 3b | Finance | supplier payments, budgets, profit and loss, export for the accountant | |
| 4 | B2B customers and production | quotes, delivery notes, credit and cheques, batches | |

Rules: no new infrastructure (MySQL only), VAT per item (vegetables and fruit exempt by default), cost is frozen at the moment of receiving, a missing quantity stops instead of going negative.
