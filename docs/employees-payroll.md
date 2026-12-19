# Employees, time clock and month report

**Back Office → Employees** has four tabs:
- **Employees** – name, code, ID number, role, PIN (4–6 digits, must be unique: it is also the sign-in), hire date, hourly rate, optional daily norm for one person, fingerprint user number. A changed hourly rate is stored with the date it starts from (rate history); hours before that date keep the old rate.
- **Shifts** – who is in now, every shift of a month, add / correct / delete by hand. A shift that nobody closed is shown open; after *Close a forgotten shift after* hours (default 14, Pay rules) the system closes it at that length and marks it ⚠ until a manager confirms or corrects it.
- **Shabbat & holidays** – the periods paid at rest-day rates. *Fill Shabbat times* creates all weeks of the year from the sunset of the chosen city (no outside service); every week can then be edited, and holidays added by hand.
- **Pay rules** – daily norm (default 8 h), weekly norm (42 h), overtime rates (125 % for the first 2 h, then 150 %), Shabbat / holiday rates (150 %, overtime 175 % / 200 %), city and minutes for Shabbat times, and the fingerprint terminals.

**Time clock:** `/clock` (link on the sign-in page): type the PIN, the screen offers only *Enter shift* or only *Exit shift*. A signed-in employee has the same on the dashboard. In a branch that approves devices, only an approved device can punch by PIN.

**Wage statement:** in the month report, the 🧾 button of an employee (or *All statements*) opens a printable page per employee: days with shifts, hours by pay rate, gross wage and signature lines. It is a gross summary, not a legal payslip.

**Month report:** Reports → *Employees month* (admin / manager). Per employee: days, total hours, hours at each percentage, hourly rate and gross wage; click a row for the days. CSV export. A shift belongs to the day it started. Gross only: no travel, vacation, sick pay or deductions. Check the percentages and norms with your accountant.

**Fingerprint terminals (prepared):** add a terminal in Pay rules → it gets a key. The terminal (or a bridge next to it) calls `POST /api/attendance/device-punch` with header `x-device-key` and body `{ "deviceUserId": "12" }` (optional `time`, `direction`). The user number is matched to the employee's *Fingerprint user number*. A model that has to be polled implements `BiometricDriver` in `backend/src/services/biometric.ts`.
