const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../extension/core.js');
const { ops } = Core;

const info = (id, extra) => ({ id, title: `Case ${id}`, cite: '1 US 1', court: 'Supreme Court', year: '1900', ...extra });

test('addTopic creates a path once, ignoring case', () => {
  const lib = Core.empty();
  const a = ops.addTopic(lib, { names: ['Patents', 'Eligibility'] });
  const b = ops.addTopic(lib, { names: ['patents', 'ELIGIBILITY'] });
  assert.equal(a, b);
  assert.equal(lib.topics.length, 2);
  assert.equal(Core.path(lib, a), 'Patents › Eligibility');
});

test('unchecking the last topic removes a case unless it has a note', () => {
  const lib = Core.empty();
  const topicId = ops.addTopic(lib, { names: ['A'] });
  ops.setCaseTopic(lib, { info: info('1'), topicId, on: true });
  ops.setCaseTopic(lib, { info: info('2'), topicId, on: true });
  ops.setNote(lib, { id: '2', note: 'important' });
  for (const id of ['1', '2']) ops.setCaseTopic(lib, { info: info(id), topicId, on: false });
  assert.deepEqual(Object.keys(lib.cases), ['2']);
  assert.deepEqual(lib.cases['2'].topics, []);
});

test('full details replace shortened ones, never the reverse', () => {
  const lib = Core.empty();
  const topicId = ops.addTopic(lib, { names: ['A'] });
  ops.setCaseTopic(lib, { info: info('1', { title: 'Alice Corp. v. CLS…' }), topicId, on: true });
  ops.updateDetails(lib, { info: info('1', { title: 'Alice Corp. v. CLS Bank' }) });
  ops.updateDetails(lib, { info: info('1', { title: 'Alice…' }) });
  assert.equal(lib.cases['1'].title, 'Alice Corp. v. CLS Bank');
});

test('moveTopic orders siblings and refuses loops and duplicates', () => {
  const lib = Core.empty();
  const [a, b, c] = ['A', 'B', 'C'].map((n) => ops.addTopic(lib, { names: [n] }));
  ops.moveTopic(lib, { id: c, parent: null, before: a });
  assert.deepEqual(Core.children(lib, null).map((t) => t.name), ['C', 'A', 'B']);
  ops.moveTopic(lib, { id: b, parent: a });
  assert.throws(() => ops.moveTopic(lib, { id: a, parent: b }), /inside itself/);
  ops.addTopic(lib, { names: ['b'] });
  assert.throws(() => ops.moveTopic(lib, { id: b, parent: null }), /already/);
  assert.equal(Core.topic(lib, b).parent, a);
});

test('deleting a topic keeps its cases', () => {
  const lib = Core.empty();
  const child = ops.addTopic(lib, { names: ['A', 'B'] });
  ops.setCaseTopic(lib, { info: info('1'), topicId: child, on: true });
  ops.deleteTopic(lib, { id: lib.topics[0].id });
  assert.equal(lib.topics.length, 0);
  assert.deepEqual(lib.recent, []);
  assert.deepEqual(lib.cases['1'].topics, []);
});

test('import merges, round-trips, and survives bad data', () => {
  const lib = Core.empty();
  const topicId = ops.addTopic(lib, { names: ['A', 'B'] });
  ops.setCaseTopic(lib, { info: info('1'), topicId, on: true });
  const backup = structuredClone(lib);
  ops.setNote(lib, { id: '1', note: 'mine' });
  backup.cases['1'].note = 'theirs';
  assert.deepEqual(ops.importLibrary(lib, { data: backup }), { topics: 0, cases: 0 });
  assert.equal(lib.cases['1'].note, 'mine');

  const other = Core.empty();
  ops.addTopic(other, { names: ['a'] });
  assert.deepEqual(ops.importLibrary(other, { data: backup }), { topics: 1, cases: 1 });
  assert.equal(Core.path(other, other.cases['1'].topics[0]), 'a › B');

  const data = {
    version: 1,
    topics: [{ id: 'x', name: 'X', parent: 'y' }, { id: 'y', name: 'Y', parent: 'x' }, null],
    cases: { bad: { id: 'javascript:alert(1)' }, 5: { id: '5', topics: ['x', 'nope'] } },
  };
  assert.deepEqual(ops.importLibrary(other, { data }), { topics: 0, cases: 1 });
  assert.deepEqual(other.cases['5'].topics, []);
  assert.throws(() => ops.importLibrary(other, { data: { hello: 1 } }), /backup/);
});
