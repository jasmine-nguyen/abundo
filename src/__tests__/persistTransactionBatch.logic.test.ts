// WHIT-292 — unit tests for the extracted persistTransactionBatch helper (context.tsx).
// The provider suites prove the two writers still behave; this pins the shared helper's
// own chunk/reconcile math directly through the real request step: the wire body, the
// 100-row chunk boundary, reconcile BY id (not array position), and every failed-id path
// (rejected chunk, not_found status, no sign-in token).
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

jest.mock('../auth', () => require('./support/authMock').authMockModule());
import { persistTransactionBatch } from '../context';
import { installFakeServer } from './support/fakeServer';
import { apiContract as contract, UPDATED } from './support/apiContract';
import { resetAuth, setAuthToken } from './support/authMock';
import { colesTxn } from './factory';

const server = installFakeServer();

beforeEach(() => resetAuth());

// Server "everything updated" reply for a given chunk of ids.
const allUpdated = (ids: string[]) => ({ results: ids.map((id) => ({ id, status: UPDATED })) });
// Category-only updates filing each id under 'coffee' (the shape every bulk save shares).
const filing = (ids: string[]) => ids.map((id) => ({ id, category: 'coffee' }));
// The `updates` of every batch save the app sent, in order.
const batches = () => server.sent('PATCH', '/transactions')
  .map((r) => (r.body as { updates: { id: string; category: string }[] }).updates);

describe('persistTransactionBatch', () => {

  it.each([
    [100, [100]],
    [101, [100, 1]],
    [150, [100, 50]],
  ])('splits %i ids into TRANSACTION_BATCH_LIMIT chunks %j and marks all saved', async (count, chunks) => {
    const ids = Array.from({ length: count }, (_, i) => `t${i}`);

    const out = await persistTransactionBatch(filing(ids), []);

    expect(batches().map((updates) => updates.length)).toEqual(chunks);
    expect(out.failedIds).toEqual([]);
    expect(out.savedIds.size).toBe(count);
  });

  it('reconciles saved ids BY id, not array position', async () => {
    // Server reports ids out of order and omits one; only reported-updated ids are saved.
    server.once('PATCH', '/transactions', {
      body: { results: [{ id: 'b', status: UPDATED }, { id: 'a', status: UPDATED }] },
    });

    const out = await persistTransactionBatch(filing(['a', 'b', 'c']), []);

    expect([...out.savedIds].sort()).toEqual(['a', 'b']);
    expect(out.failedIds).toEqual(['c']); // never returned updated -> failed
  });

  it('treats a rejected chunk as all-failed, preserving input order', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `t${i}`);
    server.once('PATCH', '/transactions', { body: allUpdated(ids.slice(0, 100)) }); // first 100 ok
    server.once('PATCH', '/transactions', 'dropped');                                // last 50 rejects

    const out = await persistTransactionBatch(filing(ids), []);

    expect(out.failedIds).toEqual(ids.slice(100)); // exactly the rejected chunk's ids, in order
    expect(out.savedIds.size).toBe(100);
  });

  it('sends the shared sample request and reads its reply: updated ids are saved, the not_found id failed', async () => {
    server.once('PATCH', '/transactions', { body: contract.batchCategory.response });
    const cached = [colesTxn({ transaction_id: 't1', account_id: 'a' })];

    const out = await persistTransactionBatch(filing(['t1', 't2', 't3']), cached);

    expect(server.sent('PATCH', '/transactions')[0].body).toEqual(contract.batchCategory.request);
    expect([...out.savedIds]).toEqual(['t1', 't3']);
    expect(out.failedIds).toEqual(['t2']);
  });

  it('sends one PATCH /transactions carrying each id, the chosen category and the cached charge\'s account', async () => {
    // ABU-57: the account lets the server skip its lookup; an id not in the cache goes without one.
    const cached = [colesTxn({ transaction_id: 'a', account_id: 'acct-anz' })];

    await persistTransactionBatch(filing(['a', 'b']), cached);

    expect(server.requests()).toEqual([{
      method: 'PATCH',
      path: '/transactions',
      body: { updates: [{ id: 'a', category: 'coffee', account_id: 'acct-anz' }, { id: 'b', category: 'coffee' }] },
    }]);
  });

  it('with no sign-in token nothing is sent and every id comes back failed (no throw)', async () => {
    setAuthToken(undefined);

    const out = await persistTransactionBatch(filing(['a', 'b']), []);

    expect(server.requests()).toEqual([]);
    expect(out.failedIds).toEqual(['a', 'b']);
  });
});
