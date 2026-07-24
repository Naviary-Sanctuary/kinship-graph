import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const reportPath = process.argv[2];
const reports = JSON.parse(reportPath ? readFileSync(reportPath, 'utf8') : readFileSync(0, 'utf8'));
assert.equal(Array.isArray(reports), true);
assert.equal(reports.length, 1);

const report = reports[0];
assert.equal(Array.isArray(report.files), true);
assert.deepEqual(report.bundled, []);

const paths = report.files.map(({ path }) => path);
const allowedTopLevelFiles = new Set([
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'package.json',
]);

assert.equal(paths.includes('package.json'), true);
assert.equal(paths.includes('README.md'), true);
assert.equal(paths.includes('CHANGELOG.md'), true);
assert.equal(paths.includes('CONTRIBUTING.md'), true);
assert.equal(paths.includes('CODE_OF_CONDUCT.md'), true);
assert.equal(paths.includes('LICENSE'), true);
assert.equal(paths.includes('SECURITY.md'), true);
assert.equal(paths.includes('dist/index.js'), true);
assert.equal(paths.includes('dist/index.d.ts'), true);
assert.equal(paths.includes('dist/layout.js'), true);
assert.equal(paths.includes('dist/layout.d.ts'), true);
assert.equal(
  paths.every((path) => path.startsWith('dist/') || allowedTopLevelFiles.has(path)),
  true,
  `Unexpected files in package:\n${paths
    .filter((path) => !path.startsWith('dist/') && !allowedTopLevelFiles.has(path))
    .join('\n')}`,
);
assert.equal(
  paths.some(
    (path) =>
      path === 'example/PUBLISH_SENTINEL' ||
      path.startsWith('example/') ||
      path.startsWith('src/') ||
      path.startsWith('tests/') ||
      path.startsWith('.github/') ||
      path.startsWith('node_modules/'),
  ),
  false,
);
