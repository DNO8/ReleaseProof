import test from 'node:test';
import assert from 'node:assert/strict';
import { teamCommand } from '../team-engine.mjs';
import { upgradeCheck } from '../upgrade-check.mjs';

test('before any Testnet write require explicit prepare, state and origin',async()=>{
  await assert.rejects(upgradeCheck(['file.wasm','--prepare']),/needs --state and --origin/);
  await assert.rejects(upgradeCheck(['file.wasm','--state','private-state.json']),/only used with explicit --prepare/);
  await assert.rejects(teamCommand(['prepare','private-state.json','https://example.invalid']),/--demo/);
  await assert.rejects(teamCommand(['submit','private-state.json','one.json']),/Incorrect number/);
  await assert.rejects(teamCommand(['notify','private-state.json','external/repo','someone']),/Unknown Team operation/);
});
