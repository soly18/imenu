# iMenu25 card agent (Verifone, Shva/Ashrait)

A small program for the Windows PC next to the card terminal. It takes card jobs from the iMenu server, runs them on the terminal and reports the result. The card is read on the terminal; this program never sees a card number.

1. In iMenu25: Back office → Card terminals → add "Verifone VM100 … via the card program". Fill the terminal's properties (Shva terminal number, connection, IP, port, device ID), save, then press **Create key** (shown once).
2. Copy `agent.config.example.json` to `agent.config.json` and fill server, terminalId, agentKey (and dllDir for a real terminal). Nothing about the terminal is kept here: it is all read from its properties in iMenu25.
3. Test the connection without a terminal: `node agent.js --mock`, then press the Test button in Card terminals (it turns green) and take a payment: it is approved after 1.5 s (an amount ending .13 is declined).
4. Real terminal (Windows 10/11, **32-bit** Node 18+): `npm install koffi`, copy `PsdkBridge.dll`, `PaymentSdk-x86_32.dll` (from your Verifone package, not included here) into `dllDir`, install the Visual C++ 2015-2022 x86 runtime, run `node agent.js`. Run it as a service (e.g. with nssm) so it starts with Windows.
5. First time on a terminal: press **Prepare terminal** in its properties (sets the device ID in VHQ and downloads the Shva parameters). Without it payments are declined with "Terminal was not initialized". **End of day** runs the deposit.

Log level stays at WARN: PSDK debug logs contain unmasked card data. The real-DLL part has not been run against a terminal yet; the server side and the job flow are tested with `--mock`.
