/** Mask anything that looks like personal identity / money / contact data. */
export function redact(t: string): string {
  return t
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN]')
    .replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/gi, '[IFSC]')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[ID]')
    .replace(/\b\d{9,18}\b/g, '[NUMBER]')
    .replace(/(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[PHONE]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]');
}
