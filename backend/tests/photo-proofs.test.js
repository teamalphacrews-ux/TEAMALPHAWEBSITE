const test = require('node:test');
const assert = require('node:assert/strict');
const { taskValues } = require('../utils/productionTask');
const { publicTask } = require('../services/clientProject');
const links = ['https://proofs.example.test/a.jpeg','https://proofs.example.test/b.webp?exp=123'];
const task = { title:'Wedding 1', lead:'a'.repeat(24), clientVisible:true, deliveryType:'Photos', productionStage:'Ready',
  deliveryUrl:'https://proofs.example.test/album', photoProofs:links };

test('only the client-visible ready photo task can expose the curated proofs', () => {
  assert.deepEqual(publicTask(taskValues(task)).photoProofs,links);
  assert.equal(publicTask(task, { showDeliverables:false }).photoProofs, undefined);
  for (const patch of [{ productionStage:'Editing' },{ clientVisible:false }, { lead:null }, { deliveryType:'Album' },
    { deliveryUrl:'' }, { photoProofs:['https://other.example.test/img.png'] }])
    assert.equal(publicTask({ ...task, ...patch }).photoProofs, undefined);
  assert.deepEqual(taskValues({ deliveryType:'Album' },task).photoProofs, []);
  assert.deepEqual(taskValues({ photoProofs:[] },task).photoProofs, []);
  assert.equal(taskValues({ title:'Internal change' },task).photoProofs, undefined);
});

test('proofs are unique, bounded raster images on the same public delivery origin', () => {
  for (const photoProofs of [[links[0],links[0]],['http://proofs.example.test/a.jpg'],['https://someone@proofs.example.test/a.jpg'],
    ['https://proofs.example.test/a.svg'], ['https://proofs.example.test.attacker.test/a.png'],
    ['https://proofs.example.test/a.jpg#secret'],links[0], Array(25).fill(links[0])])
    assert.throws(() => taskValues({ ...task, photoProofs }), { status:400 });
  for (const base of ['https://localhost','https://192.168.1.1','https://gallery.internal'])
    assert.throws(() => taskValues({ ...task, deliveryUrl:base, photoProofs:[base+'/a.jpg'] }), { status:400 });
});
