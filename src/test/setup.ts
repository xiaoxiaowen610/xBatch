import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, vi } from 'vitest';
import { createLocalFileStore } from '../../server/localFileStore';
import { flushLocalWrites } from '../lib/db';

const testDataDir = mkdtempSync(join(tmpdir(), 'xbatch-local-files-'));
globalThis.__XBATCH_TEST_STORE__ = createLocalFileStore(testDataDir);

Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
  configurable: true,
  value(this: HTMLDialogElement) { this.open = true; },
});
Object.defineProperty(HTMLDialogElement.prototype, 'close', {
  configurable: true,
  value(this: HTMLDialogElement) { this.open = false; },
});
Object.defineProperty(window, 'scrollTo', { configurable: true, value: vi.fn() });

let objectUrl = 0;
beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('File', NodeFile);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => `blob:test-${++objectUrl}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(async () => {
  cleanup();
  await flushLocalWrites();
  localStorage.clear();
});

afterAll(async () => {
  await flushLocalWrites();
  rmSync(testDataDir, { recursive: true, force: true });
});
