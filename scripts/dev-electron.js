const { execSync, spawn } = require('child_process');
const path = require('path');

// Step 1: 编译 TypeScript
console.log('[dev] Compiling main process...');
execSync('npx tsc -p tsconfig.main.json', { stdio: 'inherit' });

// Step 2: 启动 Electron
console.log('[dev] Starting Electron...');
const electronPath = path.join(__dirname, '..', 'node_modules', '.bin', 'electron.cmd');
const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..'),
  shell: true
});

child.on('close', (code) => {
  process.exit(code);
});