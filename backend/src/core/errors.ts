import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('API');
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (e instanceof HttpException) { const r: any = e.getResponse(); return res.status(e.getStatus()).json(typeof r === 'string' ? { statusCode: e.getStatus(), message: r } : { statusCode: e.getStatus(), ...r }); }
    const map: Record<string, [number, string]> = {
      '23505': [409, 'A record with the same unique value already exists'], '23503': [400, 'Referenced record does not exist or is in use'],
      '23514': [400, 'Value violates a business rule'], '23502': [400, 'A required value is missing'], '22P02': [400, 'Invalid value format'], 'P0001': [409, e.message],
    };
    if (e?.code && map[e.code]) { const [s, m] = map[e.code]; return res.status(s).json({ statusCode: s, message: m, detail: e.detail || e.constraint }); }
    if (e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ statusCode: 413, message: 'File too large' });
    this.log.error(e?.stack || e);
    res.status(500).json({ statusCode: 500, message: 'Internal server error' });
  }
}
