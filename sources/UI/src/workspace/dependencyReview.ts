import type { BrowserMap, Evidence } from './map';

const clean = (value: string) => value.replace(/[\r\n\t\u2028\u2029]/g, ' ');
const location = (e?: Evidence) =>
  e ? clean(e.source_file) + ' L' + e.line : 'no location recorded';

// Keep the handoff readable outside the workspace. Do not copy repository
// URLs, source snippets, arbitrary metadata or environment values.
export function dependencyReview(map: BrowserMap, target: string) {
  const { coverage, scan_summary, repo_name } = map.metadata;
  const units = new Map(map.containers.map((unit) => [unit.name, unit]));
  const links = map.relationships.containers
    .filter((edge) => edge.to === target)
    .sort((a, b) => a.from.localeCompare(b.from));
  const rows = [
    'Dependency review for ' + clean(target),
    clean(repo_name) + ' @ ' + (coverage?.revision ?? 'revision unknown'),
    scan_summary,
    'Skipped manifests ' +
      (coverage?.skipped_manifests ?? 'unknown') +
      ' · syntax warnings ' +
      (coverage?.syntax_warnings ?? 'unknown'),
    '',
    'Direct references to review (' + links.length + ')',
  ];
  const compose = links.filter((link) => link.label === 'depends_on');
  if (compose.length) {
    const restricted = compose.filter(
      (link) => link.source_profiles?.length,
    ).length;
    const unrestricted = compose.filter(
      (link) => link.source_profiles?.length === 0,
    ).length;
    rows.push(
      'Source profiles · ' +
        unrestricted +
        ' unrestricted · ' +
        restricted +
        ' profile-specific · ' +
        (compose.length - restricted - unrestricted) +
        ' unknown',
      '',
    );
  }
  for (const link of links) {
    const source = units.get(link.from);
    rows.push(
      '[ ] ' +
        clean(link.from) +
        ' → ' +
        clean(target) +
        ' · ' +
        clean(link.label) +
        (link.source_profiles?.length
          ? ' · profiles ' + link.source_profiles.map(clean).join(', ')
          : ''),
      '    Service declaration  ' +
        location(source?.deployment ?? source?.evidence),
      '    Reference            ' + location(link.evidence),
    );
  }
  if (!links.length)
    rows.push('No incoming links recorded. Check for missing configuration.');
  rows.push(
    '',
    'Compose depends_on describes startup order. A configured endpoint names a Kubernetes Service.',
    'Check active profiles, overlays and shared settings. Confirm runtime use and ownership with the team.',
    'This list covers one scan. Missing links do not establish independence.',
  );
  return rows.join('\n') + '\n';
}
