import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffAudio, generateToneWav, wavDurationSec, buildCacheManifest } from '../src';
test('generated tone is a valid WAV with correct duration', () => { const w = generateToneWav([660, 880], 250); assert.equal(sniffAudio(w), 'audio/wav'); assert.equal(wavDurationSec(w), 0.5); });
test('rejects non-audio', () => { assert.equal(sniffAudio(new TextEncoder().encode('<?php echo 1; ?>....')), null); });
test('mp3 detection', () => { assert.equal(sniffAudio(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0])), 'audio/mpeg'); });
test('manifest excludes inactive clips', () => { assert.equal(buildCacheManifest([{ id: 1, category: 'x', sha256: 'a', size_bytes: 1, status: 'inactive', url: '' }, { id: 2, category: 'x', sha256: 'b', size_bytes: 1, status: 'active', url: '' }]).length, 1); });
