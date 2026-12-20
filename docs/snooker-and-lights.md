# Snooker tables and lights

* **Back Office → Tables**: rooms (tabs), tables dragged where they stand (snaps to a 10 px grid), round / square / long / snooker.
  A snooker table has a price per hour, the light's OpenWebNet address (WHERE), a billing step (1–60 min) and an optional minimum.
* **Light gateway** (same screen, bottom): address, port (20000), numeric password of the BTicino / MyHome gateway. "Try a light" sends a command to any address.
  This is a Node port of `OpenWebNetDLL` (`backend/src/services/openwebnet.ts`): `*99*0##`, challenge/response login, then `*1*<1|0>*<WHERE>##`.
  The computer that runs the **backend** must reach the gateway (same LAN) – a backend in the cloud cannot.
* **Tables screen**: tap a snooker table → Start (clock + light on) / Stop (time added to the bill as one line, light off) / light by hand / open the bill.
  Paying a bill with a table still running stops and bills it first; cancelling the bill stops it without charge.
* Price = real minutes rounded up (at least the minimum), then up to the step, × price per hour ÷ 60.
