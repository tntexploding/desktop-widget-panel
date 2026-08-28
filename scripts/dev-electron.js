const { execSync, spawn } = require('child_process');
const path = require('path');

// Step 1: 编译 TypeScript
console.log('[dev] Compiling main process...');
execSync('npm run build:main', { stdio: 'inherit' });

// Step 2: 启动 Electron
console.log('[dev] Starting Electron...');
const electron = require('electron');
const child = spawn(String(electron), ['.'], {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..'),
  env: { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5173' },
});

child.on('close', (code) => {
  process.exit(code);
});
