export type BumpLevel = 'major' | 'minor' | 'patch' | 'none';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
}

export interface CommitInfo {
  hash?: string;
  subject: string;
  body?: string;
}

export interface ReleasePlanInput {
  tags?: string[];
  packageVersion?: string;
  commits?: CommitInfo[];
  changedFiles?: string[];
  bumpOverride?: 'auto' | 'major' | 'minor' | 'patch';
  existingTags?: string[];
}

export interface ReleasePlan {
  shouldRelease: boolean;
  bump: BumpLevel;
  baseTag: string;
  baseVersion: string;
  nextVersion: string | null;
  nextTag: string | null;
  reason: string;
}

export function parseSemver(input: string): ParsedSemver | null;
export function compareSemver(a: string | ParsedSemver, b: string | ParsedSemver): number;
export function bumpSemver(baseVersion: string, bump: BumpLevel): string | null;
export function classifyCommit(subject: string, body?: string): BumpLevel;
export function isNonReleaseFile(filePath: string): boolean;
export function computeReleasePlan(input: ReleasePlanInput): ReleasePlan;
