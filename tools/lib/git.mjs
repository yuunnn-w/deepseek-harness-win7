// SPDX-License-Identifier: LicenseRef-MITNC-1.0
// Thin git wrapper: all git access in this repo goes through here so error messages
// stay actionable (they usually mean "run make sync first").
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fail } from './fsx.mjs';

/**
 * @param {string[]} args
 * @param {{cwd?: string, input?: string, allowFail?: boolean, text?: boolean}} [options]
 */
export function git(args, options = {}) {
  if (options.cwd && !existsSync(options.cwd)) {
    if (options.allowFail) return { status: 128, stdout: '', stderr: `no such directory: ${options.cwd}` };
    fail(`git ${args.join(' ')}: working directory does not exist: ${options.cwd}`);
  }
  const result = spawnSync('git', args, {
    cwd: options.cwd,
    input: options.input,
    encoding: options.text === false ? 'buffer' : 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) fail(`failed to run git: ${result.error.message} (is git on PATH?)`);
  if (result.status !== 0 && !options.allowFail) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    fail(`git ${args.join(' ')} failed (exit ${result.status})\n${detail}`);
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

export function gitOk(cwd) {
  if (!cwd || !existsSync(cwd)) return false;
  return git(['rev-parse', '--git-dir'], { cwd, allowFail: true }).status === 0;
}

export function shortSha(sha) {
  return String(sha).slice(0, 7);
}
