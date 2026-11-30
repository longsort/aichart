import assert from 'node:assert/strict';
import { isFinishedGoodsPendingItem } from './pending-inbound-scope';

assert.equal(isFinishedGoodsPendingItem({ materialType: 'SCS304', itemCode: 'F-304-10K-50A' }), true);
assert.equal(isFinishedGoodsPendingItem({ materialType: 'SCS316', itemCode: 'F-316-10K-50A' }), true);
assert.equal(isFinishedGoodsPendingItem({ materialType: 'SEMI_RAW', itemCode: 'M-304-10K-50A' }), false);
assert.equal(isFinishedGoodsPendingItem({ materialType: 'SCS304', itemCode: 'M-304-10K-50A' }), false);
assert.equal(isFinishedGoodsPendingItem({ materialType: '', itemCode: 'M-x' }), false);
assert.equal(isFinishedGoodsPendingItem({ materialType: 'SCS304', itemCode: 'X-1' }), true);

console.log('pending-inbound-finished.test.ts OK');
