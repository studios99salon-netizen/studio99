import assert from 'node:assert/strict';
import { test } from 'node:test';
import { broadcastReceipts } from '../worker/message-receipts.ts';

test('counts only active recipients who could receive the broadcast and only their reads', () => {
  const people = [
    { _id: 1, created_at: 10 },
    { _id: 2, created_at: 11 },
    { _id: 3, created_at: 12 },
    { _id: 4, created_at: 13 },
  ];
  const message = { sender_id: 1, created_at: 12, read_by: [1, 2, 4, 5] };
  assert.deepEqual(broadcastReceipts(message, people), { recipients: 2, readBy: 1 });
  assert.deepEqual(broadcastReceipts(message, people.filter((p) => p._id !== 2)), { recipients: 1, readBy: 0 });
});
