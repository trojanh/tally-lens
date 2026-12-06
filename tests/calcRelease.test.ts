import { describe, it, expect } from 'vitest';
import {
  parseSemver,
  compareSemver,
  bumpSemver,
  classifyCommit,
  isNonReleaseFile,
  computeReleasePlan,
} from '../.github/scripts/calc-release.mjs';

describe('Auto-Release Version Calculator', () => {
  it('parses and compares semver tags numerically', () => {
    expect(parseSemver('v1.10.2')).toEqual({ major: 1, minor: 10, patch: 2 });
    expect(parseSemver('2.0.0')).toEqual({ major: 2, minor: 0, patch: 0 });
    expect(parseSemver('invalid-tag')).toBeNull();

    expect(compareSemver('v1.10.0', 'v1.2.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.0.0', 'v1.0.0')).toBe(0);
    expect(compareSemver('v1.9.9', 'v2.0.0')).toBeLessThan(0);
  });

  it('bumps versions cleanly for major, minor, and patch', () => {
    expect(bumpSemver('1.2.3', 'patch')).toBe('1.2.4');
    expect(bumpSemver('1.2.3', 'minor')).toBe('1.3.0');
    expect(bumpSemver('1.2.3', 'major')).toBe('2.0.0');
    expect(bumpSemver('1.2.3', 'none')).toBeNull();
  });

  it('classifies Conventional Commits accurately', () => {
    expect(classifyCommit('feat: add GST portal exporter')).toBe('minor');
    expect(classifyCommit('feat(ocr): support PDF invoices')).toBe('minor');
    expect(classifyCommit('fix: handle zero round-off')).toBe('patch');
    expect(classifyCommit('perf(ocr): speed up binarization')).toBe('patch');
    expect(classifyCommit('refactor: extract xml builder')).toBe('patch');
    expect(classifyCommit('chore(deps): bump xlsx from 0.18.5 to 0.19.0')).toBe('patch');
    expect(classifyCommit('chore(deps-dev): bump electron from 33.4.11 to 42.11.16')).toBe('patch');
    expect(classifyCommit('fix(deps): align vite to 6.x')).toBe('patch');

    // Breaking changes
    expect(classifyCommit('feat!: redesign settings schema')).toBe('major');
    expect(classifyCommit('fix: update API', 'BREAKING CHANGE: removes old CLI flag')).toBe('major');

    // Non-release commits
    expect(classifyCommit('docs: update installation guide')).toBe('none');
    expect(classifyCommit('ci(release): fix PowerShell flag')).toBe('none');
    expect(classifyCommit('fix(ci): adjust workflow trigger')).toBe('none');
    expect(classifyCommit('test: add bill parser cases')).toBe('none');
    expect(classifyCommit('chore: format code')).toBe('none');
  });

  it('identifies documentation and CI-only file paths', () => {
    expect(isNonReleaseFile('README.md')).toBe(true);
    expect(isNonReleaseFile('.github/workflows/ci.yml')).toBe(true);
    expect(isNonReleaseFile('docs/architecture.md')).toBe(true);
    expect(isNonReleaseFile('LICENSE')).toBe(true);
    expect(isNonReleaseFile('.gitignore')).toBe(true);

    expect(isNonReleaseFile('src/App.tsx')).toBe(false);
    expect(isNonReleaseFile('electron/main.ts')).toBe(false);
    expect(isNonReleaseFile('package.json')).toBe(false);
  });

  it('computes minor release when feat commits exist since latest tag', () => {
    const plan = computeReleasePlan({
      tags: ['v1.0.0', 'v0.9.0'],
      packageVersion: '1.0.0',
      commits: [
        { subject: 'feat: add GST portal export utility' },
        { subject: 'chore(deps-dev): bump electron to 42.11.16' },
        { subject: 'fix(ci): fix workflow syntax' },
      ],
      changedFiles: ['src/utils/gstPortalExporter.ts', 'package.json', '.github/workflows/ci.yml'],
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('minor');
    expect(plan.baseTag).toBe('v1.0.0');
    expect(plan.nextVersion).toBe('1.1.0');
    expect(plan.nextTag).toBe('v1.1.0');
  });

  it('computes patch release for dependency updates and fixes', () => {
    const plan = computeReleasePlan({
      tags: ['v1.2.0', 'v1.10.0'],
      packageVersion: '1.0.0',
      commits: [{ subject: 'chore(deps): bump vitest to 5.1.0' }],
      changedFiles: ['package.json', 'package-lock.json'],
    });

    expect(plan.shouldRelease).toBe(true);
    expect(plan.bump).toBe('patch');
    expect(plan.baseTag).toBe('v1.10.0');
    expect(plan.nextVersion).toBe('1.10.1');
    expect(plan.nextTag).toBe('v1.10.1');
  });

  it('skips release when only docs/CI commits or files exist', () => {
    const ciOnly = computeReleasePlan({
      tags: ['v1.0.0'],
      packageVersion: '1.0.0',
      commits: [{ subject: 'fix(ci): update cache key' }, { subject: 'docs: clarify setup' }],
      changedFiles: ['.github/workflows/ci.yml', 'README.md'],
    });
    expect(ciOnly.shouldRelease).toBe(false);

    const filesOnlyDocs = computeReleasePlan({
      tags: ['v1.0.0'],
      packageVersion: '1.0.0',
      commits: [{ subject: 'fix: typo in readme' }],
      changedFiles: ['README.md'],
    });
    expect(filesOnlyDocs.shouldRelease).toBe(false);
  });

  it('skips release if no new commits exist or tag already exists, unless manually overridden', () => {
    const noCommits = computeReleasePlan({
      tags: ['v1.0.0'],
      packageVersion: '1.0.0',
      commits: [],
      changedFiles: [],
    });
    expect(noCommits.shouldRelease).toBe(false);

    const existingTag = computeReleasePlan({
      tags: ['v1.0.0'],
      existingTags: ['v1.0.0', 'v1.0.1'],
      packageVersion: '1.0.0',
      commits: [{ subject: 'fix: bug' }],
      changedFiles: ['src/App.tsx'],
    });
    expect(existingTag.shouldRelease).toBe(false);

    const manualBump = computeReleasePlan({
      tags: ['v1.0.0'],
      existingTags: ['v1.0.0'],
      packageVersion: '1.0.0',
      commits: [],
      changedFiles: [],
      bumpOverride: 'minor',
    });
    expect(manualBump.shouldRelease).toBe(true);
    expect(manualBump.nextTag).toBe('v1.1.0');
  });
});
