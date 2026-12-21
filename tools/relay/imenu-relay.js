#!/usr/bin/env node
/*
 * iMenu25 print relay — runs on any PC in the restaurant (Windows / Mac / Linux, Node 18+), next to the printers.
 * It connects OUT to the server (https), asks "any print jobs?" and sends them to the LAN printers (port 9100).
 * Nothing needs to be opened on the router. No packages to install.
 *
 *   node imenu-relay.js                       (reads relay.config.json next to this file)
 *   RELAY_URL=https://pos.example.com RELAY_TOKEN=... node imenu-relay.js
 *
 * relay.config.json: { "server": "https://pos.analyzadata.co.il", "token": "<RELAY_TOKEN of the server>", "ports": [9100] }
 */
'use strict';
const net = require('net');
const dns = require('dns').promises;
const fs = require('fs');
const path = require('path');

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'relay.config.json'), 'utf8')); } catch { /* env only */ }
const SERVER = String(process.env.RELAY_URL || cfg.server || '').replace(/\/+$/, '').replace(/\/api$/, '');
const TOKEN = String(process.env.RELAY_TOKEN || cfg.token || '').trim();
const PORTS = (cfg.ports && cfg.ports.length ? cfg.ports : [9100]).map(Number);
if (!SERVER || !TOKEN) { console.error('Missing server or token: create relay.config.json (see README) or set RELAY_URL and RELAY_TOKEN.'); process.exit(1); }
if (typeof fetch !== 'function') { console.error('Node 18 or newer is required (node -v).'); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString().replace('T', ' ').slice(0, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const H = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

/** The relay only talks to printers inside the restaurant network: a stolen token must not turn it into a way to reach other places. */
function isPrivate(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
}

async function printTo(host, port, data, timeoutMs) {
  if (!PORTS.includes(port)) throw new Error(`Port ${port} is not allowed on this relay`);
  const ip = net.isIP(host) ? host : (await dns.lookup(host, { family: 4 })).address;
  if (!isPrivate(ip)) throw new Error(`${ip} is not a local address`);
  await new Promise((resolve, reject) => {
    const s = new net.Socket(); let done = false;
    const end = (e) => { if (done) return; done = true; s.destroy(); e ? reject(e) : resolve(); };
    s.setTimeout(timeoutMs, () => end(new Error('Printer did not answer (timeout)')));
    s.on('error', end);
    s.connect(port, ip, () => s.write(data, (err) => { if (err) return end(err); s.end(); }));
    s.on('close', () => end());
  });
}

async function report(id, ok, error) {
  for (let i = 0; i < 3; i++) {
    try { await fetch(`${SERVER}/api/relay/result`, { method: 'POST', headers: H, body: JSON.stringify({ id, ok, error }), signal: AbortSignal.timeout(10000) }); return; }
    catch { await sleep(1000); }
  }
}

async function handle(j) {
  try { await printTo(j.host, j.port, Buffer.from(j.data, 'base64'), Math.min(15000, j.timeoutMs || 5000)); log('printed', j.host + ':' + j.port); await report(j.id, true); }
  catch (e) { const m = String((e && e.message) || e); log('FAILED', j.host + ':' + j.port, m); await report(j.id, false, m); }
}

async function main() {
  log('iMenu25 print relay started →', SERVER);
  let lastErr = '';
  for (;;) {
    try {
      const r = await fetch(`${SERVER}/api/relay/poll?wait=25`, { headers: H, signal: AbortSignal.timeout(45000) });
      if (r.status === 401) { if (lastErr !== '401') log('The server refused the token (check relay.config.json)'); lastErr = '401'; await sleep(15000); continue; }
      if (r.status === 503) { if (lastErr !== '503') log('The server has no RELAY_TOKEN set yet'); lastErr = '503'; await sleep(15000); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      if (lastErr) log('connected'); lastErr = '';
      const { jobs } = await r.json();
      await Promise.all((jobs || []).map(handle));
    } catch (e) {
      const m = String((e && e.message) || e);
      if (m !== lastErr) log('cannot reach the server:', m, '- retrying');
      lastErr = m; await sleep(5000);
    }
  }
}
main();
