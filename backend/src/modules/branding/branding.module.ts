/**
 * Module 21: logo / favicon / backgrounds, company name & tagline, unlimited saved themes,
 * light / dark, preview → publish, separate Admin and Employee-app themes, full history.
 * GET /branding is public (the login screen and the apps need it before sign-in).
 */
import { BadRequestException, Body, Controller, Get, HttpCode, Module, NotFoundException, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { DbService } from '../../common/db.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Public, Requires } from '../../common/auth';
import { FilesService } from '../../common/files.service';
import { config } from '../../common/config';

const HEX = /^#[0-9A-Fa-f]{6}$/;
class TokensDto {
  @Matches(HEX) primary: string; @Matches(HEX) secondary: string; @Matches(HEX) accent: string; @Matches(HEX) background: string; @Matches(HEX) surface: string;
  @Matches(HEX) text: string; @Matches(HEX) muted: string; @Matches(HEX) success: string; @Matches(HEX) warning: string; @Matches(HEX) danger: string;
  @IsNumber() @Min(0) @Max(28) radius: number; @IsIn(['Inter', 'Poppins', 'Noto Sans', 'Mukta', 'Roboto', 'system-ui']) font: string;
}
class ThemeDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string; @IsIn(['admin', 'employee']) target: string; @IsIn(['light', 'dark', 'system']) mode: string;
  @ValidateNested() @Type(() => TokensDto) tokens: TokensDto;
  @IsOptional() @IsInt() logoAssetId?: number | null; @IsOptional() @IsInt() logoDarkAssetId?: number | null; @IsOptional() @IsInt() faviconAssetId?: number | null; @IsOptional() @IsInt() loginBackgroundAssetId?: number | null;
}
class CompanyDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string; @IsOptional() @IsString() @MaxLength(160) tagline?: string; @IsOptional() @IsString() @MaxLength(40) appName?: string;
  @IsOptional() @Matches(/^[0-9+\- ]{0,20}$/) supportPhone?: string; @IsOptional() @IsString() @MaxLength(120) supportEmail?: string;
}
class AssetDto { @IsIn(['logo', 'logo_dark', 'favicon', 'login_background', 'app_icon']) kind: string; @IsOptional() @IsString() @MaxLength(60) label?: string; }

/** WCAG contrast ratio of two hex colours */
export function contrast(a: string, b: string) {
  const lum = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
}
export function checkTokens(t: TokensDto) {
  const checks = [['Text on background', t.text, t.background], ['Text on cards', t.text, t.surface], ['White text on primary buttons', '#FFFFFF', t.primary], ['Muted text on cards', t.muted, t.surface]] as const;
  return checks.map(([label, fg, bg]) => { const r = contrast(fg, bg); return { label, ratio: r, level: r >= 4.5 ? 'pass' : r >= 3 ? 'large-text-only' : 'fail' }; });
}

@Controller()
export class BrandingController {
  constructor(private db: DbService, private audit: AuditService, private files: FilesService) {}
  private assetUrl = (id: number | null) => (id ? `/api/v1/branding/assets/${id}` : null);

