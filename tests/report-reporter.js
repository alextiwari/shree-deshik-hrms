// Jest reporter → documentation/TEST_REPORT.md (Passed / Failed / Not Tested)
const fs = require('fs');
const path = require('path');
class ReportReporter {
  onRunComplete(_ctx, results) {
    const rows = [];
    for (const f of results.testResults) for (const t of f.testResults) rows.push({ suite: t.ancestorTitles.join(' › '), name: t.title, status: t.status, ms: t.duration || 0 });
    const out = path.join(__dirname, '../documentation/TEST_REPORT_AUTOMATED.md');
    const n = (s) => rows.filter((r) => r.status === s).length;
    const lines = [
      '# Automated test results', '', `Run: ${new Date().toISOString()}  ·  Node ${process.version}  ·  PostgreSQL (real database, migrations applied fresh)`, '',
      `**Passed: ${n('passed')}  ·  Failed: ${n('failed')}  ·  Skipped: ${n('pending') + n('skipped')}**`, '',
      '| Suite | Test | Result |', '|---|---|---|',
      ...rows.map((r) => `| ${r.suite} | ${r.name} | ${r.status === 'passed' ? 'Passed' : r.status === 'failed' ? '**Failed**' : 'Not run'} |`),
    ];
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, lines.join('\n') + '\n');
  }
}
module.exports = ReportReporter;
