import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const BUMP_RANK = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
};

const NON_RELEASE_SCOPES = new Set(['ci', 'docs', 'doc', 'test', 'tests', 'style']);

/**
 * Parses a version or tag string like `v1.2.3` or `1.2.3` into numeric semver parts.
 */
export function parseSemver(input) {
  if (!input || typeof input !== 'string') return null;
  const match = input.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

/**
 * Compares two parsed or string semvers. Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const va = typeof a === 'string' ? parseSemver(a) : a;
  const vb = typeof b === 'string' ? parseSemver(b) : b;
  if (!va && !vb) return 0;
  if (!va) return -1;
  if (!vb) return 1;
  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  return va.patch - vb.patch;
}

/**
 * Increments a base semver string according to the bump level.
 */
export function bumpSemver(baseVersion, bump) {
  const parsed = parseSemver(baseVersion);
  if (!parsed) {
    throw new Error(`Invalid base semver version: "${baseVersion}"`);
  }
  switch (bump) {
    case 'major':
      return `${parsed.major + 1}.0.0`;
    case 'minor':
      return `${parsed.major}.${parsed.minor + 1}.0`;
    case 'patch':
      return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
    case 'none':
    default:
      return null;
  }
}

/**
 * Classifies a single commit subject + body using Conventional Commits rules.
 */
export function classifyCommit(subject, body = '') {
  const cleanSubject = (subject || '').trim();
  const cleanBody = (body || '').trim();

  if (/BREAKING[ -]CHANGE\s*:/i.test(cleanBody)) {
    return 'major';
  }
  if (/^[a-zA-Z]+(\([^)]+\))?!:/.test(cleanSubject)) {
    return 'major';
  }

  const headerMatch = cleanSubject.match(/^([a-zA-Z]+)(?:\(([^)]+)\))?:\s*/);
  if (!headerMatch) {
    return 'none';
  }

  const type = headerMatch[1].toLowerCase();
  const scope = (headerMatch[2] || '').toLowerCase();

  if (type === 'feat') {
    if (NON_RELEASE_SCOPES.has(scope)) {
      return 'none';
    }
    return 'minor';
  }

  if (type === 'fix' || type === 'perf' || type === 'refactor' || type === 'revert') {
    if (NON_RELEASE_SCOPES.has(scope)) {
      return 'none';
    }
    return 'patch';
  }

  if ((type === 'chore' || type === 'build') && (scope === 'deps' || scope === 'deps-dev' || scope.startsWith('deps/'))) {
    return 'patch';
  }

  return 'none';
}

/**
 * Returns true if the changed file path is documentation, CI, or metadata-only.
 */
export function isNonReleaseFile(filePath) {
  const normalized = (filePath || '').replace(/\\/g, '/').trim();
  if (!normalized) return true;
  const lower = normalized.toLowerCase();
  if (lower.endsWith('.md')) return true;
  if (normalized.startsWith('.github/')) return true;
  if (normalized.startsWith('docs/')) return true;
  if (normalized === 'LICENSE' || normalized.startsWith('LICENSE.')) return true;
  if (normalized === '.gitignore') return true;
  return false;
}

/**
 * Computes the automated release decision and next semantic version.
 */
