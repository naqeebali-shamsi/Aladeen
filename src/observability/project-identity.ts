import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectIdForPath } from '../learning/scope.js';
import type { ProjectIdSource } from './session-trace.js';

export interface ProjectIdentity { projectId: string; source: ProjectIdSource; label: string }

export function normalizeRemoteUrl(input: string): string | undefined {
  const value = input.trim();
  let host: string;
  let pathname: string;
  const scp = /^(?:[^@/:\s]+@)?([^/:\s]+):([^\s]+)$/.exec(value);
  if (scp && !/^[a-z]:$/i.test(scp[1] + ':') && !value.includes('://')) {
    host = scp[1];
    pathname = scp[2];
  } else {
    try {
      const url = new URL(value);
      if (!['ssh:', 'https:', 'http:', 'git:'].includes(url.protocol) || !url.hostname || url.search || url.hash) return undefined;
      host = url.hostname;
      pathname = url.pathname;
    } catch {
      return undefined;
    }
  }
  const parts = pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length < 2 || parts.some((part) => !part || part === '.' || part === '..' || /[\s\\?#]/.test(part))) return undefined;
  parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  if (!parts[parts.length - 1] || !/^[a-z0-9.-]+$/i.test(host)) return undefined;
  return `${host}/${parts.join('/')}`.toLowerCase();
}

function readText(file: string): string | undefined {
  try {
    const stat = lstatSync(file);
    return stat.isFile() && stat.size <= 1024 * 1024 ? readFileSync(file, 'utf8') : undefined;
  } catch { return undefined; }
}

function networkPath(value: string): boolean {
  return /^[\\/]{2}/.test(value);
}

function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return !!relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function validGitFile(root: string, dotGit: string, gitDir: string): boolean {
  try {
    const actualGitDir = realpathSync(gitDir);
    if (networkPath(actualGitDir)) return false;
    const back = readText(path.join(gitDir, 'gitdir'))?.trim();
    if (back && !networkPath(back)) {
      try {
        if (realpathSync(path.resolve(gitDir, back)) === realpathSync(dotGit)) return true;
      } catch { /* A broken back-pointer cannot validate a worktree. */ }
    }
    let parent = path.dirname(root);
    while (parent !== path.dirname(parent)) {
      const git = path.join(parent, '.git');
      const modules = path.join(git, 'modules');
      try {
        const actualGit = realpathSync(git);
        const actualModules = realpathSync(modules);
        if (!networkPath(actualGit) && inside(actualGit, actualModules) && inside(actualModules, actualGitDir)) return true;
      } catch { /* No submodule directory at this ancestor. */ }
      parent = path.dirname(parent);
    }
  } catch { /* Invalid or missing git directory. */ }
  return false;
}

function rootCommit(root: string): string | undefined {
  try {
    return execFileSync('git', ['-C', root, 'rev-list', '--max-parents=0', 'HEAD'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    }).split(/\s+/).filter((sha) => /^[a-f0-9]{40,64}$/i.test(sha)).sort()[0];
  } catch { return undefined; }
}

function directory(file: string): boolean {
  try { return statSync(file).isDirectory(); } catch { return false; }
}

function origin(config: string | undefined): string | undefined {
  if (!config) return undefined;
  let inOrigin = false;
  for (const line of config.split(/\r?\n/)) {
    const section = /^\s*\[([^\]]+)\]/.exec(line);
    if (section) {
      inOrigin = /^remote\s+"origin"$/i.test(section[1].trim());
      continue;
    }
    if (inOrigin) {
      const entry = /^\s*url\s*=\s*(.*?)\s*$/.exec(line);
      if (entry) return entry[1].replace(/^"(.*)"$/, '$1');
    }
  }
  return undefined;
}

interface Repository { root: string; commonDir: string }

function findRepository(cwd: string): Repository | undefined {
  if (!path.isAbsolute(cwd) || networkPath(cwd)) return undefined;
  let current = path.resolve(cwd);
  while (true) {
    if (directory(current)) {
      const dotGit = path.join(current, '.git');
      let gitDir: string | undefined;
      if (directory(dotGit)) gitDir = dotGit;
      else {
        const gitFile = readText(dotGit);
        const match = gitFile && /^gitdir:\s*(.+)\s*$/im.exec(gitFile);
        const target = match?.[1].trim();
        if (target && !networkPath(target)) {
          const candidate = path.resolve(current, target);
          if (!networkPath(candidate) && validGitFile(current, dotGit, candidate)) gitDir = candidate;
        }
      }
      if (gitDir) {
        const common = readText(path.join(gitDir, 'commondir'))?.trim();
        if (common && networkPath(common)) return undefined;
        const commonDir = common ? path.resolve(gitDir, common) : gitDir;
        if (networkPath(commonDir)) return undefined;
        try {
          if (networkPath(realpathSync(commonDir))) return undefined;
        } catch { return undefined; }
        return { root: current, commonDir };
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function hash(value: string): string {
  return 'project:' + createHash('sha256').update(value).digest('hex');
}

export class ProjectResolver {
  private readonly homeDir: string;
  private readonly cache = new Map<string, ProjectIdentity | undefined>();
  private readonly aliasCache = new Map<string, string[]>();

  constructor(deps?: { homeDir?: string }) {
    this.homeDir = path.resolve(deps?.homeDir ?? os.homedir());
  }

  resolve(cwd: string, hints?: { remoteUrl?: string }): ProjectIdentity | undefined {
    const key = JSON.stringify([cwd, hints?.remoteUrl]);
    if (this.cache.has(key)) return this.cache.get(key);
    const lexical = projectIdForPath(cwd);
    if (!lexical) return undefined;
    const hintedRemote = normalizeRemoteUrl(hints?.remoteUrl ?? '');
    const expanded = cwd === '~' ? this.homeDir : /^~[\\/]/.test(cwd) ? path.resolve(this.homeDir, cwd.slice(2)) : cwd;
    const root = /^[a-z]:[\\/]/i.test(expanded) || /^\\\\/.test(expanded)
      ? path.win32.parse(path.win32.resolve(expanded)).root === path.win32.resolve(expanded)
      : path.isAbsolute(expanded) && path.parse(path.resolve(expanded)).root === path.resolve(expanded);
    if (!hintedRemote && (root || projectIdForPath(expanded) === projectIdForPath(this.homeDir))) {
      this.cache.set(key, undefined);
      return undefined;
    }
    let repo = findRepository(expanded);
    const ignored = !!repo && (projectIdForPath(repo.root) === projectIdForPath(this.homeDir) || path.parse(repo.root).root === repo.root);
    if (ignored) repo = undefined;
    const remote = hintedRemote ?? normalizeRemoteUrl((repo ? origin(readText(path.join(repo.commonDir, 'config'))) : undefined) ?? '');
    let result: ProjectIdentity;
    if (remote) {
      result = { projectId: hash('git-remote:' + remote), source: 'git-remote', label: remote.split('/').pop()! };
    } else {
      const commit = repo ? rootCommit(repo.root) : undefined;
      const mainDir = repo && path.basename(repo.commonDir) === '.git' ? path.dirname(repo.commonDir) : repo?.root;
      result = commit
        ? { projectId: hash('git-history:' + commit), source: 'git-history', label: path.basename(mainDir!) }
        : { projectId: lexical, source: 'cwd', label: path.basename((mainDir ?? cwd).replace(/[\\/]+$/, '')) || cwd };
    }
    this.cache.set(key, result);
    return result;
  }

  aliases(cwd: string): string[] {
    const cached = this.aliasCache.get(cwd);
    if (cached) return [...cached];
    const identity = this.resolve(cwd);
    if (!identity) return [];
    const expanded = cwd === '~' ? this.homeDir : /^~[\\/]/.test(cwd) ? path.resolve(this.homeDir, cwd.slice(2)) : cwd;
    let repo = findRepository(expanded);
    if (repo && (projectIdForPath(repo.root) === projectIdForPath(this.homeDir) || path.parse(repo.root).root === repo.root)) repo = undefined;
    const ids = new Set<string>();
    if (repo && identity.source === 'git-remote') {
      const commit = rootCommit(repo.root);
      if (commit) ids.add(hash('git-history:' + commit));
    }
    for (const candidate of [repo?.root, cwd]) {
      if (!candidate) continue;
      const id = projectIdForPath(candidate);
      if (id && id !== identity.projectId) ids.add(id);
    }
    ids.delete(identity.projectId);
    const aliases = [...ids];
    this.aliasCache.set(cwd, aliases);
    return [...aliases];
  }

  resolveFromFiles(files: string[], cwd?: string): ProjectIdentity | undefined {
    const distinct = new Set<string>();
    const base = cwd === '~' ? this.homeDir : cwd && /^~[\\/]/.test(cwd) ? path.resolve(this.homeDir, cwd.slice(2)) : cwd;
    for (const file of files) {
      const expanded = file === '~' ? this.homeDir : /^~[\\/]/.test(file) ? path.resolve(this.homeDir, file.slice(2)) : file;
      distinct.add(path.isAbsolute(expanded) ? path.normalize(expanded) : base && path.isAbsolute(base) ? path.resolve(base, expanded) : expanded);
    }
    if (distinct.size < 3) return undefined;
    const counts = new Map<string, { identity: ProjectIdentity; count: number }>();
    for (const file of distinct) {
      if (!path.isAbsolute(file)) continue;
      const identity = this.resolve(path.dirname(file));
      if (!identity || identity.source === 'cwd') continue;
      const entry = counts.get(identity.projectId);
      if (entry) entry.count++;
      else counts.set(identity.projectId, { identity, count: 1 });
    }
    for (const { identity, count } of counts.values()) {
      if (count >= 3 && count / distinct.size >= 0.8) return identity;
    }
    return undefined;
  }
}
