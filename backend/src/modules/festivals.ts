import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Put, Query } from '@nestjs/common';
import { Db } from '../core/db';
import { Audit } from '../core/audit';
import { Notify } from '../core/notify';
import { AuthUser, Perm, User } from '../core/auth';
import { idParam, pick } from '../core/validate';

/**
 * Festival calendar: Shree's festival greetings, the festive look of the website / app (Christmas, Diwali, Holi …)
 * and the calendar page. Separate from company holidays (those change leave and salary).
 */
const KINDS = ['hindu', 'islamic', 'christian', 'sikh', 'jain', 'buddhist', 'national', 'gujarat', 'other'];
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const add = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ds = (x: any) => (x instanceof Date ? x.toISOString() : String(x)).slice(0, 10);

/** Season greetings shown on the website / app and said by Shree. */
export const SEASONS: Record<string, { emoji: string; hi: string; en: string; gu: string }> = {
  christmas: { emoji: '🎄', hi: 'Merry Christmas! 🎄 आपको और आपके परिवार को क्रिसमस की ढेर सारी शुभकामनाएँ', en: 'Merry Christmas! 🎄 Warm wishes to you and your family', gu: 'Merry Christmas! 🎄 તમને અને તમારા પરિવારને ક્રિસમસની શુભેચ્છાઓ' },
  newyear: { emoji: '🎉', hi: 'नया साल मुबारक! 🎉 आने वाला साल खुशियों और तरक्की से भरा हो', en: 'Happy New Year! 🎉 May the new year bring joy and growth', gu: 'નવા વર્ષની શુભેચ્છાઓ! 🎉 નવું વર્ષ ખુશી અને પ્રગતિ લાવે' },
  diwali: { emoji: '🪔', hi: 'दीवाली की हार्दिक शुभकामनाएँ! 🪔 आपका घर सुख, समृद्धि और रोशनी से भरा रहे', en: 'Happy Diwali! 🪔 May your home be full of light and prosperity', gu: 'દિવાળીની હાર્દિક શુભેચ્છાઓ! 🪔 નૂતન વર્ષાભિનંદન' },
  holi: { emoji: '🎨', hi: 'होली की रंग भरी शुभकामनाएँ! 🎨', en: 'Happy Holi! 🎨 Have a colourful day', gu: 'હોળીની રંગભરી શુભેચ્છાઓ! 🎨' },
  navratri: { emoji: '💃', hi: 'नवरात्रि की शुभकामनाएँ! 💃 माँ अंबे सबका भला करें', en: 'Happy Navratri! 💃 Enjoy the garba nights', gu: 'નવરાત્રિની શુભેચ્છાઓ! 💃 માં અંબે સૌનું કલ્યાણ કરે' },
  uttarayan: { emoji: '🪁', hi: 'उत्तरायण की शुभकामनाएँ! 🪁 पतंग ऊँची उड़े', en: 'Happy Uttarayan! 🪁 Fly high', gu: 'ઉત્તરાયણની શુભેચ્છાઓ! 🪁 કાઈપો છે!' },
  eid: { emoji: '🌙', hi: 'ईद मुबारक! 🌙', en: 'Eid Mubarak! 🌙', gu: 'ઈદ મુબારક! 🌙' },
  rakhi: { emoji: '🧵', hi: 'रक्षा बंधन की शुभकामनाएँ! 🧵', en: 'Happy Raksha Bandhan! 🧵', gu: 'રક્ષાબંધનની શુભેચ્છાઓ! 🧵' },
  janmashtami: { emoji: '🦚', hi: 'जन्माष्टमी की शुभकामनाएँ! 🦚 जय श्री कृष्ण', en: 'Happy Janmashtami! 🦚 Jai Shri Krishna', gu: 'જન્માષ્ટમીની શુભેચ્છાઓ! 🦚 જય શ્રી કૃષ્ણ' },
  ganesh: { emoji: '🐘', hi: 'गणेश चतुर्थी की शुभकामनाएँ! 🐘 गणपति बप्पा मोरया', en: 'Happy Ganesh Chaturthi! 🐘 Ganpati Bappa Morya', gu: 'ગણેશ ચતુર્થીની શુભેચ્છાઓ! 🐘 ગણપતિ બાપ્પા મોરયા' },
  national: { emoji: '🇮🇳', hi: 'जय हिंद! 🇮🇳', en: 'Jai Hind! 🇮🇳', gu: 'જય હિંદ! 🇮🇳' },
};