export function computeReleasePlan({
  tags = [],
  packageVersion = '1.0.0',
  commits = [],
  changedFiles = [],
  bumpOverride = 'auto',
  existingTags = [],
}) {
  const validSemverTags = tags
    .map((tag) => ({ tag, parsed: parseSemver(tag) }))
    .filter((entry) => entry.parsed !== null)
    .sort((a, b) => compareSemver(b.parsed, a.parsed));

  const latestTagEntry = validSemverTags[0] || null;
  const pkgParsed = parseSemver(packageVersion);

  let baseTag = latestTagEntry ? latestTagEntry.tag : '';
  let baseVersion = latestTagEntry
    ? `${latestTagEntry.parsed.major}.${latestTagEntry.parsed.minor}.${latestTagEntry.parsed.patch}`
    : (pkgParsed ? `${pkgParsed.major}.${pkgParsed.minor}.${pkgParsed.patch}` : '1.0.0');

  if (latestTagEntry && pkgParsed && compareSemver(pkgParsed, latestTagEntry.parsed) > 0) {
    baseVersion = `${pkgParsed.major}.${pkgParsed.minor}.${pkgParsed.patch}`;
  }

  const normalizedOverride = (bumpOverride || 'auto').toLowerCase();

  if (normalizedOverride !== 'auto') {
    if (!['major', 'minor', 'patch'].includes(normalizedOverride)) {
      throw new Error(`Unsupported bump override: "${bumpOverride}"`);
    }
    const nextVersion = bumpSemver(baseVersion, normalizedOverride);
    const nextTag = `v${nextVersion}`;
    if (existingTags.includes(nextTag)) {
      return {
        shouldRelease: false,
        bump: 'none',
        baseTag,
        baseVersion,
        nextVersion: null,
        nextTag: null,
        reason: `Target tag ${nextTag} already exists`,
      };
    }
    return {
      shouldRelease: true,
      bump: normalizedOverride,
      baseTag,
      baseVersion,
      nextVersion,
      nextTag,
      reason: `Manual ${normalizedOverride} release bump requested`,
    };
  }

  if (commits.length === 0) {
    return {
      shouldRelease: false,
      bump: 'none',
      baseTag,
      baseVersion,
      nextVersion: null,
      nextTag: null,
      reason: baseTag ? `No new commits since ${baseTag}` : 'No commits found',
    };
  }

  let highestBump = 'none';
  for (const commit of commits) {
    const level = classifyCommit(commit.subject, commit.body);
    if (BUMP_RANK[level] > BUMP_RANK[highestBump]) {
      highestBump = level;
    }
  }

  if (highestBump === 'none') {
    return {
      shouldRelease: false,
      bump: 'none',
      baseTag,
      baseVersion,
      nextVersion: null,
      nextTag: null,
      reason: 'No releasable feat, fix, perf, refactor, or dependency commits found',
    };
  }

  if (changedFiles.length > 0 && changedFiles.every((file) => isNonReleaseFile(file))) {
    return {
      shouldRelease: false,
      bump: 'none',
      baseTag,
      baseVersion,
      nextVersion: null,
      nextTag: null,
      reason: 'Only documentation or CI configuration files changed since last release',
    };
  }

  const nextVersion = bumpSemver(baseVersion, highestBump);
  const nextTag = `v${nextVersion}`;

  if (existingTags.includes(nextTag)) {
    return {
      shouldRelease: false,
      bump: 'none',
      baseTag,
      baseVersion,
      nextVersion: null,
      nextTag: null,
      reason: `Target tag ${nextTag} already exists`,
    };
  }

  return {
    shouldRelease: true,
    bump: highestBump,
    baseTag,
    baseVersion,
    nextVersion,
    nextTag,
    reason: `Computed ${highestBump} bump from ${commits.length} commit(s) since ${baseTag || 'initial commit'}`,
  };
}

function runGit(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function main() {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const mergedTagsRaw = runGit(['tag', '-l', 'v[0-9]*.[0-9]*.[0-9]*', '--merged', 'HEAD']);
  const tags = mergedTagsRaw ? mergedTagsRaw.split(/\r?\n/).filter(Boolean) : [];

  const allTagsRaw = runGit(['tag', '-l']);
  const existingTags = allTagsRaw ? allTagsRaw.split(/\r?\n/).filter(Boolean) : [];

  const validSemverTags = tags
    .map((tag) => ({ tag, parsed: parseSemver(tag) }))
    .filter((entry) => entry.parsed !== null)
    .sort((a, b) => compareSemver(b.parsed, a.parsed));

  const baseTag = validSemverTags[0]?.tag || '';
  const rangeArgs = baseTag ? [`${baseTag}..HEAD`] : ['HEAD'];

  const logRaw = runGit(['log', ...rangeArgs, '--no-merges', '--format=%H%x1f%s%x1f%b%x1e']);
  const commits = logRaw
    ? logRaw
        .split('\x1e')
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((record) => {
          const [hash = '', subject = '', body = ''] = record.split('\x1f');
          return { hash: hash.trim(), subject: subject.trim(), body: body.trim() };
        })
    : [];

  let changedFiles = [];
  if (baseTag) {
    const diffRaw = runGit(['diff', '--name-only', `${baseTag}..HEAD`]);
    changedFiles = diffRaw ? diffRaw.split(/\r?\n/).filter(Boolean) : [];
  } else if (commits.length > 0) {
    const diffRaw = runGit(['log', '--no-merges', '--name-only', '--pretty=format:']);
    changedFiles = diffRaw ? Array.from(new Set(diffRaw.split(/\r?\n/).filter(Boolean))) : [];
  }

  const plan = computeReleasePlan({
    tags,
    packageVersion: pkg.version,
    commits,
    changedFiles,
    bumpOverride: process.env.BUMP_OVERRIDE || 'auto',
    existingTags,
  });

  console.log('Release analysis:', JSON.stringify(plan, null, 2));

  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput) {
    const lines = [
      `should_release=${plan.shouldRelease ? 'true' : 'false'}`,
      `bump=${plan.bump}`,
      `base_tag=${plan.baseTag}`,
      `base_version=${plan.baseVersion}`,
      `next_version=${plan.nextVersion || ''}`,
      `next_tag=${plan.nextTag || ''}`,
      `reason=${plan.reason}`,
    ];
    fs.appendFileSync(githubOutput, lines.join('\n') + '\n', 'utf8');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
