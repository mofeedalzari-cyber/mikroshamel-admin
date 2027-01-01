const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {runInNewContext} = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const {uniqueBy} = require('../public/radius/operations-core.js');

const script = readFileSync(join(__dirname, '../public/radius/network-shares.js'), 'utf8');

test('one click activates a distinct eligible pair and verifies it with the server', async () => {
  const calls = [];
  const makeControls = () => Object.fromEntries(['shareA', 'shareB', 'shareActivate', 'shareResult', 'shareList']
    .map(id => ['#' + id, {value: ''}]));
  let controls;
  const view = {set innerHTML(_) { controls = makeControls(); }, querySelectorAll: () => []};
  const R = {};
  const window = {};
  let active = false;
  let release;
  const mutationPending = new Promise(resolve => { release = resolve; });
  runInNewContext(script, {window});
  window.registerRadiusNetworkShares({
    R, uniqueBy, view: () => view, isSuper: () => true, $: id => controls[id],
    esc: String, hero: () => '', btn: () => '', pill: () => '', table: () => '',
    toast: () => {}, confirmBox: () => assert.fail('Activation must not open a confirmation dialog'),
    rpc: async (name, args) => {
      calls.push(name);
      if (name === 'cc_nas') return [{owner: 'a', paused: false}, {owner: 'b', paused: false}];
      if (name === 'radius_share_owner_status_v1') {
        return {production_ready: true, links: active ? [{id: 'link', owner_a: 'a', owner_b: 'b', enabled: true}] : []};
      }
      assert.equal(name, 'radius_share_owner_set_v1');
      assert.equal(args.p_owner_a, 'a');
      assert.equal(args.p_owner_b, 'b');
      assert.equal(args.p_enabled, true);
      await mutationPending;
      active = true;
      return {ok: true, enabled: true, id: 'link'};
    }
  });
  await R.shares(() => true);
  const first = controls['#shareA'];
  const second = controls['#shareB'];
  const button = controls['#shareActivate'];
  assert.equal(button.disabled, true);
  first.value = second.value = 'a';
  first.onchange();
  assert.equal(button.disabled, true);
  second.value = 'b';
  second.onchange();
  assert.equal(button.disabled, false);
  const request = button.onclick();
  assert.equal(button.disabled, true);
  await button.onclick();
  release();
  await request;
  assert.equal(calls.filter(name => name === 'radius_share_owner_set_v1').length, 1);
  controls['#shareA'].value = 'b';
  controls['#shareB'].value = 'a';
  controls['#shareB'].onchange();
  assert.equal(controls['#shareActivate'].disabled, true);
  assert.equal(controls['#shareActivate'].textContent, 'المشاركة مفعّلة');
});
