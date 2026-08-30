const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyProcessSnapshot, validateQQRuntimeMutationConfig } = require('../dist/main/qq-runtime-manager');

const config = {
  enabled: true,
  rollbackToPersonalOnBotFailure: true,
  astrBot: {
    executable: 'D:\\Apps\\AstrBot\\AstrBot.exe',
    installRoot: 'D:\\Apps\\AstrBot',
    healthHost: '127.0.0.1',
    healthPort: 6199,
    startupTimeoutMs: 5000,
    keepRunningInPersonalMode: true,
  },
  napCat: {
    installRoot: 'D:\\Apps\\NapCat',
    launcherExecutable: 'D:\\Apps\\NapCat\\NapCatWinBootMain.exe',
    quickLoginScript: 'D:\\Apps\\NapCat\\napcat.quick.bat',
    configDir: 'D:\\Apps\\NapCat\\config',
    startupTimeoutMs: 5000,
  },
  personalQQ: {
    executable: 'D:\\Program Files\\Tencent\\QQNT\\QQ.exe',
    processRoot: 'D:\\Program Files\\Tencent\\QQNT',
  },
};

test('process classification is based on executable path, not QQ.exe name', () => {
  const groups = classifyProcessSnapshot([
    { id: 1, name: 'QQ', path: 'D:\\Program Files\\Tencent\\QQNT\\QQ.exe' },
    { id: 2, name: 'QQ', path: 'D:\\Apps\\NapCat\\versions\\1\\QQ.exe' },
    { id: 3, name: 'AstrBot', path: 'D:\\Apps\\AstrBot\\AstrBot.exe' },
    { id: 4, name: 'QQ', path: 'D:\\Apps\\NapCat-old\\QQ.exe' },
  ], config);

  assert.deepEqual(groups.personal.map((process) => process.id), [1]);
  assert.deepEqual(groups.napCat.map((process) => process.id), [2]);
  assert.deepEqual(groups.astrBot.map((process) => process.id), [3]);
});

test('component classification also constrains executable names', () => {
  const groups = classifyProcessSnapshot([
    { id: 10, name: 'python', path: 'D:\\Apps\\NapCat\\python.exe' },
    { id: 11, name: 'QQ', path: 'D:\\Apps\\AstrBot\\QQ.exe' },
    { id: 12, name: 'NapCatWinBootMain', path: 'D:\\Apps\\NapCat\\NapCatWinBootMain.exe' },
  ], config);

  assert.deepEqual(groups.napCat.map((process) => process.id), [12]);
  assert.deepEqual(groups.astrBot.map((process) => process.id), []);
});

test('unsafe roots and remote health hosts block process mutation', () => {
  assert.deepEqual(validateQQRuntimeMutationConfig(config), []);
  const unsafe = JSON.parse(JSON.stringify(config));
  unsafe.astrBot.healthHost = '192.168.1.20';
  unsafe.astrBot.healthPort = 70000;
  unsafe.napCat.startupTimeoutMs = 1000;
  unsafe.napCat.installRoot = unsafe.personalQQ.processRoot;
  assert.ok(validateQQRuntimeMutationConfig(unsafe).some((error) => error.includes('回环地址')));
  assert.ok(validateQQRuntimeMutationConfig(unsafe).some((error) => error.includes('1–65535')));
  assert.ok(validateQQRuntimeMutationConfig(unsafe).some((error) => error.includes('5000–180000')));
  assert.ok(validateQQRuntimeMutationConfig(unsafe).some((error) => error.includes('不能重叠')));
});