/** Days of remembrance: shown in the calendar, but never with a "Happy …" greeting. */
const SOLEMN = /good friday|muharram|ashura|martyr|shaheed|punyatithi|mahaparinirvan/i;
const MAIN_DAY = /^(New Year's Day|Christmas$|Diwali|Holi$|Sharad Navratri begins|Makar Sankranti|Raksha Bandhan|Janmashtami|Ganesh Chaturthi|Eid|Bakrid|Republic Day|Independence Day)/;
/** The staff message for one festival day (null = send nothing). Eves, solemn days and unconfirmed (tentative) moon dates are skipped. */
export function festivalMessage(rows: any[], lang: 'hi' | 'en' | 'gu') {
  const f = rows.find(r => !r.tentative && !SOLEMN.test(r.name) && !/ Eve$/.test(r.name)); if (!f) return null; const e = f.emoji ?? '🎉';
  const body = f.theme && SEASONS[f.theme] && MAIN_DAY.test(f.name) ? SEASONS[f.theme][lang] : lang === 'hi' ? `${f.name_hi ?? f.name} की शुभकामनाएँ! ${e}` : lang === 'gu' ? `${f.name} ની શુભેચ્છાઓ! ${e}` : `Happy ${f.name}! ${e}`;
  return { title: `${e} ${lang === 'hi' ? f.name_hi ?? f.name : f.name}`, body };
}

/** Today's festivals, the next ones, and the festive season (decides the look and Shree's greeting). */
export async function festivalNow(db: Db, at?: string) {
  const d = at && /^\d{4}-\d{2}-\d{2}$/.test(at) ? at : istToday();
  const rows = await db.q(`SELECT id, fest_date, name, name_hi, kind, emoji, theme, tentative FROM festivals WHERE is_active AND fest_date BETWEEN $1::date - 10 AND $1::date + 45 ORDER BY fest_date, id`, [d]);
  const today = rows.filter((r: any) => ds(r.fest_date) === d);
  const upcoming = rows.filter((r: any) => ds(r.fest_date) > d).slice(0, 6);
  const on = (theme: string, from: number, to: number) => rows.some((r: any) => r.theme === theme && d >= add(ds(r.fest_date), from) && d <= add(ds(r.fest_date), to));
  const md = d.slice(5);
  let theme: string | null = null;
  // Short windows only, so each look goes away by itself once its day is over (owner, Dec 2026):
  // Christmas Eve + Christmas, New Year's Eve + 1 January. Every other festival shows only on its own date(s).
  if (md >= '12-24' && md <= '12-25') theme = 'christmas';
  else if (md === '12-31' || md === '01-01') theme = 'newyear';
  else if (rows.some((r: any) => r.name === 'Dhanteras' && d >= add(ds(r.fest_date), -1) && d <= add(ds(r.fest_date), 5))) theme = 'diwali';
  else if (on('holi', 0, 0) || rows.some((r: any) => r.name === 'Holi' && d === ds(r.fest_date))) theme = 'holi';
  else if (rows.some((r: any) => r.name === 'Sharad Navratri begins' && d >= ds(r.fest_date) && d <= add(ds(r.fest_date), 9))) theme = 'navratri';
  else if (md >= '01-13' && md <= '01-15') theme = 'uttarayan';
  else { const t = today.find((r: any) => r.theme && SEASONS[r.theme]); if (t) theme = t.theme; }
  const g = today.find((r: any) => !SOLEMN.test(r.name));
  const season = theme ? { theme, ...SEASONS[theme] } : g ? { theme: 'festival', emoji: g.emoji ?? '🎉', hi: `${g.name_hi ?? g.name} की शुभकामनाएँ! ${g.emoji ?? ''}`, en: `Happy ${g.name}! ${g.emoji ?? ''}`, gu: `${g.name} ની શુભેચ્છાઓ! ${g.emoji ?? ''}` } : null;
  const fix = (r: any) => ({ ...r, fest_date: ds(r.fest_date) });
  return { date: d, today: today.map(fix), upcoming: upcoming.map(fix), season };
}

/** Festival morning (8:00–20:00 IST): one greeting to every active staff member in their language. The next day it is removed by itself. */
@Injectable()
export class FestivalDaily implements OnModuleInit, OnModuleDestroy {
  private timer: any; private log = new Logger('FestivalDaily');
  constructor(private db: Db, private notify: Notify) {}
  onModuleInit() { if (process.env.NODE_ENV !== 'test') this.timer = setInterval(() => this.tick().catch(e => this.log.warn(String(e))), 15 * 60_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async tick(at = new Date()) {
    const now = new Date(at.getTime() + 330 * 60000); const day = now.toISOString().slice(0, 10);
    await this.db.q(`DELETE FROM notifications WHERE category='festival' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date < $1::date`, [day]);
    if (now.getUTCHours() < 8 || now.getUTCHours() >= 20) return 0;
    if ((await this.db.one(`SELECT value->>'day' d FROM system_settings WHERE key='job_festival_daily'`))?.d === day) return 0;
    await this.db.q(`INSERT INTO system_settings(key, value) VALUES ('job_festival_daily', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb`, [JSON.stringify({ day })]);
    const rows = await this.db.q('SELECT name, name_hi, emoji, theme, tentative FROM festivals WHERE is_active AND fest_date=$1::date ORDER BY (theme IS NULL), id', [day]);
    if (!festivalMessage(rows, 'en')) return 0; let n = 0;
    const users = await this.db.q(`SELECT u.id, u.language FROM users u JOIN roles r ON r.id=u.role_id WHERE u.is_active AND r.key NOT IN ('channel_partner','customer','loan_agent','vendor')`);
    for (const lang of ['hi', 'en', 'gu'] as const) { const ids = users.filter((x: any) => (['hi', 'gu'].includes(x.language) ? x.language : 'en') === lang).map((x: any) => x.id); const m = festivalMessage(rows, lang)!; if (ids.length) { await this.notify.send(ids, m.title, m.body, 'festival'); n += ids.length; } }
    return n;
  }
}

@Controller()
export class FestivalsController {
  constructor(private db: Db, private audit: Audit) {}
  @Get('festivals/today') today(@Query('date') date?: string) { return festivalNow(this.db, date); }
  @Get('festivals') list(@Query('year') y?: string, @Query('all') all?: string) {
    const year = Number(y) || Number(istToday().slice(0, 4)); if (year < 2000 || year > 2100) throw new BadRequestException('Year?');
    return this.db.q(`SELECT id, to_char(fest_date,'YYYY-MM-DD') fest_date, name, name_hi, kind, emoji, theme, tentative, is_active,
        EXISTS (SELECT 1 FROM holidays h WHERE h.holiday_date=f.fest_date) is_holiday
      FROM festivals f WHERE extract(year FROM fest_date)=$1 ${all === 'true' ? '' : 'AND is_active'} ORDER BY fest_date, id`, [year]);
  }
  @Get('festivals/years') async years() { return (await this.db.q(`SELECT DISTINCT extract(year FROM fest_date)::int y FROM festivals WHERE is_active ORDER BY y`)).map((r: any) => r.y); }
  private body(b: any, partial = false) {
    return pick(b, { fest_date: { type: 'date', required: !partial }, name: { type: 'string', required: !partial, maxLen: 120 }, name_hi: { type: 'string', maxLen: 120 }, kind: { type: 'string', enum: KINDS },
      emoji: { type: 'string', maxLen: 8 }, theme: { type: 'string', enum: Object.keys(SEASONS) }, tentative: 'bool', is_active: 'bool' }, partial);
  }
  @Perm('settings.manage', 'leave.manage', 'hr.lifecycle') @Post('festivals') async create(@Body() b: any, @User() u: AuthUser) {
    const d = this.body(b);
    const r = await this.db.one(`INSERT INTO festivals(fest_date, name, name_hi, kind, emoji, theme, tentative, created_by) VALUES ($1,$2,$3,COALESCE($4,'other'),$5,$6,COALESCE($7,false),$8)
      ON CONFLICT (fest_date, name) DO UPDATE SET is_active=true RETURNING *`, [d.fest_date, d.name, d.name_hi ?? null, d.kind ?? null, d.emoji ?? null, d.theme ?? null, d.tentative ?? null, u.userId]);
    await this.audit.log(u, 'festival.create', 'festivals', r.id, null, r); return r;
  }
  @Perm('settings.manage', 'leave.manage', 'hr.lifecycle') @Put('festivals/:id') async update(@Param('id') id: string, @Body() b: any, @User() u: AuthUser) {
    const d: any = this.body(b, true); const keys = Object.keys(d).filter(k => d[k] !== undefined); if (!keys.length) throw new BadRequestException('Nothing to change');
    const before = await this.db.one('SELECT * FROM festivals WHERE id=$1', [idParam(id)]); if (!before) throw new NotFoundException('Festival not found');
    const r = await this.db.one(`UPDATE festivals SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`, [before.id, ...keys.map(k => d[k])]);
    await this.audit.log(u, 'festival.update', 'festivals', r.id, before, r); return r;
  }
  /** Hidden, not deleted (can be shown again). */
  @Perm('settings.manage', 'leave.manage', 'hr.lifecycle') @Delete('festivals/:id') async hide(@Param('id') id: string, @User() u: AuthUser) {
    const r = await this.db.one('UPDATE festivals SET is_active=false WHERE id=$1 RETURNING id', [idParam(id)]); if (!r) throw new NotFoundException('Festival not found');
    await this.audit.log(u, 'festival.hide', 'festivals', r.id); return { ok: true };
  }
}

const ALIAS: [RegExp, string][] = [[/\bdiwali\b|\bdeepawali\b|दिवाली|दीवाली|दीपावली|દિવાળી/i, 'Diwali'], [/\bholi\b|होली|હોળી/i, 'Holi'], [/christmas|\bxmas\b|क्रिसमस|ક્રિસમસ/i, 'Christmas'],
  [/navratri|navaratri|नवरात्र|નવરાત્ર/i, 'Sharad Navratri begins'], [/dussehra|dasara|dashehra|दशहरा|દશેરા/i, 'Dussehra'], [/rakhi|raksha ?bandhan|राखी|रक्षा ?बंधन|રક્ષા/i, 'Raksha Bandhan'],
  [/uttarayan|sankranti|patang|उत्तरायण|संक्रांति|ઉત્તરાયણ/i, 'Makar Sankranti / Uttarayan'], [/janmashtami|जन्माष्टमी|જન્માષ્ટમી/i, 'Janmashtami'], [/ganesh|ganpati|गणेश|गणपति|ગણેશ/i, 'Ganesh Chaturthi'],
  [/bakrid|bakri ?eid|eid ul[ -]?adha|बकरीद/i, 'Bakrid (Eid ul-Adha)'], [/\beid\b|ईद|ઈદ/i, 'Eid ul-Fitr'], [/dhanteras|धनतेरस/i, 'Dhanteras'], [/bhai ?dooj|भाई दूज/i, 'Bhai Dooj'],
  [/shivratri|शिवरात्रि/i, 'Maha Shivaratri'], [/ram ?navami|राम नवमी/i, 'Ram Navami'], [/new ?year|नया साल|नए साल|બેસતું વર્ષ|bestu ?varas/i, "New Year's Day"], [/karwa|करवा/i, 'Karwa Chauth'],
  [/guru nanak|गुरु नानक/i, 'Guru Nanak Jayanti'], [/independence|स्वतंत्रता|15 august/i, 'Independence Day'], [/republic|गणतंत्र|26 january/i, 'Republic Day'], [/chhath|छठ/i, 'Chhath Puja']];
export function festivalAsked(text: string): { name: string | null } | null {
  const t = text.toLowerCase();
  const general = /tyohar|tyohaar|tehvar|tehwar|त्योहार|त्यौहार|तहेवार|તહેવાર|festival|holidays? list|छुट्टियों की list/.test(t);
  const when = /\bkab\b|कब|\bwhen\b|kitni tarikh|किस तारीख|कौन सी तारीख|\bdate\b|ક્યારે/.test(t);
  for (const [re, name] of ALIAS) if (re.test(text) && (when || general || /aa raha|आ रहा|आने वाला|coming/.test(t))) return { name };
  return general ? { name: null } : null;
}
export async function festivalAnswer(db: Db, ask: { name: string | null }, text: string, lang: 'hi' | 'en' | 'gu') {
  const today = istToday(); const en = lang === 'en';
  const fmt = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(en ? 'en-IN' : 'hi-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const days = (d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
  const nm = (r: any) => en ? r.name : (r.name_hi ?? r.name);
  const left = (n: number) => n === 0 ? (en ? 'today' : 'आज') : n === 1 ? (en ? 'tomorrow' : 'कल') : en ? `in ${n} days` : `${n} दिन बाद`;
  const tent = (r: any) => r.tentative ? (en ? ' (date depends on the moon)' : ' (तारीख चाँद के हिसाब से बदल सकती है)') : '';
  if (ask.name) {
    const r = await db.one(`SELECT to_char(fest_date,'YYYY-MM-DD') d, name, name_hi, emoji, tentative FROM festivals WHERE is_active AND name=$1 AND fest_date >= $2::date ORDER BY fest_date LIMIT 1`, [ask.name, today]);
    if (!r) return en ? `I don't have the next date for ${ask.name} in the calendar yet.` : `${ask.name} की अगली तारीख अभी calendar में नहीं है।`;
    const n = days(r.d);
    return en ? `${r.emoji ?? ''} ${r.name} is on ${fmt(r.d)} – ${left(n)}${tent(r)}.`.trim() : `${r.emoji ?? ''} ${nm(r)} ${fmt(r.d)} को है – ${left(n)}${tent(r)}।`.trim();
  }
  const month = /is mahine|इस महीने|this month|aa mahine|આ મહિને/i.test(text);
  const rows = await db.q(month ? `SELECT to_char(fest_date,'YYYY-MM-DD') d, name, name_hi, emoji, tentative FROM festivals WHERE is_active AND date_trunc('month', fest_date)=date_trunc('month', $1::date) ORDER BY fest_date`
    : `SELECT to_char(fest_date,'YYYY-MM-DD') d, name, name_hi, emoji, tentative FROM festivals WHERE is_active AND fest_date >= $1::date ORDER BY fest_date LIMIT 6`, [today]);
  if (!rows.length) return en ? 'No festival in the calendar for this period.' : 'इस समय के लिए calendar में कोई त्योहार नहीं है।';
  const head = month ? (en ? 'Festivals this month:' : 'इस महीने के त्योहार:') : (en ? 'Coming festivals:' : 'आने वाले त्योहार:');
  return head + '\n' + rows.map((r: any) => `• ${r.emoji ?? ''} ${nm(r)} – ${new Date(r.d + 'T00:00:00Z').toLocaleDateString(en ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })}${r.tentative ? '*' : ''}`).join('\n');
}
