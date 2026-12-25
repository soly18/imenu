import crypto from 'crypto';
import { pool } from '../db/connection';

/**
 * Card terminals that sit on the restaurant's own network (Verifone VM100 …) cannot be reached from the cloud server. A small "card agent" program on a
 * PC in the restaurant asks the server for work, talks to the terminal, and sends the result back. This file is the server side of that queue.
 * Safety: a job nobody picked up in a few seconds is EXPIRED, so an agent that comes online later can never charge a customer who has already left.
 */
const seen = new Map<number, number>();           // terminal id -> last time its agent asked for work
export const agentSeen = (terminalId: number) => seen.get(terminalId) || 0;
export const agentOnline = (terminalId: number) => Date.now() - agentSeen(terminalId) < 60_000;
export const touchAgent = (terminalId: number) => seen.set(terminalId, Date.now());
export const newAgentToken = () => crypto.randomBytes(24).toString('hex');
export function tokenOk(given: string, stored: string) {
  const a = Buffer.from(String(given || '')), b = Buffer.from(String(stored || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AgentResult { approved: boolean; authResult?: string; uid?: string; authCode?: string; last4?: string; brand?: string; message?: string; raw?: any; slip?: any }

/** Queue a job for the terminal's agent and wait for its answer. */
export async function runAgentJob(o: { branchId: number; terminalId: number; cardPaymentId?: number; kind: string; payload: any; pickupMs?: number; answerMs?: number }): Promise<AgentResult> {
  const [ins]: any = await pool.execute('INSERT INTO card_agent_jobs (branch_id, terminal_id, card_payment_id, kind, payload) VALUES (?, ?, ?, ?, ?)',
    [o.branchId, o.terminalId, o.cardPaymentId ?? null, o.kind, JSON.stringify(o.payload)]);
  const id = ins.insertId, t0 = Date.now(), pickup = o.pickupMs ?? 15_000, answer = o.answerMs ?? 120_000;
  for (;;) {
    await sleep(400);
    const [[j]]: any = await pool.execute('SELECT status, result FROM card_agent_jobs WHERE id = ?', [id]);
    if (j.status === 'done') return JSON.parse(j.result || '{}');
    if (j.status === 'failed') throw Object.assign(new Error(JSON.parse(j.result || '{}').message || 'The card agent reported an error'), { code: 'AGENT_ERROR' });
    if (j.status === 'queued' && Date.now() - t0 > pickup) {
      const [u]: any = await pool.execute("UPDATE card_agent_jobs SET status = 'expired' WHERE id = ? AND status = 'queued'", [id]);
      if (u.affectedRows) throw Object.assign(new Error('The card agent in the restaurant is not answering — check that the card program is running on the PC next to the terminal'), { code: 'AGENT_OFFLINE' });
    }
    if (j.status === 'taken' && Date.now() - t0 > pickup + answer) {
      await pool.execute("UPDATE card_agent_jobs SET status = 'expired' WHERE id = ? AND status = 'taken'", [id]);
      // the terminal may have approved: the cashier must check on the terminal before charging again
      throw Object.assign(new Error('UNKNOWN RESULT — no answer from the terminal. Check the terminal / its last receipt before charging again'), { code: 'RESULT_UNKNOWN' });
    }
    if (j.status === 'expired') throw Object.assign(new Error('The card agent did not answer'), { code: 'AGENT_OFFLINE' });
  }
}
