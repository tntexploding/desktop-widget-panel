const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  isSafeIdentifier,
  isSafeJsonValue,
  isTrustedRendererUrl,
  normalizeHttpUrl,
  normalizeRendererDevServerUrl,
  parseImageDataUrl,
  resolveContainedPath,
  resolveSafeLocalFilePath,
} = require('../dist/main/security-policy');
const {
  isPublicNetworkAddress,
  validateRemoteImageUrl,
} = require('../dist/main/image-proxy');
const {
  normalizeLayoutItems,
  normalizeWidgetFile,
} = require('../dist/main/storage');
const { buildPluginModuleSource, normalizePluginManifest } = require('../dist/main/plugin-loader');
const {
  normalizeTaskConfigs,
  normalizeTaskOwnerId,
} = require('../dist/main/task-scheduler');
const { savePersonalConfigFile } = require('../dist/main/personal-config');

test('identifiers and persisted JSON reject traversal and prototype-pollution input', () => {
  assert.equal(isSafeIdentifier('assistantBrief-123'), true);
  assert.equal(isSafeIdentifier('../plugins/evil'), false);
  assert.equal(isSafeIdentifier('a/b'), false);
  assert.equal(isSafeJsonValue(JSON.parse('{"safe":true,"__proto__":{"polluted":true}}')), false);
  assert.equal(isSafeJsonValue({ nested: [1, 'two', false] }), true);
});

test('renderer and external URL policies reject remote development origins and credentials', () => {
  assert.equal(normalizeRendererDevServerUrl('http://127.0.0.1:5173/', false), 'http://127.0.0.1:5173/');
  assert.equal(normalizeRendererDevServerUrl('http://localhost:5173/', true), null);
  assert.equal(normalizeRendererDevServerUrl('https://example.com/', false), null);
  assert.equal(normalizeRendererDevServerUrl('http://192.168.1.20:5173/', false), null);
  assert.equal(normalizeHttpUrl('https://example.com/path'), 'https://example.com/path');
  assert.equal(normalizeHttpUrl('http://example.com', { httpsOnlyForRemote: true }), null);
  assert.equal(normalizeHttpUrl('http://127.0.0.1:8787', { httpsOnlyForRemote: true }), 'http://127.0.0.1:8787/');
  assert.equal(normalizeHttpUrl('https://user:pass@example.com'), null);
});

test('custom renderer origin, contained assets and IPC registration preserve the trusted boundary', () => {
  assert.equal(isTrustedRendererUrl('desktop-console://app/', { isPackaged: true }), true);
  assert.equal(isTrustedRendererUrl('desktop-console://app/assets/index.js', { isPackaged: true }), true);
  assert.equal(isTrustedRendererUrl('desktop-console://evil/', { isPackaged: true }), false);
  assert.equal(isTrustedRendererUrl('file:///C:/app/index.html', { isPackaged: true }), false);
  assert.equal(isTrustedRendererUrl('http://localhost:5173/src/renderer/main.tsx', {
    isPackaged: false,
    devServerUrl: 'http://localhost:5173/',
  }), true);
  assert.equal(isTrustedRendererUrl('http://127.0.0.1:5173/', {
    isPackaged: false,
    devServerUrl: 'http://localhost:5173/',
  }), false);

  const root = path.join('C:\\', 'safe', 'renderer');
  assert.equal(resolveContainedPath(root, '/assets/app.js'), path.join(root, 'assets', 'app.js'));
  assert.equal(resolveContainedPath(root, '/../secret.txt'), null);
  assert.equal(resolveContainedPath(root, '/%5c..%5csecret.txt'), null);
  assert.equal(resolveSafeLocalFilePath('C:\\Users\\owner\\Pictures\\panel.png', 'win32'), 'C:\\Users\\owner\\Pictures\\panel.png');
  assert.equal(resolveSafeLocalFilePath('\\\\attacker.example\\share\\panel.png', 'win32'), null);
  assert.equal(resolveSafeLocalFilePath('\\rooted\\panel.png', 'win32'), null);
  assert.equal(resolveSafeLocalFilePath('/home/owner/panel.png', 'linux'), '/home/owner/panel.png');
  assert.equal(resolveSafeLocalFilePath('//server/share/panel.png', 'linux'), null);

  const mainSources = fs.readdirSync(path.join(__dirname, '..', 'src', 'main'))
    .filter((name) => name.endsWith('.ts') && name !== 'ipc-security.ts')
    .map((name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'main', name), 'utf8'));
  assert.equal(mainSources.some((source) => /import\s*\{[^}]*\bipcMain\b[^}]*\}\s*from\s*['"]electron['"]/.test(source)), false);

  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(packageJson.build.electronFuses.grantFileProtocolExtraPrivileges, false);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.equal(/img-src[^;]*\bfile:/.test(html), false);
  assert.match(html, /desktop-console-image:/);
});

