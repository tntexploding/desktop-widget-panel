// Windows launcher regression: a shell exiting does not prove its console closed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

assert.equal(process.platform, 'win32', 'Launcher verification requires Windows');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output/playwright/launcher');
fs.mkdirSync(output, { recursive: true });
const run = fs.mkdtempSync(path.join(output, 'run-'));
const terminal = path.join(__dirname, 'verify-launcher-console.ps1');
const profiles = ['cmd profile with spaces', 'npm profile with spaces'].map(name => path.join(run, name));
const report = { run, startedAt: new Date().toISOString(), checks: [], cases: [] };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const session = profile => {
  try { return JSON.parse(fs.readFileSync(path.join(profile, 'runtime-session.json'), 'utf8')); }
  catch { return null; }
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = name => { report.checks.push(name); console.log('PASS ' + name); };
async function until(predicate, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = predicate();
    if (result) return result;
    await wait(100);
  }
  throw new Error('Timed out: ' + label);
}
function write(profile, name, data) {
  const file = path.join(profile, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}
const config = JSON.parse(fs.readFileSync(path.join(root, 'config/personal.example.json'), 'utf8'));
config.agenda = {};
config.quickLaunch = { items: [] };
config.qqRuntime.enabled = false;
config.informationAggregation.enabled = false;
config.informationAggregation.groups = [];
config.briefRelay.enabled = false;
config.briefRelay.autoSync.enabled = false;
for (const profile of profiles) {
  write(profile, 'personal-config.json', config);
  write(profile, 'runtime-settings.json', {
    schemaVersion: 1, onboardingVersion: 1, launchAtLogin: false,
    automaticDailyBackup: false, startHidden: false,
  });
  write(profile, 'panel-data/assistant-control/state.json', {
    schemaVersion: 1, settings: { reminders: { enabled: false }, globalShortcut: { enabled: false } }, records: [],
  });
}
async function command(file, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Control command timed out: ' + file)); }, 30000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}
async function launchCase(kind, action, profile) {
  const id = report.cases.length;
  const marker = path.join(run, 'case-' + id + '-terminal.json');
  const metadata = path.join(run, 'case-' + id + '.json');
  fs.writeFileSync(metadata, JSON.stringify({ root, kind, action, profile, marker, hidden: kind === 'npm' }));
  const quote = text => "'" + text.replaceAll("'", "''") + "'";
  const args = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + terminal + '" -CaseFile "' + metadata + '"';
  // A fresh console must exist, and its actual conhost process must then end.
  const script = '$p = Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList ' + quote(args) +
    ' -PassThru; if (-not $p.WaitForExit(25000)) { $p.Kill(); throw "Test console timed out" }; exit $p.ExitCode';
  const result = await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  const details = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : {};
  const item = { kind, action, ...result, terminal: details };
  report.cases.push(item);
  assert.equal(result.code, 0, JSON.stringify(item));
  assert.equal(details.exitCode, 0, JSON.stringify(item));
  assert.ok(details.console > 0, 'A real console must exist during the test');
  assert.ok(details.consoleHosts?.length > 0, 'Identify its actual console host by parent PID');
  assert.equal(alive(details.pid), false, 'The launcher shell has exited');
  if (action === 'start') {
    assert.ok(!details.consoleClients.includes(details.appPid), 'Resident app must not attach to the launcher console');
    assert.deepEqual(details.consoleClients, [details.pid], 'No app subprocess may remain attached either');
  }
  await until(() => details.consoleHosts.every(pid => !alive(pid)), 'actual console host termination');
  return details;
}
async function resident(profile) {
  const state = await until(() => {
    const value = session(profile);
    return value && !value.cleanExit && alive(value.pid) && value;
  }, 'resident app startup');
  await wait(3000);
  assert.ok(alive(state.pid), 'App survives after the console host is gone');
  return state;
}
async function main() {
  await launchCase('cmd', 'start', profiles[0]);
  const cmdApp = await resident(profiles[0]);
  check('Start CMD: no console attachment; shell and conhost exit while visible app survives');
  await launchCase('npm', 'start', profiles[1]);
  const npmApp = await resident(profiles[1]);
  check('npm start -Hidden: no console attachment; shell and conhost exit while app survives');

  await launchCase('cmd', 'stop', profiles[1]);
  await until(() => !alive(npmApp.pid), 'Stop CMD shutdown');
  assert.equal(session(profiles[1]).cleanExit, true);
  assert.ok(alive(cmdApp.pid), 'Other isolated profile remains running');
  check('Stop CMD ends the npm-started app cleanly and preserves the other profile');
  await launchCase('npm', 'stop', profiles[0]);
  await until(() => !alive(cmdApp.pid), 'npm stop shutdown');
  assert.equal(session(profiles[0]).cleanExit, true);
  check('npm stop ends the CMD-started app cleanly from a fresh console');

  await launchCase('npm', 'stop', profiles[0]);
  assert.equal(session(profiles[0]).pid, cmdApp.pid);
  assert.equal(session(profiles[0]).cleanExit, true);
  check('Repeated stop succeeds without starting a resident app');
  report.finishedAt = new Date().toISOString();
}
main().catch(error => {
  report.failure = error.stack;
  process.exitCode = 1;
  console.error(error);
}).finally(async () => {
  // Use only our isolated profiles, and request normal shutdown even on failure.
  for (const profile of profiles) {
    const state = session(profile);
    if (!state || !alive(state.pid)) continue;
    const result = await command('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(__dirname, 'desktop-console.ps1'), '-Action', 'stop', '-UserDataDirectory', profile,
    ]).catch(error => ({ error: error.message }));
    report.cleanup = (report.cleanup || []).concat({ profile, ...result });
    await until(() => !alive(state.pid), 'isolated cleanup').catch(error => {
      report.cleanupFailure = error.message;
      process.exitCode = 1;
    });
  }
  fs.writeFileSync(path.join(run, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(output, 'latest.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('Launcher report: ' + path.join(run, 'report.json'));
});
