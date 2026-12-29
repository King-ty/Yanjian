import test from 'node:test';
import assert from 'node:assert/strict';
import { evalIos } from '../../scripts/qa/ios-sim.mjs';

const simulator = '00000000-0000-0000-0000-000000000000';

test('iOS QA rejects HTTP errors before evaluating their bodies as results', async (t) => {
  const responses = [
    Response.json({ error: 'invalid qa eval header' }, { status: 400 }),
    new Response('not JSON', { status: 503 }),
  ];
  const request = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (const status of [400, 503]) {
    await assert.rejects(evalIos(simulator, 'return true;'), {
      message: 'iOS QA endpoint returned HTTP ' + status,
    });
  }
  assert.equal(request.mock.callCount(), 2, 'never replay a potentially mutating script');
});

test('iOS QA keeps valid JS results and reports evaluation failures separately', async (t) => {
  const results = [false, 0, null, { error: 'application value' }, { __qaError: 'illustration' }];
  t.mock.method(globalThis, 'fetch', async () => Response.json(results.shift()));
  for (const result of results.slice(0, 4)) {
    assert.deepEqual(await evalIos(simulator, 'return null;'), result);
  }
  await assert.rejects(evalIos(simulator, 'throw Error()'), /iOS JS eval failed/);
});
