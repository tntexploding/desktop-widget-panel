const assert = require('node:assert/strict');
const test = require('node:test');

const {
  desktopRuntimeCommandFromArguments,
  resolveDesktopRuntimeCommand,
} = require('../dist/main/runtime-command.js');

test('desktop runtime command accepts only the explicit shutdown switch', () => {
  assert.equal(desktopRuntimeCommandFromArguments(['DesktopConsole.exe']), 'show');
  assert.equal(desktopRuntimeCommandFromArguments(['DesktopConsole.exe', '--hidden']), 'show');
  assert.equal(desktopRuntimeCommandFromArguments(['DesktopConsole.exe', '--shutdown']), 'shutdown');
  assert.equal(desktopRuntimeCommandFromArguments(['DesktopConsole.exe', '--shutdown-now']), 'show');
});

test('single-instance shutdown payload takes precedence over ordinary arguments', () => {
  assert.equal(resolveDesktopRuntimeCommand(['DesktopConsole.exe'], { command: 'shutdown' }), 'shutdown');
  assert.equal(resolveDesktopRuntimeCommand(['DesktopConsole.exe'], { command: 'show' }), 'show');
  assert.equal(resolveDesktopRuntimeCommand(['DesktopConsole.exe'], { command: true }), 'show');
  assert.equal(resolveDesktopRuntimeCommand(['DesktopConsole.exe'], null), 'show');
});

test('isolated native profiles require one ordinary absolute local directory argument', () => {
  const path = require('node:path');
  const { desktopUserDataPathFromArguments } = require('../dist/main/runtime-command');
  const profile = path.resolve('output', 'native-profile');
  assert.equal(desktopUserDataPathFromArguments(['app']), undefined);
  assert.equal(desktopUserDataPathFromArguments(['app', '--user-data-dir=' + profile]), profile);
  assert.equal(desktopUserDataPathFromArguments(['app', '--user-data-dir', profile]), profile);
  for (const args of [
    ['--user-data-dir'],
    ['--user-data-dir=relative'],
    ['--user-data-dir=' + path.parse(profile).root],
    ['--user-data-dir=' + profile, '--user-data-dir=' + profile],
    ['--user-data-dir=' + profile + '\0'],
  ]) assert.throws(() => desktopUserDataPathFromArguments(args), /目录/);
});
