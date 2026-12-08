import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bankDetailsProblems } from '../../src/lib/bank';

test('correct UK bank details pass', () => {
  assert.deepEqual(bankDetailsProblems('Name: A Smith | Sort code: 12-34-56 | Account: 12345678'), []);
  assert.deepEqual(bankDetailsProblems('Sort Code 123456, Account Number 1234 5678, Name A Smith'), []);
  assert.deepEqual(bankDetailsProblems('Account name: A Smith | Sort code: 12 34 56 | Account no: 12345678'), []);
});

test('a sort code with 7 digits is caught', () => {
  const p = bankDetailsProblems('Name: A Smith | Sort code: 12-34-567 | Account: 12345678');
  assert.equal(p.length, 1);
  assert.match(p[0], /sort code .* 7 digits, but UK sort codes have 6/);
});

test('an account number with the wrong length is caught', () => {
  const p = bankDetailsProblems('Name: A Smith | Sort code: 12-34-56 | Account: 1234567');
  assert.equal(p.length, 1);
  assert.match(p[0], /account number .* 7 digits, but UK account numbers have 8/);
});

test('missing or unreadable details are flagged', () => {
  assert.match(bankDetailsProblems('')[0], /not set/);
  const p = bankDetailsProblems('Pay A Smith please');
  assert.equal(p.length, 2);
  assert.match(p[0], /Couldn't find a sort code/);
  assert.match(p[1], /Couldn't find an account number/);
});
