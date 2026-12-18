const test = require('node:test');
const assert = require('node:assert/strict');
const { createHyprWhere, sidesOf, socketArgs } = require('../lib/hyprwhere.js');
const { whereOf } = require('../public/preview.js');

const clients = JSON.stringify([
  { pid: 100, workspace: { id: 1, name: '1' }, monitor: 0 },
  { pid: 200, workspace: { id: 13, name: '13' }, monitor: 1 },
]);
const monitors = JSON.stringify([{ id: 1, x: 1920 }, { id: 0, x: 0 }]);
// 10 → 100 (a terminal window); 20 → 30 (tmux server); tmux session s2 is shown by client 40 → 200 (a terminal window)
const parents = { 10: 100, 100: 1, 20: 30, 30: 1, 40: 200, 200: 1 };
const comms = { 30: 'tmux: server' };
const fake = (env = { HYPRLAND_INSTANCE_SIGNATURE: 'x' }) => {
  const asked = [];
  const where = createHyprWhere({
    env, platform: 'linux', now: () => 0,
    run: async (program, args) => {
      asked.push(`${program} ${args.join(' ')}`);
      if (program === 'hyprctl') return args[1] === 'clients' ? clients : monitors;
      if (args.includes('list-panes')) return '20 s2\n21 s1\n';
      if (args.includes('list-clients')) return '40 s2\n';
      return '';
    },
    ppidOf: (pid) => parents[pid] || 1,
    commOf: (pid) => comms[pid] || 'x',
    argsOf: (pid) => (pid === 30 ? ['tmux', '-L', 'claude', '-f', '/dev/null'] : []),
  });
  return { where, asked };
};

test('a terminal claude is found by its window: the workspace, and the screen by where it stands left to right', async () => {
  const { where } = fake();
  assert.deepEqual(await where.locate([10]), { 10: { space: '1', side: '左' } });
});

test('a claude inside tmux is followed to the terminal attached to its session, on the same tmux socket', async () => {
  const { where, asked } = fake();
  assert.deepEqual(await where.locate([20]), { 20: { space: '13', side: '右' } });
  assert.ok(asked.includes('tmux -L claude list-panes -a -F #{pane_pid} #{session_name}'));
});

test('off Hyprland, or with no process, nothing is found and nothing is run', async () => {
  const { where, asked } = fake({});
  assert.deepEqual(await where.locate([10]), {});
  assert.deepEqual(await fake().where.locate([]), {});
  assert.deepEqual(asked, []);
});

test('sides: 左 and 右 by x, 中 between; with one screen none is said', () => {
  assert.deepEqual(sidesOf([{ id: 0, x: 0 }]), {});
  assert.deepEqual(sidesOf([{ id: 2, x: 3840 }, { id: 0, x: 0 }, { id: 1, x: 1920 }]), { 0: '左', 1: '中', 2: '右' });
  assert.deepEqual(socketArgs(['tmux', '-S', '/tmp/s']), ['-S', '/tmp/s']);
  assert.deepEqual(socketArgs(['tmux']), []);
});

test('what the list says of where: a terminal by the desktop workspace and screen, a Flaude tile by Flaude\'s workspace', () => {
  assert.equal(whereOf({ kind: 'session', live: true, where: { space: '13', side: '右' } }), '工作區 13・右');
  assert.equal(whereOf({ kind: 'session', live: true, where: { space: '3', side: '' } }), '工作區 3');
  assert.equal(whereOf({ kind: 'conv', open: true, space: 2 }), 'Flaude 工作區 2');
  assert.equal(whereOf({ kind: 'conv', open: true, outside: 55, where: { space: '4', side: '左' } }), '工作區 4・左');
  assert.equal(whereOf({ kind: 'conv', open: false, space: 2 }), '');
  assert.equal(whereOf({ kind: 'session', live: false }), '');
});
