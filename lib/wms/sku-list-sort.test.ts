import assert from 'node:assert/strict';
import {
  comparePressureClass,
  parseSkuSortMode,
  sortHeldSizeQtyRows,
  sortSkuRows,
} from '@/lib/wms/sku-list-sort';

assert.equal(parseSkuSortMode(undefined), 'stock');
assert.equal(parseSkuSortMode('size'), 'size');
assert.equal(parseSkuSortMode('a'), 'size');
assert.equal(parseSkuSortMode('qty'), 'qty');
assert.equal(parseSkuSortMode('pressure'), 'pressure');

assert.ok(comparePressureClass('5K', '10K') < 0);
assert.ok(comparePressureClass('10K', '20K') < 0);

const rows = [
  { itemCode: 'A', size: '50A', pressureClass: '20K', onHand: 0 },
  { itemCode: 'B', size: '50A', pressureClass: '10K', onHand: 5 },
  { itemCode: 'C', size: '15A', pressureClass: '10K', onHand: 2 },
  { itemCode: 'D', size: '50A', pressureClass: '10K', onHand: 0 },
];

const stock = sortSkuRows(rows, 'stock').map((r) => r.itemCode);
assert.deepEqual(stock.slice(0, 2).sort(), ['B', 'C']); // 보유>0 먼저
assert.ok(stock.indexOf('B') < stock.indexOf('A'));
assert.ok(stock.indexOf('C') < stock.indexOf('D'));

const qty = sortSkuRows(rows, 'qty').map((r) => r.itemCode);
assert.equal(qty[0], 'B'); // 5
assert.equal(qty[1], 'C'); // 2

const size = sortSkuRows(rows, 'size').map((r) => r.itemCode);
assert.equal(size[0], 'C'); // 보유중 15A first
assert.equal(size[1], 'B'); // 보유중 50A
assert.ok(size.indexOf('B') < size.indexOf('A')); // 0재고는 아래
assert.ok(size.indexOf('B') < size.indexOf('D'));

const pressure = sortSkuRows(rows, 'pressure').map((r) => r.itemCode);
// 보유중(10K) 먼저, 0재고(20K/10K)는 아래
assert.ok(pressure.indexOf('B') < pressure.indexOf('A'));
assert.ok(pressure.indexOf('C') < pressure.indexOf('A'));
assert.ok(pressure.indexOf('B') < pressure.indexOf('D'));

// 수량순 + sortQty (대기) — 1차는 여전히 onHand>0
const pendingish = [
  { itemCode: 'P0', size: '50A', pressureClass: '10K', onHand: 0, sortQty: 99 },
  { itemCode: 'P1', size: '15A', pressureClass: '10K', onHand: 3, sortQty: 1 },
  { itemCode: 'P2', size: '50A', pressureClass: '10K', onHand: 1, sortQty: 50 },
];
const byPendingQty = sortSkuRows(pendingish, 'qty').map((r) => r.itemCode);
assert.deepEqual(byPendingQty, ['P2', 'P1', 'P0']); // 보유중 먼저(onHand desc via sortQty), 0재고 마지막

const held = [
  { size: '50A', onHandTotal: 10 },
  { size: '15A', onHandTotal: 3 },
  { size: '100A', onHandTotal: 20 },
];
const byA = sortHeldSizeQtyRows(held, 'size').map((r) => r.size);
assert.deepEqual(byA, ['15A', '50A', '100A']);
const byQty = sortHeldSizeQtyRows(held, 'qty').map((r) => r.size);
assert.deepEqual(byQty, ['100A', '50A', '15A']);

console.log('sku-list-sort.test.ts ok');
