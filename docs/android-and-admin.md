# Android app, admin panel and themes

## Themes
Day / Night / Default (follows the device). Button in the top bar and on the login screen; remembered per device.

## Admin panel (🛡️ Admin, administrators only)
- **Users** – switch any user (including administrators) on/off, change role, set a new PIN, add users.
  A switched-off user is signed out within seconds, on every device. You cannot switch off / demote yourself
  or the last active administrator.
- **Devices** – every device that signs in is listed (name, platform, last IP, last user, last seen).
  Allow, block, rename or remove it. A blocked device is refused at once.
- **Settings → "New devices need approval"** – when ON, a device that is not *Allowed* cannot be used by staff
  (it shows up as *Waiting*; a red badge on 🛡️ tells you). Administrators can always sign in from a waiting
  device so you can never lock yourself out; blocked devices stay blocked for everyone.
  Turning it OFF allows all waiting devices.
- Emergency reset if every administrator is locked out: `UPDATE branches SET require_device_approval=0;`
  and `UPDATE employees SET is_active=1 WHERE role='admin';`

## Android APK
The web app is wrapped with Capacitor (`frontend/android`, app id `com.imenu25.pos`).
The APK talks to the iMenu25 server over the restaurant Wi-Fi, so the first screen has a **🌐 Server** link:
enter e.g. `http://192.168.1.20:3001`, press *Test*, *Save*. The server must be reachable on that address
(run the backend with `HOST=0.0.0.0`, the default, and allow port 3001 in the firewall).

### Build it (option A – GitHub, no Android tools needed)
Push → GitHub → *Actions* → **Build Android APK** → run → download artifact `iMenu25-debug-apk` → `app-debug.apk`.

### Build it (option B – your Mac)
Requires Android Studio (or JDK 17 + Android SDK).
```bash
cd frontend
npm run android:apk        # → android/app/build/outputs/apk/debug/app-debug.apk
```
### Install on the device
Copy `app-debug.apk` to the device (USB / cloud), open it, allow "install unknown apps". Or with USB debugging:
`adb install -r app-debug.apk`. Needs Android 7+ with a recent *Android System WebView*.

Note: the APK build has not been run in the development sandbox (no Android SDK there); the CI workflow is the
first real build.

## Built-in scale (scale terminals, e.g. Wintec on `/dev/ttySAC4`)

The APK has a native **Scale** plugin: it sets the baud rate (`stty`), reads the serial port and sends the raw bytes to the web app, which finds the weight in them (`frontend/src/utils/scale.ts`, `parseWeight`).
At the register: open an item sold by weight → in the weight window tap the **⚙** → tick *This terminal has a built-in scale*, choose the port / baud rate → **Test**, put something on the scale: the raw data and the detected weight show live.
If the port is refused ("NO_PERMISSION") the vendor's firmware does not let normal apps open it: ask the vendor for the scale SDK / protocol; if the data looks like text but no weight is found, send the raw lines and `parseWeight` is adjusted.

## Weighed items: automatic add and packages (tares)

- **Automatic add (scale terminals):** after the item is chosen, the weight window waits for the scale. When the weight is stable and at least 5 g, the item goes into the order by itself - no OK. The next automatic add waits until the plate has been emptied, so the same goods are never added twice. Typing a weight by hand turns the automatic add off for that window.
- **Packages (Back Office -> Settings -> Packages):** the switch "Work with packages (tares)" at the top decides whether the weight window ever asks for a package (off by default for a branch that has none). On a scale terminal the numpad is folded away; "Type the weight by hand" opens it.
   name, package weight (kg) and package price - the same data as the old `tares` table (imported by the migration when it has rows). When packages exist, the weight window asks "What is the package?" first (nothing is added before you choose; "No package" is one tap).
- **How the package is taken off** (setting in the same card): *by the package price* = the table price is deducted; *by the package weight x item price* = package kg x the item's price per kg is deducted. The deduction is a separate minus line under the item; voiding the weighed item voids its minus line too.
