import assert from 'node:assert/strict';
import {classifyDeficiency} from '../b23-deficiency-classifier.mjs';
const cases=[
 ['exposed live wires on pump motor','red'],
 ['brakes not holding on loader','red'],
 ['hydraulic leak spraying near hot exhaust','red'],
 ['upper left light assembly hanging from bracket','orange'],
 ['headlight broken','orange'],
 ['brakes repaired and tested','yellow']
];
for(const [description,expected] of cases)assert.equal(classifyDeficiency(description).severity,expected,description);
assert.equal(classifyDeficiency('brakes repaired and tested','red').severity,'red','No automatic downgrade');
assert.equal(classifyDeficiency('exposed live wires','yellow').stopUseReview,true);
console.log('Deficiency classification advisory tests passed');

for (const [description, level] of [
 ['Failed service brakes, fictional test only', 'red'],
 ['Inoperative parking brake', 'red'],
 ['Non-functional brakes', 'red'],
 ['Failed brake light', 'yellow'],
 ['Failed service brake indicator', 'yellow'],
 ['Service brakes were repaired and verified successfully.', 'yellow'],
]) assert.equal(classifyDeficiency(description, 'yellow').suggested,level,description);