test('image data requires a supported MIME type, bounded base64 and matching signature', () => {
  const onePixelPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const parsed = parseImageDataUrl(onePixelPng);
  assert.equal(parsed.mimeType, 'image/png');
  assert.equal(parsed.extension, 'png');
  assert.equal(parseImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), null);
  assert.equal(parseImageDataUrl('data:image/png;base64,SGVsbG8='), null);
  assert.equal(parseImageDataUrl('not-a-data-url'), null);
});

test('remote image policy blocks loopback, private, mapped and reserved networks', () => {
  assert.equal(isPublicNetworkAddress('8.8.8.8'), true);
  assert.equal(isPublicNetworkAddress('10.0.0.1'), false);
  assert.equal(isPublicNetworkAddress('127.0.0.1'), false);
  assert.equal(isPublicNetworkAddress('::1'), false);
  assert.equal(isPublicNetworkAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicNetworkAddress('2001:db8::1'), false);
  assert.equal(isPublicNetworkAddress('2606:4700:4700::1111'), true);
  assert.equal(validateRemoteImageUrl('http://localhost/avatar.png'), null);
  assert.equal(validateRemoteImageUrl('http://192.168.1.2/avatar.png'), null);
  assert.equal(validateRemoteImageUrl('file:///etc/passwd'), null);
  assert.equal(validateRemoteImageUrl('https://example.com/avatar.png').hostname, 'example.com');
});

test('widget persistence rejects unsafe paths, duplicates and oversized geometry', () => {
  assert.ok(normalizeWidgetFile({ id: 'clock-2', type: 'clock', version: 1, title: 'Clock', settings: {} }));
  assert.equal(normalizeWidgetFile({ id: '../clock', type: 'clock', version: 1, title: 'Clock', settings: {} }), null);
  assert.ok(normalizeLayoutItems([{ widgetId: 'clock-2', x: 0, y: 0, w: 4, h: 3 }]));
  assert.equal(normalizeLayoutItems([
    { widgetId: 'clock-2', x: 0, y: 0, w: 4, h: 3 },
    { widgetId: 'clock-2', x: 1, y: 1, w: 4, h: 3 },
  ]), null);
  assert.equal(normalizeLayoutItems([{ widgetId: '../../evil', x: 0, y: 0, w: 4, h: 3 }]), null);
  assert.equal(normalizeLayoutItems([{ widgetId: 'wide', x: 0, y: 0, w: 25, h: 3 }]), null);
  assert.equal(normalizeLayoutItems([{ widgetId: 'off-grid', x: 23, y: 0, w: 2, h: 3 }]), null);
  assert.equal(normalizeLayoutItems([{ widgetId: 'too-tall', x: 0, y: 0, w: 2, h: 1001 }]), null);
});

test('plugin manifests reject unsafe types and dangerous default settings', () => {
  assert.ok(normalizePluginManifest({ type: 'weather-local', name: 'Weather', version: '1.0.0', defaultSettings: {} }));
  assert.equal(normalizePluginManifest({ type: '../weather', name: 'Weather', version: '1.0.0' }), null);
  assert.equal(normalizePluginManifest({ type: 'weather', name: 'Weather' }), null);
  assert.equal(normalizePluginManifest(JSON.parse('{"type":"weather","name":"Weather","version":"1","defaultSettings":{"__proto__":{}}}')), null);
});

test('plugin module wrapper preserves CommonJS exports without eval', async () => {
  const source = buildPluginModuleSource(`
    module.exports = {
      Widget: function Widget() { return createElement('span', null, 'ok'); }
    };
  `);
  assert.equal(source.includes('new Function'), false);
  assert.equal(source.includes('eval('), false);

  globalThis.__DESKTOP_CONSOLE_PLUGIN_API__ = Object.freeze({
    React: {},
    useState() {}, useEffect() {}, useCallback() {}, useMemo() {}, useRef() {},
    createElement: (...args) => args,
    Fragment: Symbol('Fragment'),
  });
  try {
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}#plugin-wrapper-test`;
    const loaded = await import(moduleUrl);
    assert.deepEqual(loaded.default.Widget(), ['span', null, 'ok']);
  } finally {
    delete globalThis.__DESKTOP_CONSOLE_PLUGIN_API__;
  }
});

