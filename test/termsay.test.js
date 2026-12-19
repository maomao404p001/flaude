const test = require('node:test');
const assert = require('node:assert/strict');
const { createTermSay, ASKING_THERE, NOT_TMUX } = require('../lib/termsay');

// A claude (pid 30) under a shell (20) that is pane %3's own process; pid 99 is in no pane.
const PARENTS = { 30: 20, 20: 1, 99: 1 };

function rig({ screen = '❯ \n  ⏵⏵ auto mode on', holder = { pid: 30 } } = {}) {
  const calls = [];
  const tmux = async (args) => {
    calls.push(args);
    if (args[0] === 'list-panes') return '%1 5\n%3 20\n';
    if (args[0] === 'capture-pane') return screen;
    return '';
  };
  const say = createTermSay({ holder: () => holder, tmux, parent: (pid) => PARENTS[pid] || 0, wait: async () => undefined });
  return { say, calls };
}

test('words for a conversation in a terminal are pasted into its tmux pane, then Enter', async () => {
  const r = rig();
  assert.deepEqual(await r.say.say('c-1', '  看一下\n第二行 '), { ok: true });
  assert.deepEqual(r.calls.slice(2), [
    ['set-buffer', '-b', 'flaude-phone', '--', '看一下\n第二行'],
    ['paste-buffer', '-p', '-d', '-b', 'flaude-phone', '-t', '%3'],
    ['send-keys', '-t', '%3', 'Enter'],
  ]);
});

test('nothing is typed while claude asks its own question there: Enter would answer it', async () => {
  const r = rig({ screen: ' Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel' });
  assert.deepEqual(await r.say.say('c-1', '好'), { error: ASKING_THERE });
  assert.equal(r.calls.some((args) => args[0] === 'send-keys' || args[0] === 'paste-buffer'), false);
});

test('a claude in no tmux pane, or in no terminal, is said so', async () => {
  assert.deepEqual(await rig({ holder: { pid: 99 } }).say.say('c-1', '嗨'), { error: NOT_TMUX });
  assert.ok((await rig({ holder: null }).say.say('c-1', '嗨')).error);
  assert.ok((await rig().say.say('c-1', '   ')).error, 'nothing to say');
});

test('stop is Esc in that pane', async () => {
  const r = rig();
  assert.deepEqual(await r.say.stop('c-1'), { ok: true });
  assert.deepEqual(r.calls.at(-1), ['send-keys', '-t', '%3', 'Escape']);
});

test('a session a Claude app opened gets that app\'s address; any other process none', () => {
  const { appLinkOf } = require('../lib/termsay');
  const args = (...a) => () => a.join('\0');
  assert.equal(appLinkOf(5, args('claude', '--print', '--session-id', 'cse_016KF7tEfEQxmHnMC7UFNWcE', '--resume=x')), 'https://claude.ai/code/session_016KF7tEfEQxmHnMC7UFNWcE');
  assert.equal(appLinkOf(5, args('claude', '--session-id', '6e5ca192-dcfc-56ce-9d08-8422cbfacfca')), '');
  assert.equal(appLinkOf(5, () => { throw new Error('gone'); }), '');
});
