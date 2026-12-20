import net from 'net';

/**
 * BTicino / Legrand MyHome gateway (OpenWebNet over TCP) — a Node port of the customer's OpenWebNetDLL (C#).
 * Lights are WHO=1, WHAT 1 = on / 0 = off, WHERE = the light's address.
 * Flow: connect → "*99*0##" (command session) → gateway may answer with a nonce "*#<digits>##" →
 *       we answer "*#<hash>##" → "*#*1##" = accepted → send the command → "*#*1##" = done ("*#*0##" = refused).
 */
export interface GatewayCfg { host: string; port: number; password: string }

/** OpenWebNet "open" password hash (identical to CalculatePassword of the DLL). */
export function ownHash(password: string, nonce: string): string {
  const pw = BigInt(password);
  let num1 = 0n, num2 = pw, first = true;
  const M = 0xFFFFFFFFn;
  for (const c of nonce) {
    if (c === '0') num1 = num2;
    else {
      if (first) { num2 = pw; first = false; }
      switch (c) {
        case '1': num1 = (num2 & 0xFFFFFF80n) >> 7n; num2 = num2 << 25n; break;
        case '2': num1 = (num2 & 0xFFFFFFF0n) >> 4n; num2 = num2 << 28n; break;
        case '3': num1 = (num2 & 0xFFFFFFF8n) >> 3n; num2 = num2 << 29n; break;
        case '4': num1 = num2 << 1n; num2 = num2 >> 31n; break;
        case '5': num1 = num2 << 5n; num2 = num2 >> 27n; break;
        case '6': num1 = num2 << 12n; num2 = num2 >> 20n; break;
        case '7': num1 = (num2 & 0x0000FF00n) | ((num2 & 0x000000FFn) << 24n) | ((num2 & 0x00FF0000n) >> 16n); num2 = (num2 & 0xFF000000n) >> 8n; break;
        case '8': num1 = ((num2 & 0x0000FFFFn) << 16n) | (num2 >> 24n); num2 = (num2 & 0x00FF0000n) >> 8n; break;
        case '9': num1 = ~num2; break;
      }
      if (c !== '9') num1 |= num2;
      num2 = num1;
    }
    num1 &= M; num2 &= M;
  }
  return num1.toString();
}

/** Sends one command to the gateway (with the login if it asks for one). Resolves true = accepted. */
export function ownCommand(cfg: GatewayCfg, command: string, timeoutMs = 6000): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: cfg.host, port: cfg.port });
    let buf = '', stage: 'hello' | 'auth' | 'cmd' = 'hello', done = false;
    const finish = (err?: Error, ok = false) => { if (done) return; done = true; clearTimeout(timer); sock.destroy(); err ? reject(err) : resolve(ok); };
    const timer = setTimeout(() => finish(new Error('Gateway timeout')), timeoutMs);
    const sendCmd = () => { stage = 'cmd'; buf = ''; sock.write(command); };
    const step = () => {
      if (stage === 'hello') {
        const nonce = buf.match(/\*#(\d+)##/);
        if (nonce) { stage = 'auth'; buf = ''; sock.write(`*#${ownHash(cfg.password || '0', nonce[1])}##`); return; }
        if (buf.includes('*#*1##')) {            // the gateway let us in without a password … but it may still send a nonce right after; wait a moment
          setTimeout(() => { if (stage === 'hello') { if (/\*#\d+##/.test(buf)) step(); else sendCmd(); } }, 400);
        }
      } else if (stage === 'auth') {
        if (buf.includes('*#*1##')) sendCmd();
        else if (buf.includes('*#*0##')) finish(new Error('Gateway refused the password'));
      } else if (stage === 'cmd') {
        if (buf.includes('*#*1##')) finish(undefined, true);
        else if (buf.includes('*#*0##')) finish(undefined, false);
      }
    };
    sock.setEncoding('ascii');
    sock.on('data', (d: string) => { buf += d; step(); });
    sock.on('error', (e) => finish(e));
    sock.on('close', () => finish(new Error('Gateway closed the connection')));
    sock.on('connect', () => sock.write('*99*0##'));
  });
}

export const lightCommand = (who: string, what: 0 | 1, where: string) => `*${who}*${what}*${where}##`;
