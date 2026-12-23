import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agenda,protocol,random} from './d4-experiment';
import {d4Operations} from './d4-authority';
test('frozen agendas preserve all operations and reproduce independently of timing',()=>{
  assert.equal(protocol.pairedBlocks,300);assert.equal(protocol.cyclesPerArm,3);
  assert.deepEqual(agenda(42),agenda(42));assert.notDeepEqual(agenda(42),agenda(43));
  for(const cycle of agenda(42))assert.deepEqual([...cycle].sort(),[...d4Operations].sort());
  const a=random(10),b=random(10);for(let i=0;i<100;i++)assert.equal(a(),b());
});