test('personal config save uses a regular protected backup and cleans temporary files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-personal-config-'));
  const target = path.join(directory, 'personal-config.json');
  const previousConfigPath = process.env.DESKTOP_CONSOLE_CONFIG;
  const original = { agenda: {}, briefRelay: { enabled: false, endpoint: '', writeToken: '', requestTimeoutMs: 10000 } };
  const updated = { agenda: {} };
  process.env.DESKTOP_CONSOLE_CONFIG = target;
  fs.writeFileSync(target, `${JSON.stringify(original)}\n`, 'utf8');
  try {
    savePersonalConfigFile(directory, updated, target);
    assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), updated);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${target}.bak`, 'utf8')), original);
    assert.equal(fs.readdirSync(directory).some((name) => name.endsWith('.tmp')), false);

    fs.rmSync(`${target}.bak`);
    fs.mkdirSync(`${target}.bak`);
    assert.throws(
      () => savePersonalConfigFile(directory, original, target),
      /备份目标必须是普通文件/,
    );
  } finally {
    if (previousConfigPath === undefined) delete process.env.DESKTOP_CONSOLE_CONFIG;
    else process.env.DESKTOP_CONSOLE_CONFIG = previousConfigPath;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function validTask(overrides = {}) {
  return {
    id: 'task-1',
    name: 'Open dashboard',
    enabled: true,
    target: 'https://example.com/',
    targetType: 'url',
    triggerType: 'daily',
    triggerTime: '09:00',
    notify: { enabled: false, channel: 'qq' },
    ...overrides,
  };
}

test('task boundary preserves explicit automation while rejecting malformed schedules and callbacks', () => {
  assert.equal(normalizeTaskOwnerId('taskScheduler-1'), 'taskScheduler-1');
  assert.equal(normalizeTaskOwnerId('../owner'), null);
  assert.ok(normalizeTaskConfigs([validTask()]));
  assert.equal(normalizeTaskConfigs([validTask({ target: 'file:///etc/passwd' })]), null);
  assert.equal(normalizeTaskConfigs([validTask({ triggerTime: '29:99' })]), null);
  assert.equal(normalizeTaskConfigs([validTask({
    notify: { enabled: true, channel: 'custom', customUrl: 'http://192.168.1.2/hook' },
  })]), null);
  assert.ok(normalizeTaskConfigs([validTask({
    id: 'task-command', targetType: 'command', target: 'npm.cmd', args: 'test',
    triggerType: 'interval', triggerInterval: 60,
  })]));
});

test('settings window preload exposes only configuration and read-only source diagnostics', () => {
  const projectRoot = path.join(__dirname, '..');
  const preload = fs.readFileSync(path.join(projectRoot, 'src', 'preload', 'settings.ts'), 'utf8');
  const invokeChannels = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(invokeChannels, [
    'agenda:createManualEvent',
    'agenda:deleteManualEvent',
    'agenda:getManualEvents',
    'agenda:getSnapshot',
    'agenda:resetItem',
    'agenda:setItemHidden',
    'agenda:updateItem',
    'agenda:updateManualEvent',
    'assistantControl:getSnapshot',
    'assistantControl:updateSettings',
    'configuration:getSnapshot',
    'configuration:pickPath',
    'configuration:reveal',
    'configuration:save',
    'configuration:testConnection',
    'desktopRuntime:reportRendererError',
    'qqRuntime:getStatus',
    'settings:getTheme',
  ]);

  for (const forbiddenChannel of [
    'qqRuntime:switchMode',
    'qq:sendMessage',
    'launcher:launch',
    'task:run',
    'plugins:reload',
    'aggregation:refresh',
    'assistantBrief:publish',
  ]) {
    assert.equal(preload.includes(forbiddenChannel), false, forbiddenChannel);
  }
  assert.match(preload, /subscribe<QQRuntimeStatus>\('qq-runtime-status'/);
  assert.match(preload, /subscribe<SettingsSectionTarget>\('settings-navigate'/);

  const protocolSource = fs.readFileSync(path.join(projectRoot, 'src', 'main', 'renderer-protocol.ts'), 'utf8');
  assert.match(protocolSource, /'\/settings'/);
  assert.match(protocolSource, /'\/index\.html'/);
});
