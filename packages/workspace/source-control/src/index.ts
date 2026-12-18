/**
 * Repository status for Source Control views, read without running any command
 * the repository chose: the hardened read settings, the `git status
 * --porcelain=v2` parser, VS Code's Merge / Staged / Changes grouping, and the
 * file comparison a row opens.
 */
export { classifyText, compareText, isRepositoryPath, readBlob, readFileDiff, UnsafeRepositoryPathError } from './diff.ts'
export type { Comparison, DiffReadOptions, DiffSideContent, WorkingFileReader } from './diff.ts'
export { FILTER_DRIVER_QUERY, GIT_READ_ENV, readHardeningArgs, repositoryFilterDrivers, UnsafeRepositoryConfigError } from './hardening.ts'
export { groupRecords, parseStatusV2 } from './porcelain-v2.ts'
export type { ParsedStatus, StatusRecord } from './porcelain-v2.ts'
export { resolveGitExecutable, SubprocessGitRunner } from './runner.ts'
export type { GitRunnerLimits } from './runner.ts'
export { readRepositoryContext, readRepositoryStatus, readStatusRecords, StatusOutputTooLargeError } from './status.ts'
export type {
  GitCommandOptions, GitCommandResult, GitCommandRunner, RepositoryContext, StatusReadOptions, StatusRecords,
} from './status.ts'
export type {
  ScmConflict, ScmDiffHunk, ScmDiffRequest, ScmDiffSide, ScmEntry, ScmFileDiff, ScmGroups, ScmHead, ScmRepositoryStatus, ScmStatus,
  ScmUnavailable,
} from './types.ts'
