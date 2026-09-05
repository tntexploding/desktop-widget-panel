// Smoke-test the hardened release executable with synthetic local data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright-core');
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
const asar = require('@electron/asar');

const root = path.resolve(__dirname, '..');
const executable = path.join(root, 'release/local-stable/win-unpacked/DesktopConsole.exe');
const archive = path.join(path.dirname(executable), 'resources/app.asar');
const version = require('../package.json').version;
const output = path.join(root, 'output/playwright/packaged-native');
fs.mkdirSync(output, { recursive: true });
const run = fs.mkdtempSync(path.join(output, 'run-'));
const profile = path.join(run, 'profile');
function write(name, data) {
  const target = path.join(profile, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(data));
}
write('personal-config.json', {
  agenda: {}, quickLaunch: { items: [] }, qqRuntime: { enabled: false },
  informationAggregation: { enabled: false, groups: [] },
  briefRelay: { enabled: false, autoSync: { enabled: false } },
});
write('runtime-settings.json', { schemaVersion: 1, onboardingVersion: 1, launchAtLogin: false, automaticDailyBackup: false });
write('panel-data/assistant-control/state.json', { schemaVersion: 1, settings: { reminders: { enabled: false }, globalShortcut: { enabled: false } }, records: [] });
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === 'string'));
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
env.DESKTOP_CONSOLE_CONFIG = path.join(profile, 'personal-config.json');
env.DESKTOP_CONSOLE_BRIEF_WRITE_TOKEN = '';
env.VITE_DEV_SERVER_URL = '';
const report = { startedAt: new Date().toISOString(), appVersion: version, executable, run, checks: [] };
const check = name => { report.checks.push(name); console.log('PASS ' + name); };
let child;
let browser;
async function waitUntil(predicate, description, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out: ' + description);
}
async function shutdown() {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  const helper = spawn(executable, ['--user-data-dir=' + profile, '--shutdown'], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { helper.kill(); reject(new Error('Shutdown helper timed out')); }, 15000);
    helper.once('error', error => { clearTimeout(timer); reject(error); });
    helper.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Shutdown helper exit ' + code)); });
  });
  await Promise.race([exited, new Promise((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Packaged app did not exit')), 15000);
    timer.unref();
  })]);
}
async function main() {
  assert.equal(process.platform, 'win32', 'Packaged verification requires Windows');
  assert.ok(fs.statSync(executable).isFile());
  assert.equal(JSON.parse(asar.extractFile(archive, 'package.json').toString()).version, version);
  const packagedMain = asar.extractFile(archive, path.join('dist', 'main', 'index.js')).toString();
  assert.match(packagedMain, /desktopUserDataPathFromArguments/);
  assert.match(packagedMain, /applyPendingDesktopRestore/);
  const files = asar.listPackage(archive).map(name => name.replaceAll('\\', '/'));
  assert.equal(files.some(name => /personal\.local\.json$|\/scripts\/verify-desktop\.cjs$/.test(name)), false);
  check('release version / isolated profile support / no personal configuration in ASAR');

  const wire = await getCurrentFuseWire(executable);
  report.fuses = {};
  for (const [name, enabled] of Object.entries({
    RunAsNode: false,
    EnableCookieEncryption: true,
    EnableNodeOptionsEnvironmentVariable: false,
    EnableNodeCliInspectArguments: false,
    EnableEmbeddedAsarIntegrityValidation: true,
    OnlyLoadAppFromAsar: true,
    GrantFileProtocolExtraPrivileges: false,
  })) {
    assert.notEqual(FuseV1Options[name], undefined, name);
    assert.equal(wire[FuseV1Options[name]], (enabled ? '1' : '0').charCodeAt(0), name);
    report.fuses[name] = enabled;
  }
  check('production Electron fuses remain hardened');

  let stderr = '';
  let endpoint = '';
  child = spawn(executable, [
    '--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
  ], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.once('error', error => { report.spawnError = error.message; });
  child.stderr.on('data', data => {
    stderr += data.toString();
    endpoint = stderr.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-zA-Z0-9-]+)/)?.[1] || '';
    fs.appendFileSync(path.join(run, 'stderr.log'), data);
  });
  await waitUntil(() => {
    if (report.spawnError || child.exitCode !== null) throw new Error(report.spawnError || 'Packaged app exited before startup: ' + child.exitCode);
    return Boolean(endpoint);
  }, 'loopback debugging endpoint');
  browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  let page;
  await waitUntil(() => { page = context.pages().find(item => item.url().startsWith('desktop-console:')); return Boolean(page); }, 'production page');
  page.setDefaultTimeout(15000);
  await page.waitForFunction(() => Boolean(window.electronAPI?.queryAssistantActions));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.getByRole('button', { name: '放大到完全展开' }).click();
  await page.getByRole('tab', { name: '事项', exact: true }).click();
  await page.getByLabel('记录事项', { exact: true }).fill('安装包验证记录');
  await page.getByRole('button', { name: '记下事项', exact: true }).click();
  await page.getByText('安装包验证记录', { exact: true }).waitFor();
  const query = await page.evaluate(() => window.electronAPI.queryAssistantActions({ query: '安装包验证记录' }));
  assert.equal(query.total, 1);
  await page.getByRole('button', { name: '完成 安装包验证记录', exact: true }).click();
  await page.getByRole('button', { name: '已完成 1', exact: true }).click();
  await page.getByText('安装包验证记录', { exact: true }).waitFor();
  await page.screenshot({ path: path.join(run, 'packaged-actions.png') });
  assert.equal((await page.evaluate(() => window.electronAPI.queryAssistantActions({ status: 'done' }))).total, 1);
  assert.deepEqual(errors, []);
  const session = JSON.parse(fs.readFileSync(path.join(profile, 'runtime-session.json'), 'utf8'));
  assert.equal(session.appVersion, version);
  assert.match(fs.readFileSync(path.join(profile, 'logs/desktop-console.log'), 'utf8'), /"packaged":true/);
  check('real packaged renderer / production protocol / persistent create and complete');
  await shutdown();
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'runtime-session.json'), 'utf8')).cleanExit, true);
  check('packaged single-instance shutdown is clean');
  report.finishedAt = new Date().toISOString();
}
main().catch(error => { report.failure = error.stack; console.error(error); process.exitCode = 1; })
  .finally(async () => {
    await shutdown().catch(error => { report.cleanupError = error.message; process.exitCode = 1; });
    if (browser) await browser.close().catch(() => {});
    fs.writeFileSync(path.join(run, 'report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(output, 'latest.json'), JSON.stringify(report, null, 2));
    console.log('Packaged report: ' + path.join(run, 'report.json'));
  });
