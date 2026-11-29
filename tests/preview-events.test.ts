import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewEvent } from '../src/preview-events.js';
test('compiler failure cannot be marked ready by done; public error is bounded', () => { assert.equal(previewEvent({ type: 'done', compilatonError: true })?.status, 'error'); assert.equal(previewEvent({ type: 'done', compilatonError: false })?.status, 'ready'); assert.equal(previewEvent({ type: 'action', action: 'show-error', message: 'x'.repeat(5000) })?.message?.length, 2000); assert.equal(previewEvent({ type: 'compile', modules: {} }), null); });
