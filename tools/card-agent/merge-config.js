// Merges the single-terminal config files into agent.all.config.json (one agent for every terminal). Run by merge-config.bat; reads and writes only local files.
const fs = require('fs'), path = require('path');
const files = process.argv.slice(2).filter((f) => f.endsWith('.json'));
let out = null; const terminals = [];
for (const f of files) {
  const c = JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
  if (!out) out = { server: c.server, dllDir: c.dllDir, storageFile: c.storageFile };
  else { out.dllDir = out.dllDir || c.dllDir; out.storageFile = out.storageFile || c.storageFile; }
  for (const t of c.terminals || [{ terminalId: c.terminalId, agentKey: c.agentKey }]) if (t.terminalId && !terminals.some((x) => x.terminalId === t.terminalId)) terminals.push({ terminalId: t.terminalId, agentKey: t.agentKey });
}
if (!out || !terminals.length) { console.log('Nothing to merge'); process.exit(1); }
fs.writeFileSync(path.join(__dirname, 'agent.all.config.json'), JSON.stringify({ ...Object.fromEntries(Object.entries(out).filter(([, v]) => v)), terminals }, null, 2));
console.log('Wrote agent.all.config.json with terminals:', terminals.map((t) => '#' + t.terminalId).join(', '));
