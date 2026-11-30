import assert from 'node:assert/strict';
import {
  FLANGE_FACE_TEXT_CLASS,
  extractFaceFromSku,
  itemCodeFaceInputClass,
  splitItemCodeByFace,
} from './flange-face';

assert.equal(extractFaceFromSku('F-304-SOFF-10K-50A'), 'SOFF');
assert.equal(extractFaceFromSku('M-304-BLRF-20K-100A'), 'BLRF');
assert.equal(extractFaceFromSku('F-304-10K-50A'), null);

const split = splitItemCodeByFace('F-316-SORF-10K-50A');
assert.equal(split.face, 'SORF');
assert.equal(split.faceToken.toUpperCase(), 'SORF');
assert.ok(split.before.includes('F-316-') || split.before.endsWith('-'));
assert.ok(FLANGE_FACE_TEXT_CLASS.SOFF.includes('sky'));
assert.ok(FLANGE_FACE_TEXT_CLASS.SORF.includes('amber'));
assert.ok(FLANGE_FACE_TEXT_CLASS.BLFF.includes('violet'));
assert.ok(FLANGE_FACE_TEXT_CLASS.BLRF.includes('rose'));

assert.equal(itemCodeFaceInputClass('F-304-SOFF-10K-50A'), FLANGE_FACE_TEXT_CLASS.SOFF);
assert.ok(itemCodeFaceInputClass('M-304-10K-50A').includes('amber'));
assert.ok(itemCodeFaceInputClass('F-304-10K-50A', null, { is316: true }).includes('red'));

console.log('flange-face-color.test.ts OK');
