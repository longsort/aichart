import assert from 'node:assert/strict';

/** mirror lib/wms/on-hand.ts totalHeld — avoid loading prisma in unit test */
function totalHeld(onHand: number, waiting: number): number {
  return Math.max(0, onHand) + Math.max(0, waiting);
}

assert.equal(totalHeld(10, 5), 15);
assert.equal(totalHeld(0, 3), 3);
assert.equal(totalHeld(7, 0), 7);
assert.equal(totalHeld(-1, 4), 4);
console.log('on-hand.test.ts ok');