  @Public() @Get('branding') async branding(@Query('target') target = 'admin') {
    const co = await this.db.one('SELECT name, tagline, app_name, support_phone, support_email FROM company WHERE id=1');
    const t = await this.db.one(`SELECT * FROM themes WHERE target=$1 AND status='published'`, [target === 'employee' ? 'employee' : 'admin']);
    return { company: co ? { name: co.name, tagline: co.tagline, appName: co.app_name || co.name, supportPhone: co.support_phone, supportEmail: co.support_email } : null,
      theme: t ? { id: t.id, name: t.name, mode: t.mode, tokens: t.tokens, version: t.published_at, logo: this.assetUrl(t.logo_asset_id), logoDark: this.assetUrl(t.logo_dark_asset_id), favicon: this.assetUrl(t.favicon_asset_id), loginBackground: this.assetUrl(t.login_background_asset_id) } : null };
  }
  @Public() @Get('branding/assets/:id') async asset(@Param('id') id: string, @Res() res: any) {
    const f = await this.db.one('SELECT f.storage_path, f.mime_type FROM brand_assets a JOIN files f ON f.id=a.file_id WHERE a.id=$1', [id]);
    if (!f) throw new NotFoundException();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createReadStream, existsSync } = require('fs'); if (!existsSync(f.storage_path)) throw new NotFoundException();
    res.setHeader('Content-Type', f.mime_type); res.setHeader('Cache-Control', 'public, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff');
    createReadStream(f.storage_path).pipe(res);
  }

  @Put('branding/company') @Requires('branding.write') async company(@CurrentUser() u: AuthUser, @Body() d: CompanyDto) {
    const before = await this.db.one('SELECT * FROM company WHERE id=1');
    const r = await this.db.one(`UPDATE company SET name=$1, tagline=$2, app_name=$3, support_phone=$4, support_email=$5, updated_at=now() WHERE id=1 RETURNING *`, [d.name, d.tagline ?? null, d.appName ?? null, d.supportPhone || null, d.supportEmail || null]);
    await this.audit.log(null, u, 'company_branding_updated', 'company', 1, before, r); return r;
  }
  @Get('branding/assets') @Requires('branding.write') assets() {
    return this.db.query(`SELECT a.*, f.original_name, f.mime_type, f.size_bytes, us.login AS uploaded_by_login FROM brand_assets a JOIN files f ON f.id=a.file_id LEFT JOIN users us ON us.id=a.uploaded_by ORDER BY a.id DESC`);
  }
  /** every uploaded asset is kept (history) – themes point to the one they use */
  @Post('branding/assets') @Requires('branding.write') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: config.maxUploadBytes } }))
  async upload(@CurrentUser() u: AuthUser, @Body() d: AssetDto, @UploadedFile() file: any) {
    if (!file) throw new BadRequestException('Choose a PNG, JPG, WEBP or ICO file');
    return this.db.tx(async (c) => {
      const fid = await this.files.save(c, 'brand', file, u.id);
      const r = (await c.query('INSERT INTO brand_assets (kind, file_id, label, uploaded_by) VALUES ($1,$2,$3,$4) RETURNING *', [d.kind, fid, d.label ?? file.originalname, u.id])).rows[0];
      await this.audit.log(c, u, 'brand_asset_uploaded', 'brand_asset', r.id, undefined, { kind: d.kind }); return { ...r, url: this.assetUrl(r.id) };
    });
  }

  @Get('themes') @Requires('branding.write') themes(@Query('target') target?: string) {
    return this.db.query(`SELECT t.*, cu.login AS created_by_login, pu.login AS published_by_login FROM themes t LEFT JOIN users cu ON cu.id=t.created_by LEFT JOIN users pu ON pu.id=t.published_by
      WHERE ($1::text IS NULL OR t.target=$1) ORDER BY t.target, t.status='published' DESC, t.updated_at DESC`, [target || null]);
  }
  @Get('themes/:id/history') @Requires('branding.write') history(@Param('id') id: string) {
    return this.db.query('SELECT h.*, u.login FROM theme_history h LEFT JOIN users u ON u.id=h.by_user WHERE theme_id=$1 ORDER BY h.id DESC', [id]);
  }
  @Post('themes/check') @HttpCode(200) @Requires('branding.write') check(@Body() d: TokensDto) { return checkTokens(d); }
  private async assetsExist(d: ThemeDto) {
    for (const [id, kind] of [[d.logoAssetId, ['logo', 'logo_dark']], [d.logoDarkAssetId, ['logo', 'logo_dark']], [d.faviconAssetId, ['favicon', 'app_icon']], [d.loginBackgroundAssetId, ['login_background']]] as const)
      if (id && !(await this.db.one('SELECT 1 FROM brand_assets WHERE id=$1 AND kind = ANY($2)', [id, kind]))) throw new BadRequestException(`Asset #${id} is not a ${kind.join(' / ')}`);
  }
  @Post('themes') @Requires('branding.write') async create(@CurrentUser() u: AuthUser, @Body() d: ThemeDto) {
    await this.assetsExist(d);
    return this.db.tx(async (c) => {
      const t = (await c.query(`INSERT INTO themes (name, target, mode, tokens, logo_asset_id, logo_dark_asset_id, favicon_asset_id, login_background_asset_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [d.name, d.target, d.mode, JSON.stringify(d.tokens), d.logoAssetId ?? null, d.logoDarkAssetId ?? null, d.faviconAssetId ?? null, d.loginBackgroundAssetId ?? null, u.id])).rows[0];
      await c.query('INSERT INTO theme_history (theme_id, action, tokens, by_user) VALUES ($1,$2,$3,$4)', [t.id, 'created', JSON.stringify(d.tokens), u.id]);
      return { ...t, checks: checkTokens(d.tokens) };
    });
  }
  @Put('themes/:id') @Requires('branding.write') async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() d: ThemeDto) {
    await this.assetsExist(d);
    return this.db.tx(async (c) => {
      const t = (await c.query('SELECT * FROM themes WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!t) throw new NotFoundException();
      if (t.status !== 'draft') throw new BadRequestException('A published or archived theme cannot be edited – duplicate it and publish the copy');
      if (t.target !== d.target) throw new BadRequestException('Target cannot change');
      const r = (await c.query(`UPDATE themes SET name=$1, mode=$2, tokens=$3, logo_asset_id=$4, logo_dark_asset_id=$5, favicon_asset_id=$6, login_background_asset_id=$7, updated_at=now() WHERE id=$8 RETURNING *`,
        [d.name, d.mode, JSON.stringify(d.tokens), d.logoAssetId ?? null, d.logoDarkAssetId ?? null, d.faviconAssetId ?? null, d.loginBackgroundAssetId ?? null, id])).rows[0];
      await c.query('INSERT INTO theme_history (theme_id, action, tokens, by_user) VALUES ($1,$2,$3,$4)', [id, 'edited', JSON.stringify(d.tokens), u.id]);
      return { ...r, checks: checkTokens(d.tokens) };
    });
  }
  @Post('themes/:id/duplicate') @Requires('branding.write') async duplicate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const t = (await c.query('SELECT * FROM themes WHERE id=$1', [id])).rows[0]; if (!t) throw new NotFoundException();
      const r = (await c.query(`INSERT INTO themes (name, target, mode, tokens, logo_asset_id, logo_dark_asset_id, favicon_asset_id, login_background_asset_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [`${t.name} (copy)`, t.target, t.mode, JSON.stringify(t.tokens), t.logo_asset_id, t.logo_dark_asset_id, t.favicon_asset_id, t.login_background_asset_id, u.id])).rows[0];
      await c.query('INSERT INTO theme_history (theme_id, action, tokens, by_user) VALUES ($1,$2,$3,$4)', [r.id, `duplicated from #${id}`, JSON.stringify(t.tokens), u.id]); return r;
    });
  }
  /** publish: the previous published theme of the same app is archived (kept) – apps pick the new one up on next start / refresh */
  @Post('themes/:id/publish') @HttpCode(200) @Requires('branding.write') async publish(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.db.tx(async (c) => {
      const t = (await c.query('SELECT * FROM themes WHERE id=$1 FOR UPDATE', [id])).rows[0]; if (!t) throw new NotFoundException();
      if (t.status === 'published') throw new BadRequestException('Already published');
      const fails = checkTokens(t.tokens).filter((x) => x.level === 'fail');
      if (fails.length) throw new BadRequestException(`Colours are hard to read: ${fails.map((f) => `${f.label} ${f.ratio}:1`).join(', ')} – fix them before publishing`);
      const prev = (await c.query(`UPDATE themes SET status='archived', updated_at=now() WHERE target=$1 AND status='published' RETURNING id`, [t.target])).rows[0];
      const r = (await c.query(`UPDATE themes SET status='published', published_by=$1, published_at=now(), updated_at=now() WHERE id=$2 RETURNING *`, [u.id, id])).rows[0];
      await c.query('INSERT INTO theme_history (theme_id, action, tokens, by_user) VALUES ($1,$2,$3,$4)', [id, `published${prev ? ` (replaced #${prev.id})` : ''}`, JSON.stringify(t.tokens), u.id]);
      await this.audit.log(c, u, 'theme_published', 'theme', id, prev ? { id: prev.id } : undefined, { target: t.target, name: t.name }); return r;
    });
  }
}

@Module({ controllers: [BrandingController] })
export class BrandingModule {}
