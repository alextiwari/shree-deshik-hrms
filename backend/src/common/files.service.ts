import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { config } from './config';
import { Db } from './db.service';

const ALLOWED: Record<string, string[]> = {
  selfie: ['image/jpeg', 'image/png', 'image/webp'],
  document: ['image/jpeg', 'image/png', 'application/pdf'],
  bill: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
  // licensed alert sounds / ringtones / recorded voice (Modules 19–20)
  audio: ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/webm'],
  // brand assets – raster only (no SVG: it can carry scripts)
  brand: ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'],
};
const at = (b: Buffer, off: number, s: string) => b.subarray(off, off + s.length).toString('latin1') === s;
/** content checks for formats without a single fixed signature */
const CONTENT: Record<string, (b: Buffer) => boolean> = {
  'audio/mpeg': (b) => at(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  'audio/mp3': (b) => at(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  'audio/mp4': (b) => at(b, 4, 'ftyp'), 'audio/x-m4a': (b) => at(b, 4, 'ftyp'),
  'audio/aac': (b) => b[0] === 0xff && (b[1] & 0xf6) === 0xf0,
  'audio/ogg': (b) => at(b, 0, 'OggS'),
  'audio/wav': (b) => at(b, 0, 'RIFF') && at(b, 8, 'WAVE'), 'audio/x-wav': (b) => at(b, 0, 'RIFF') && at(b, 8, 'WAVE'), 'audio/wave': (b) => at(b, 0, 'RIFF') && at(b, 8, 'WAVE'),
  'audio/webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  'image/webp': (b) => at(b, 0, 'RIFF') && at(b, 8, 'WEBP'),
  'image/x-icon': (b) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0, 'image/vnd.microsoft.icon': (b) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0,
};
const MAGIC: [string, number[]][] = [['image/jpeg', [0xff, 0xd8, 0xff]], ['image/png', [0x89, 0x50, 0x4e, 0x47]], ['application/pdf', [0x25, 0x50, 0x44, 0x46]], ['image/webp', [0x52, 0x49, 0x46, 0x46]]];

/** Stores an uploaded file privately (never in a public folder); returns its id. */
@Injectable()
export class FilesService {
  async save(c: Db, kind: string, file: { originalname: string; mimetype: string; buffer: Buffer; size: number }, userId: number): Promise<number> {
    if (!ALLOWED[kind]?.includes(file.mimetype)) throw new BadRequestException(`File type ${file.mimetype} not allowed for ${kind}`);
    if (file.size > config.maxUploadBytes) throw new BadRequestException('File too large');
    const sig = MAGIC.find(([m]) => m === file.mimetype)?.[1];
    if (CONTENT[file.mimetype] ? !CONTENT[file.mimetype](file.buffer) : sig && !sig.every((b, i) => file.buffer[i] === b)) throw new BadRequestException('File content does not match its type');
    const dir = join(config.uploadDir, kind, new Date().toISOString().slice(0, 7));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, randomUUID());
    writeFileSync(path, file.buffer, { mode: 0o600 });
    const sha = createHash('sha256').update(file.buffer).digest('hex');
    const r = await c.query(`INSERT INTO files (kind, original_name, mime_type, size_bytes, storage_path, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [kind, file.originalname.slice(0, 200), file.mimetype, file.size, path, sha, userId]);
    return r.rows[0].id;
  }
}

/** Streams a stored file as a download (caller has already checked access). */
export function sendStoredFile(res: any, f: { storage_path: string; mime_type: string; original_name: string }) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { createReadStream, existsSync } = require('fs');
  if (!existsSync(f.storage_path)) { res.status(404).json({ statusCode: 404, message: 'File missing from storage' }); return; }
  res.setHeader('Content-Type', f.mime_type);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.original_name)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  createReadStream(f.storage_path).pipe(res);
}
