/** Audio studio (Modules 19, 20): file validation by magic bytes, categories, offline-cache manifest. */
export const AUDIO_EVENTS = ['good_morning', 'good_afternoon', 'attendance_success', 'checkout_thanks', 'attendance_reminder', 'late_alert', 'missing_attendance', 'break_alert', 'duty_ending', 'custom_ringtone', 'announcement'] as const;
export type AudioEvent = typeof AUDIO_EVENTS[number];
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export function sniffAudio(buf: Uint8Array): 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/mp4' | 'audio/webm' | null {
  const s = (o: number, str: string) => str.split('').every((c, i) => buf[o + i] === c.charCodeAt(0));
  if (buf.length < 12) return null;
  if (s(0, 'ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (s(0, 'RIFF') && s(8, 'WAVE')) return 'audio/wav';
  if (s(0, 'OggS')) return 'audio/ogg';
  if (s(4, 'ftyp')) return 'audio/mp4';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  return null;
}

/** WAV duration from header (others: client reports duration). */
export function wavDurationSec(buf: Uint8Array): number | null {
  if (sniffAudio(buf) !== 'audio/wav') return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const byteRate = dv.getUint32(28, true); if (!byteRate) return null;
  let off = 12;
  while (off + 8 <= buf.length) { const id = String.fromCharCode(...buf.slice(off, off + 4)); const size = dv.getUint32(off + 4, true); if (id === 'data') return Math.round(size / byteRate * 100) / 100; off += 8 + size; }
  return null;
}

/** Manifest the mobile app syncs for offline caching: only active, approved clips; hash lets clients skip re-downloads. */
export function buildCacheManifest(clips: { id: number; category: string; sha256: string; size_bytes: number; status: string; url: string }[]) {
  return clips.filter(c => c.status === 'active').map(c => ({ id: c.id, category: c.category, sha256: c.sha256, size: c.size_bytes, url: c.url }));
}

/** Generate a short tone as WAV (used to seed system default sounds — original, licence-free). */
export function generateToneWav(freqs: number[], msEach = 180, sampleRate = 22050): Uint8Array {
  const samplesPer = Math.round(sampleRate * msEach / 1000), total = samplesPer * freqs.length;
  const buf = new Uint8Array(44 + total * 2); const dv = new DataView(buf.buffer);
  const w = (o: number, s: string) => s.split('').forEach((c, i) => buf[o + i] = c.charCodeAt(0));
  w(0, 'RIFF'); dv.setUint32(4, 36 + total * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, total * 2, true);
  freqs.forEach((f, fi) => { for (let i = 0; i < samplesPer; i++) { const env = Math.min(1, i / 400, (samplesPer - i) / 400); dv.setInt16(44 + (fi * samplesPer + i) * 2, Math.round(Math.sin(2 * Math.PI * f * i / sampleRate) * 9000 * env), true); } });
  return buf;
}
