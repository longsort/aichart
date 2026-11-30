import assert from 'node:assert/strict';
import { plainFinishedToSoffCode } from '@/lib/wms/plain-to-soff-code';

assert.equal(plainFinishedToSoffCode('F-304-10K-125A'), 'F-304-SOFF-10K-125A');
assert.equal(plainFinishedToSoffCode('F-304-10K-50A'), 'F-304-SOFF-10K-50A');
assert.equal(plainFinishedToSoffCode('F-316-20K-80A'), 'F-316-SOFF-20K-80A');
assert.equal(plainFinishedToSoffCode('F-304-Class150-100A'), 'F-304-SOFF-Class150-100A');
assert.equal(plainFinishedToSoffCode('F-304-SOFF-10K-125A'), null);
assert.equal(plainFinishedToSoffCode('F-304-SORF-10K-50A'), null);
assert.equal(plainFinishedToSoffCode('M-304-10K-50A'), null);
assert.equal(plainFinishedToSoffCode('F-WN-5K-32A'), null);
console.log('plain-to-soff.test.ts ok');
