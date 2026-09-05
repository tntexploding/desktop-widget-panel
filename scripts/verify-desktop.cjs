// Runs the production renderer and real IPC in an isolated Electron profile.
// No personal configuration, startup registration, global shortcuts or external sources are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output', 'playwright', 'mainline-native');
const run = fs.mkdtempSync((fs.mkdirSync(output, { recursive: true }), path.join(output, 'run-')));
const profile = path.join(run, 'profile');
function write(name, value) {
  const target = path.join(profile, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2));
}
const now = new Date().toISOString();
write('personal-config.json', {
  agenda: {}, quickLaunch: { items: [] },
  qqRuntime: { enabled: false }, informationAggregation: { enabled: false, groups: [] },
  briefRelay: { enabled: false, autoSync: { enabled: false } },
});
write('runtime-settings.json', {
  schemaVersion: 1, launchAtLogin: false, startHidden: true, closeToTray: true,
  restoreOnCrash: true, automaticDailyBackup: false, onboardingVersion: 1,
});
write('panel-data/assistant-control/state.json', {
  schemaVersion: 1, records: [],
  settings: { reminders: { enabled: false }, globalShortcut: { enabled: false } },
});
write('panel-data/assistant-actions/state.json', {
  version: 2, focus: { limit: 3 },
  actions: Array.from({ length: 650 }, (_, index) => ({
    id: 'native-' + index, title: '本地验证事项 ' + String(index).padStart(3, '0'),
    notes: index === 649 ? '分页窗口之外的记录' : '',
    status: 'open', priority: 'medium', priorityScore: index === 649 ? 1 : 50,
    source: 'manual', createdAt: now, updatedAt: now,
  })),
});
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === 'string'));
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
env.DESKTOP_CONSOLE_CONFIG = path.join(profile, 'personal-config.json');
env.DESKTOP_CONSOLE_BRIEF_WRITE_TOKEN = '';
env.VITE_DEV_SERVER_URL = '';
const report = { startedAt: now, platform: process.platform, appVersion: require('../package.json').version, run, checks: [], screenshots: [], errors: [] };
let desktop;
let page;
const check = name => { report.checks.push(name); console.log('PASS ' + name); };
const api = (name, ...args) => page.evaluate(([method, values]) => window.electronAPI[method](...values), [name, args]);
async function screenshot(name) {
  const target = path.join(run, name + '.png');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const png = await desktop.evaluate(async ({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows().find(item => item.webContents.getURL() === url);
    return (await win.capturePage(undefined, { stayAwake: true })).toPNG().toString('base64');
  }, page.url());
  fs.writeFileSync(target, Buffer.from(png, 'base64'));
  report.screenshots.push(target);
}
async function ready() {
  await page.waitForFunction(() => Boolean(window.electronAPI?.getAssistantTileSnapshot));
  await page.getByRole('button', { name: '放大到完全展开' }).waitFor();
}
async function waitList(count) {
  await page.waitForFunction(count => document.querySelectorAll('.action-list .action-row').length === count
    && document.querySelector('.action-list')?.getAttribute('aria-busy') !== 'true', count);
}
async function main() {
  desktop = await _electron.launch({
    // Fractional DPI exposes native size rounding during window moves, even on 100% CI displays.
    executablePath: require('electron'), args: [root, '--user-data-dir=' + profile, '--force-device-scale-factor=1.25'],
    cwd: root, env, timeout: 30000,
  });
  desktop.process().stderr.on('data', data => fs.appendFileSync(path.join(run, 'electron-stderr.log'), data));
  page = await desktop.firstWindow();
  page.on('pageerror', error => report.errors.push(error.message));
  page.setDefaultTimeout(15000);
  await ready();
  report.runtime = await desktop.evaluate(({ app, BrowserWindow, globalShortcut, screen }) => ({
    userData: app.getPath('userData'), sessionData: app.getPath('sessionData'),
    visible: BrowserWindow.getAllWindows()[0].isVisible(),
    display: screen.getPrimaryDisplay(), shortcut: globalShortcut.isRegistered('Ctrl+Shift+D'),
    preferences: BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
  }));
  assert.equal(report.runtime.userData, profile);
  assert.equal(report.runtime.shortcut, false);
  assert.equal(report.runtime.preferences.sandbox, true);
  assert.equal(report.runtime.preferences.contextIsolation, true);
  assert.equal(report.runtime.preferences.nodeIntegration, false);
  assert.equal(new URL(page.url()).protocol, 'desktop-console:');
  check('isolated startup / production protocol / sandbox / no global shortcut');
  await api('updateAssistantTile', { theme: 'light' });
  await screenshot('compact-light');
  await page.getByRole('button', { name: '放大到完全展开' }).click();
  await page.getByRole('tab', { name: '事项', exact: true }).click();
  await waitList(20);
  assert.equal((await api('getAssistantActionSnapshot')).counts.open, 650);
  assert.equal((await api('getAssistantActionSnapshot', { limit: 500 })).actions.length, 500);
  await screenshot('actions-light');
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await page.getByText('共 650 项 · 2/33 页', { exact: true }).waitFor();
  await page.getByLabel('搜索事项', { exact: true }).fill('分页窗口之外');
  await waitList(1);
  await page.getByText('本地验证事项 649', { exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('备注', { exact: true }).fill('完整分页记录已编辑');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByLabel('搜索事项', { exact: true }).fill('完整分页记录已编辑');
  await waitList(1);
  assert.equal((await api('queryAssistantActions', { query: '完整分页记录已编辑' })).actions[0].id, 'native-649');
  check('pagination and editing reach records beyond 500');

  const statePath = path.join(profile, 'panel-data/assistant-actions/state.json');
  const heldPath = path.join(profile, 'panel-data/assistant-actions/native-held-state.json');
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('备注', { exact: true }).fill('完整分页记录已编辑，重试保存成功');
  fs.renameSync(statePath, heldPath);
  fs.mkdirSync(statePath);
  try {
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByRole('alert').getByText('未能保存更改', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('备注', { exact: true }).inputValue(), '完整分页记录已编辑，重试保存成功');
  } finally {
    fs.rmdirSync(statePath);
    fs.renameSync(heldPath, statePath);
  }
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByLabel('搜索事项', { exact: true }).waitFor();
  check('a real write failure preserves the editor and supports retry');

  await page.getByLabel('搜索事项', { exact: true }).fill('不存在的验证关键词');
  await page.getByText('没有符合筛选条件的事项', { exact: true }).waitFor();
  await screenshot('actions-empty');
  await page.getByLabel('搜索事项', { exact: true }).fill('本地验证事项');
  await waitList(20);
  await page.getByLabel('选择本页', { exact: true }).check();
  await page.getByRole('button', { name: '批量完成', exact: true }).click();
  await page.getByRole('button', { name: '已完成 20', exact: true }).click();
  await waitList(20);
  await page.getByLabel('选择本页', { exact: true }).check();
  await page.getByRole('button', { name: '批量删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除 20 项', exact: true }).click();
  await page.getByRole('button', { name: '已删除 20', exact: true }).click();
  await waitList(20);
  await screenshot('actions-trash');
  await page.getByLabel('选择本页', { exact: true }).check();
  await page.getByRole('button', { name: '批量恢复', exact: true }).click();
  await page.getByRole('button', { name: '待处理 650', exact: true }).click();
  await waitList(20);
  check('batch completion / confirmed deletion / trash recovery');
  await page.getByLabel('搜索事项', { exact: true }).fill('本地验证事项 649');
  await waitList(1);
  await page.getByLabel('选择本页', { exact: true }).check();
  await page.getByRole('button', { name: '批量删除', exact: true }).click();
  await page.getByRole('button', { name: '确认删除 1 项', exact: true }).click();
  await page.getByRole('button', { name: '已删除 1', exact: true }).click();
  await waitList(1);
  await page.getByLabel('选择本页', { exact: true }).check();
  await page.getByRole('button', { name: '永久删除', exact: true }).click();
  await page.getByRole('button', { name: '确认永久删除 1 项', exact: true }).click();
  await page.getByRole('button', { name: '已删除 0', exact: true }).waitFor();
  assert.equal((await api('queryAssistantActions', { query: '本地验证事项 649' })).total, 0);
  check('permanent deletion only through confirmed trash operation');
  await page.getByRole('button', { name: '待处理 649', exact: true }).click();
  await page.getByLabel('搜索事项', { exact: true }).fill('');
  await waitList(20);
  await api('updateAssistantTile', { theme: 'dark' });
  await screenshot('actions-dark');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2));
  await page.getByLabel('搜索事项', { exact: true }).fill('本地验证事项 001');
  await waitList(1);
  const feedbackClose = page.getByRole('button', { name: '关闭提示', exact: true });
  if (await feedbackClose.isVisible()) await feedbackClose.click();
  const zoomEdit = page.getByRole('button', { name: '编辑', exact: true }).first();
  await zoomEdit.scrollIntoViewIfNeeded();
  await screenshot('actions-dark-2x');
  await zoomEdit.click();
  assert.equal(await page.getByLabel('标题', { exact: true }).inputValue(), '本地验证事项 001');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
  await api('updateAssistantTile', { theme: 'light' });
  await page.getByLabel('搜索事项', { exact: true }).fill('');
  await waitList(20);
  await page.getByRole('tab', { name: '事项', exact: true }).focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.getByRole('tab', { name: '当前关注', exact: true }).getAttribute('aria-selected'), 'true');
  check('dark / light / 200% zoom / keyboard tab navigation');
  const settingsOpened = desktop.waitForEvent('window');
  assert.equal((await api('openSettingsSection', 'assistant')).success, true);
  const settings = await settingsOpened;
  assert.ok(settings, 'settings window opened');
  await settings.waitForFunction(() => Boolean(window.settingsAPI));
  assert.equal(await settings.evaluate(() => typeof window.electronAPI), 'undefined');
  check('separate settings window with narrow preload');
  await settings.close();
  const geometry = await desktop.evaluate(({ BrowserWindow, screen, powerMonitor }) => {
    const win = BrowserWindow.getAllWindows().find(item => !item.webContents.isDestroyed() && item.webContents.getURL().endsWith('/'));
    const display = screen.getPrimaryDisplay();
    win.setBounds({ x: display.workArea.x - 600, y: display.workArea.y - 600 });
    powerMonitor.emit('resume');
    const resumed = win.getBounds();
    screen.emit('display-metrics-changed', {}, display, ['workArea', 'scaleFactor']);
    return { resumed, metrics: win.getBounds(), workArea: display.workArea };
  });
  for (const bounds of [geometry.resumed, geometry.metrics]) {
    assert.ok(bounds.x >= geometry.workArea.x && bounds.y >= geometry.workArea.y);
    assert.ok(bounds.x + bounds.width <= geometry.workArea.x + geometry.workArea.width);
    assert.ok(bounds.y + bounds.height <= geometry.workArea.y + geometry.workArea.height);
  }
  assert.equal(geometry.resumed.width, 400);
  assert.equal(geometry.resumed.height, 520);
  await api('getAssistantControlSnapshot');
  report.geometry = geometry;
  check('resume and display metric events clamp native window into work area');
  for (const [size, width, height] of [['collapsed', 48, 48], ['compact', 320, 112], ['expanded', 400, 520]]) {
    await api('updateAssistantTile', { size });
    await page.waitForFunction(size => document.querySelector('.assistant-tile')?.dataset.size === size, size);
    for (let move = 0; move < 4; move += 1) {
      await desktop.evaluate(({ BrowserWindow, screen }, move) => {
        const win = BrowserWindow.getAllWindows()[0];
        const area = screen.getDisplayMatching(win.getBounds()).workArea;
        // Off-grid positions exercise native DIP rounding before the moved handler snaps.
        win.setPosition(area.x + 123 + move * 17, area.y + 161 + move * 17, false);
        win.emit('moved');
      }, move);
      await new Promise(resolve => setTimeout(resolve, 250));
      const actual = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
      assert.equal(actual.width, width, size + ' width must not grow after snapping');
      assert.equal(actual.height, height, size + ' height must not grow after snapping');
    }
    // Repair size drift even when the position already sits on the snap grid.
    await desktop.evaluate(({ BrowserWindow }, { width, height }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setBounds({ width: width + 4, height: height + 4 });
      win.emit('moved');
    }, { width, height });
    await new Promise(resolve => setTimeout(resolve, 250));
    const actual = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    assert.equal(actual.width, width);
    assert.equal(actual.height, height);
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    assert.deepEqual(viewport, { width, height }, 'renderer must match the selected size and native corner mask');
    await screenshot('snap-' + size);
  }
  check('fractional-DPI snapping preserves all three tile sizes and repairs drift at an aligned position');
  assert.deepEqual(report.errors, []);
  await desktop.close();
  desktop = null;
  const session = JSON.parse(fs.readFileSync(path.join(profile, 'runtime-session.json'), 'utf8'));
  assert.equal(session.cleanExit, true);
  check('clean exit persists runtime session marker');

  const { createDesktopBackup } = require('../dist/main/desktop-runtime');
  const { queueDesktopRestore } = require('../dist/main/desktop-restore');
  const backup = createDesktopBackup(profile, report.appVersion);
  assert.equal(backup.success, true);
  const actionPath = path.join(profile, 'panel-data/assistant-actions/state.json');
  const saved = JSON.parse(fs.readFileSync(actionPath, 'utf8'));
  write('panel-data/assistant-actions/state.json', { version: 2, actions: [], focus: { limit: 3 } });
  const queued = queueDesktopRestore(profile, backup.backupPath, report.appVersion);
  report.restore = { safetyBackup: queued.safetyBackupPath, restoredCount: saved.actions.length };
  desktop = await _electron.launch({ executablePath: require('electron'), args: [root, '--user-data-dir=' + profile], cwd: root, env, timeout: 30000 });
  // The native result dialog intentionally precedes service initialization.
  // Startup has applied the transaction by the time Electron reports ready.
  assert.equal(await desktop.evaluate(({ app }) => app.isReady()), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(actionPath, 'utf8')).actions, saved.actions);
  assert.equal(fs.existsSync(path.join(profile, 'restore-pending')), false);
  await desktop.close();
  desktop = await _electron.launch({ executablePath: require('electron'), args: [root, '--user-data-dir=' + profile, '--hidden'], cwd: root, env, timeout: 30000 });
  page = await desktop.firstWindow();
  await page.waitForFunction(() => Boolean(window.electronAPI));
  assert.equal((await api('getAssistantActionSnapshot')).counts.open, 649);
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
  check('real startup restores staged data before services / hidden relaunch preserves it');

  const { spawn } = require('node:child_process');
  async function runtimeCommand(command) {
    const helper = spawn(require('electron'), [root, '--user-data-dir=' + profile, ...command], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { helper.kill(); reject(new Error('Single-instance helper timed out')); }, 15000);
      helper.once('error', error => { clearTimeout(timeout); reject(error); });
      helper.once('exit', code => { clearTimeout(timeout); code === 0 ? resolve() : reject(new Error('Helper exit ' + code)); });
    });
  }
  await runtimeCommand([]);
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  check('second instance shows the existing profile without duplicating its window');
  const loaded = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Renderer did not recover within 15 seconds')), 15000);
    page.once('load', () => { clearTimeout(timeout); resolve(); });
  });
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await loaded;
  const recoveryDeadline = Date.now() + 15000;
  let recovered = false;
  while (Date.now() < recoveryDeadline) {
    try { recovered = await desktop.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return Promise.race([
        win.webContents.executeJavaScript('Boolean(window.electronAPI)'),
        new Promise(resolve => setTimeout(() => resolve(false), 300)),
      ]);
    }); } catch {}
    if (recovered) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(recovered, true, 'Renderer must restore a working preload after its crash');
  const recoveredActions = await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('window.electronAPI.getAssistantActionSnapshot()'));
  assert.equal(recoveredActions.counts.open, 649);
  check('a renderer crash reloads the panel and preserves data');

  const replacement = desktop.waitForEvent('window', { timeout: 15000 });
  await desktop.evaluate(({ screen }) => screen.emit('display-removed', {}, screen.getPrimaryDisplay()));
  page = await replacement;
  await page.waitForFunction(() => Boolean(window.electronAPI));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
  check('simulated removal of the last visible display creates a primary-display panel');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
  check('closing the panel keeps the profile resident in the tray');
  const exited = new Promise(resolve => desktop.process().once('exit', resolve));
  await runtimeCommand(['--shutdown']);
  await exited;
  desktop = null;
  assert.equal(JSON.parse(fs.readFileSync(path.join(profile, 'runtime-session.json'), 'utf8')).cleanExit, true);
  check('single-instance shutdown exits cleanly');
  report.finishedAt = new Date().toISOString();

}
main().catch(async error => {
  report.failure = error.stack;
  if (page && !page.isClosed()) {
    await screenshot('failure').catch(() => {});
    fs.writeFileSync(path.join(run, 'failure.txt'), await page.locator('body').innerText().catch(() => ''));
  }
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (desktop) await desktop.close().catch(() => {});
  fs.writeFileSync(path.join(run, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(output, 'latest.json'), JSON.stringify(report, null, 2));
  console.log('Native report: ' + path.join(run, 'report.json'));
});
