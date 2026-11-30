#!/usr/bin/env node
/** Read-only private workspace report. No network, ATS action, or certification. */
import { readFileSync } from 'node:fs';
import { parseSavedWorkspace } from './src/lib/workspace-bootstrap.ts';
import { APPLICATIONS_KEY, parseApplicationsStorage, parseWorkspaceExport } from './src/lib/storage.ts';
import { projectApplicationEvents } from './src/lib/application-events.ts';
import { buildWeeklyApplicationReport, formatWeeklyApplicationReport, previousCompleteWeekStart } from './src/lib/weekly-application-report.ts';

function args(argv: string[]): Record<string, string | boolean> {
  const options: Record<string, string | boolean> = {};
  const values = new Set(['--input', '--week-start', '--time-zone', '--as-of-utc', '--format']);
  for (let index = 0; index < argv.length; index++) {
    const key = argv[index];
    if (key === '--previous-week' && options[key] === undefined) { options[key] = true; continue; }
    if (!values.has(key) || options[key] !== undefined || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('WEEKLY_REPORT_ARGUMENTS');
    options[key] = argv[++index];
  }
  if (typeof options['--input'] !== 'string' || typeof options['--time-zone'] !== 'string' ||
      (options['--previous-week'] === true) === (typeof options['--week-start'] === 'string') ||
      options['--format'] && !['json', 'text'].includes(String(options['--format']))) throw new Error('WEEKLY_REPORT_ARGUMENTS');
  return options;
}

try {
  const options = args(process.argv.slice(2));
  // Intentional only-read input: no implicit discovery or access to another applicant's data.
  const input = JSON.parse(readFileSync(String(options['--input']), 'utf8')) as unknown;
  const backup = parseWorkspaceExport(input);
  const workspace = backup.ok ? null : parseSavedWorkspace(input);
  if (!backup.ok && !workspace) throw new Error('WEEKLY_REPORT_INVALID_WORKSPACE');
  const apps = backup.ok ? backup.workspace.applications : parseApplicationsStorage(workspace!.values[APPLICATIONS_KEY] ?? []);
  if (!apps) throw new Error('WEEKLY_REPORT_INVALID_APPLICATIONS');
  const asOfUtc = String(options['--as-of-utc'] || new Date().toISOString());
  const timeZone = String(options['--time-zone']);
  const weekStart = options['--previous-week'] ? previousCompleteWeekStart(asOfUtc, timeZone) : String(options['--week-start']);
  const report = buildWeeklyApplicationReport(apps, projectApplicationEvents, { weekStart, timeZone, asOfUtc });
  process.stdout.write(options['--format'] === 'json' ? `${JSON.stringify(report, null, 2)}\n` : `${formatWeeklyApplicationReport(report)}\n`);
} catch (error) {
  // Errors contain only stable codes; no private file contents or profile facts.
  const code = error instanceof Error && /^WEEKLY_REPORT_[A-Z_]+$/.test(error.message) ? error.message : 'WEEKLY_REPORT_FAILED';
  process.stderr.write(`${code}\n`);
  process.exitCode = 1;
}
