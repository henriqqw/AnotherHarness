/**
 * Repository status for Source Control views, read without running any command
 * the repository chose: the hardened read settings, the `git status
 * --porcelain=v2` parser, VS Code's Merge / Staged / Changes grouping, the
 * file comparison a row opens, and the operations a view starts (with their
 * queue, failure codes and trust store).
 */
export { classifyText, compareText, isRepositoryPath, readBlob, readFileDiff, UnsafeRepositoryPathError } from './diff.ts'
export type { Comparison, DiffReadOptions, DiffSideContent, WorkingFileReader } from './diff.ts'
export { FILTER_DRIVER_QUERY, GIT_READ_ENV, readHardeningArgs, repositoryFilterDrivers, UnsafeRepositoryConfigError } from './hardening.ts'
export { groupRecords, parseStatusV2 } from './porcelain-v2.ts'
export type { ParsedStatus, StatusRecord } from './porcelain-v2.ts'
export {
  AHEAD_BEHIND_ARGS, commitFilesArgs, historyArgs, isCommitHash, parseAheadBehind, parseCommitFiles, parseHistory,
} from './history.ts'
export type { AheadBehind, HistoryPage } from './history.ts'
export { resolveGitExecutable, SubprocessGitRunner } from './runner.ts'
export type { GitRunnerLimits } from './runner.ts'
export {
  readInProgress, readRepositoryContext, readRepositoryStatus, readStatusRecords, StatusOutputTooLargeError,
} from './status.ts'
export {
  ABORT_ARGS, checkedPaths, checkoutArgs, classifyFailure, commitCommand, CONTINUE_ARGS, CONTINUE_ENV, discardPlan, failureText,
  GIT_WRITE_ENV, isBranchName, isRefName, parseRefs, pushArgs, redactCredentials, REFS_QUERY, RepositoryQueue, runOperation,
  ScmOperationError, stageArgs, stashArgs, TrustStore, unstageArgs,
} from './operations.ts'
export type {
  OperationRunOptions, ScmCheckoutRequest, ScmCommitRequest, ScmFailureCode, ScmPathRequest, ScmRef, TrustFileIo,
} from './operations.ts'
export type {
  GitCommandOptions, GitCommandResult, GitCommandRunner, RepositoryContext, StatusReadOptions, StatusRecords,
} from './status.ts'
export type {
  ScmCommit, ScmCommitFile, ScmConflict, ScmDiffHunk, ScmDiffRequest, ScmDiffSide, ScmEntry, ScmFileDiff, ScmGroups, ScmHead,
  ScmInProgress, ScmRepositoryStatus,
  ScmStatus, ScmUnavailable,
} from './types.ts'
