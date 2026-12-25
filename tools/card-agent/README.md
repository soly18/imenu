# iMenu25 card agent (Verifone VM100 · PAX/Adytech)

A small program for the Windows PC next to the card terminal. It takes card jobs from the iMenu server, runs them on the terminal and reports the result. The card is read on the terminal; this program never sees a card number.

1. In iMenu25: Back office → Card terminals → add "Verifone VM100 … via the card program". Fill the terminal's properties (Shva terminal number, connection, IP, port, device ID), save, then press **Create key** (shown once).
2. Copy `agent.config.example.json` to `agent.config.json` and fill server, terminalId, agentKey (and dllDir for a real terminal). Nothing about the terminal is kept here: it is all read from its properties in iMenu25.
3. Test the connection without a terminal: `node agent.js --mock`, then press the Test button in Card terminals (it turns green) and take a payment: it is approved after 1.5 s (an amount ending .13 is declined).
4. Real terminal (Windows 10/11, Node 18+): `setup.bat` downloads a private 64-bit Node and `koffi` into this folder, `run.bat` starts the agent (`run-mock.bat` = mock). The bridge DLL must match Node: build `PsdkBridge.dll` as **x64** against Verifone's `windows-x64-native-dll-library` package (`PaymentSdk.dll` + `.lib`; same source and `.def` as the 32-bit Delphi build) and put it with `PaymentSdk.dll` in `dllDir`. (A 32-bit bridge + 32-bit Node + `PaymentSdk-x86_32.dll` works too, but is only needed for Delphi 7.) The Verifone files are not included here. Run it as a service (e.g. with nssm) so it starts with Windows.
5. First time on a terminal: press **Prepare terminal** in its properties (sets the device ID in VHQ and downloads the Shva parameters). Without it payments are declined with "Terminal was not initialized". **End of day** runs the deposit.

Log level stays at WARN: PSDK debug logs contain unmasked card data. Tested on a real VM100 (x64 bridge): connect, login and Prepare terminal work; sales not yet confirmed. the server side and the job flow are tested with `--mock`.

## PAX / Adytech terminals (no DLL, no 32-bit Node)
Terminal type "PAX / Adytech terminal (Shva, ADY TPE)". The agent talks to the terminal directly with the TPE's JSON-RPC over HTTPS (`https://<terminal IP>:8443/JTerminal`): sale (`Perform_Transaction`), cancel, end of day (`Perform_Periodic_Update`), status, set-up (`Establish_Terminal`). If an answer is lost after a sale was sent, the agent asks the terminal about its own transaction id (`Is_POS_Trans_Completed`, `Get_POS_Trans_Details`) before reporting, so a retry cannot charge twice. Only the last 4 digits of the card number are ever passed on. Plain Node 18+ is enough (the Verifone DLL is loaded only for Verifone terminals).
The approval number is taken from `issuer_auth_num` (fallback `acquirer_auth_num`); installments use credit_terms 8 with the first payment carrying the remainder — confirm both with Adytech on the first test terminal.

## One agent for every terminal
Set `"terminals": [{ "terminalId": 2, "agentKey": "…" }, { "terminalId": 7, "agentKey": "…" }]` in the config (instead of `terminalId` + `agentKey`) and one agent serves all of them at once (PAX and Verifone together). Verifone jobs run one at a time (one bridge); PAX terminals are independent. `merge-config.bat` builds `agent.all.config.json` from the existing single-terminal files, `run-all.bat` starts it. Z-Credit needs no agent: the server talks to it directly.
