'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {reserve} = require('./coordinate.cjs');
test('collision rollback, no foreign releases and independent Git claim', () => {
  const dir = fs.mkdtempSync(path.join(path.resolve(__dirname, '../..'), 'coord-'));
  try {
    const a = reserve(dir, 'claim', ['one','Doc.md','@git']);
    assert.throws(() => reserve(dir, 'claim', ['two','a.md','doc.md']));
    assert.equal(reserve(dir,'list').length, 2);
    assert.throws(() => reserve(dir, 'release', ['two','doc.md']));
    reserve(dir, 'release', [a.claim,'doc.md','@git']);
    assert.deepEqual(reserve(dir,'list'), []);
  } finally { fs.rmdirSync(dir); }
});

test('a partial record warns without hiding valid claims or taking ownership', () => {
  const dir = fs.mkdtempSync(path.join(path.resolve(__dirname, '../..'), 'coord-'));
  const file = path.join(dir, 'a'.repeat(64)+'.json');
  try {
    fs.writeFileSync(file, '{', {flag:'wx'});
    const good = reserve(dir,'claim',['task','safe.md']);
    const rows = reserve(dir,'list');
    assert(rows.some(r => r.file === 'safe.md'));
    assert(rows.some(r => r.record === path.basename(file) && r.warning));
    assert.equal(fs.readFileSync(file,'utf8'),'{');
    reserve(dir,'release',[good.claim,'safe.md']);
  } finally { fs.unlinkSync(file); fs.rmdirSync(dir); }
});
