const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assistantTileDimensions,
  defaultAssistantTileBounds,
  loadAssistantTilePreferences,
  normalizeAssistantTilePreferences,
  resizeAssistantTileBounds,
  restoreAssistantTileBounds,
  saveAssistantTilePreferences,
  snapAssistantTileBounds,
} = require('../dist/main/assistant-tile-state');

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-tile-'));
}

const workArea = { x: -1920, y: 0, width: 1920, height: 1040 };

test('assistant tile preferences normalize bounded display placements', () => {
  const normalized = normalizeAssistantTilePreferences({
    theme: 'dark',
    placements: {
      101: { size: 'expanded', x: -420, y: 16 },
      invalid: { size: 'huge', x: 0, y: 0 },
      202: { size: 'compact', x: Number.POSITIVE_INFINITY, y: 10 },
    },
  });
  assert.equal(normalized.theme, 'dark');
  assert.deepEqual(normalized.placements, {
    101: { size: 'expanded', x: -420, y: 16 },
  });
});

test('assistant tile state persists atomically and falls back after corruption', () => {
  const directory = temporaryDirectory();
  try {
    saveAssistantTilePreferences(directory, {
      theme: 'light',
      placements: { 1: { size: 'collapsed', x: 24, y: 32 } },
    });
    const loaded = loadAssistantTilePreferences(directory);
    assert.equal(loaded.warnings.length, 0);
    assert.equal(loaded.preferences.theme, 'light');
    assert.deepEqual(loaded.preferences.placements['1'], { size: 'collapsed', x: 24, y: 32 });

    fs.writeFileSync(path.join(directory, 'assistant-tile-state.json'), '{broken');
    const recovered = loadAssistantTilePreferences(directory);
    assert.equal(recovered.preferences.theme, 'system');
    assert.equal(recovered.warnings.length, 1);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('tile geometry uses DIP sizes, hidden grid snapping, and work-area clamping', () => {
  assert.deepEqual(assistantTileDimensions('collapsed'), { width: 48, height: 48 });
  assert.deepEqual(assistantTileDimensions('compact'), { width: 320, height: 112 });
  assert.deepEqual(assistantTileDimensions('expanded'), { width: 400, height: 520 });

  assert.deepEqual(defaultAssistantTileBounds('compact', workArea), {
    x: -320,
    y: 24,
    width: 320,
    height: 112,
  });
  assert.deepEqual(snapAssistantTileBounds({ x: -1911, y: 29, width: 320, height: 112 }, workArea), {
    x: -1920,
    y: 32,
    width: 320,
    height: 112,
  });
  assert.deepEqual(restoreAssistantTileBounds({ size: 'compact', x: 9000, y: 9000 }, workArea), {
    x: -320,
    y: 928,
    width: 320,
    height: 112,
  });
});

test('resizing preserves the nearest screen-edge anchor', () => {
  const resized = resizeAssistantTileBounds(
    { x: -320, y: 928, width: 320, height: 112 },
    'expanded',
    workArea,
  );
  assert.deepEqual(resized, { x: -400, y: 520, width: 400, height: 520 });
});

test('resizing keeps a tile reachable after the display work area changes', () => {
  const resized = resizeAssistantTileBounds(
    { x: 1520, y: 560, width: 400, height: 520 },
    'expanded',
    { x: 0, y: 0, width: 1600, height: 900 },
  );
  assert.deepEqual(resized, { x: 1200, y: 380, width: 400, height: 520 });
});
