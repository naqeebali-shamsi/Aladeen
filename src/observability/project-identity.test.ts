import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectIdForPath } from '../learning/scope.js';
import { normalizeRemoteUrl, ProjectResolver } from './project-identity.js';

const git = vi.hoisted(() => vi.fn((): string => { throw new Error('no history'); }));
vi.mock('node:child_process', () => ({ execFileSync: git }));

const temporary: string[] = [];
function fixture(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'project-identity-'));
  temporary.push(dir);
  return dir;
}
afterEach(() => {
  git.mockReset();
  git.mockImplementation(() => { throw new Error('no history'); });
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('normalizeRemoteUrl', () => {
  it.each([
    'git@host:Owner/Repo.git',
    'ssh://git@host:22/owner/repo',
    'https://user:token@host/owner/repo.git/',
  ])('normalizes %s', (url) => {
    expect(normalizeRemoteUrl(url)).toBe('host/owner/repo');
  });
  it.each(['/tmp/repo', '../repo', 'C:\\repo', 'not a remote', 'file:///owner/repo', 'https://host/repo'])('rejects local or malformed remote %s', (url) => {
    expect(normalizeRemoteUrl(url)).toBeUndefined();
  });
});

describe('ProjectResolver', () => {
  it('unifies remote hints and keys the cache by both cwd and hint', () => {
    const root = fixture();
    const resolver = new ProjectResolver({ homeDir: path.join(root, 'home') });
    const a = resolver.resolve(root, { remoteUrl: 'git@host:Owner/Repo.git' });
    const b = resolver.resolve(root, { remoteUrl: 'https://user:token@host/owner/repo.git/' });
    const c = resolver.resolve(root, { remoteUrl: 'ssh://git@host:22/owner/repo' });
    expect(a?.projectId).toMatch(/^project:[a-f0-9]{64}$/);
    expect(a?.source).toBe('git-remote');
    expect(a?.projectId).toBe(b?.projectId);
    expect(a?.projectId).toBe(c?.projectId);
    expect(resolver.resolve(root, { remoteUrl: 'git@host:owner/other.git' })?.projectId).not.toBe(a?.projectId);
  });

  it('finds shared configuration from a subfolder and a linked worktree', () => {
    const dir = fixture();
    const main = path.join(dir, 'main');
    const nested = path.join(main, 'src', 'nested');
    const worktree = path.join(dir, 'worktree');
    const gitDir = path.join(main, '.git');
    const linkedGit = path.join(gitDir, 'worktrees', 'linked');
    mkdirSync(nested, { recursive: true });
    mkdirSync(linkedGit, { recursive: true });
    mkdirSync(worktree);
    writeFileSync(path.join(gitDir, 'config'), '[core]\n  bare = false\n[remote "origin"]\n  url = git@host:Owner/Repo.git\n');
    writeFileSync(path.join(worktree, '.git'), `gitdir: ${path.relative(worktree, linkedGit)}\n`);
    writeFileSync(path.join(linkedGit, 'commondir'), '../..\n');
    writeFileSync(path.join(linkedGit, 'gitdir'), path.join(worktree, '.git'));
    const resolver = new ProjectResolver({ homeDir: path.join(dir, 'home') });
    const expected = resolver.resolve(main);
    expect(expected?.source).toBe('git-remote');
    expect(expected?.label).toBe('repo');
    expect(resolver.resolve(nested)?.projectId).toBe(expected?.projectId);
    expect(resolver.resolve(worktree)?.projectId).toBe(expected?.projectId);
    expect(resolver.resolve(path.join(nested, 'missing'))?.projectId).toBe(expected?.projectId);
  });

  it('rejects foreign gitdirs while accepting a superproject submodule', () => {
    const dir = fixture();
    const foreign = path.join(dir, 'foreign', '.git');
    const checkout = path.join(dir, 'checkout');
    const superproject = path.join(dir, 'super');
    const submodule = path.join(superproject, 'sub');
    const moduleGit = path.join(superproject, '.git', 'modules', 'sub');
    mkdirSync(foreign, { recursive: true });
    mkdirSync(checkout);
    mkdirSync(submodule, { recursive: true });
    mkdirSync(moduleGit, { recursive: true });
    writeFileSync(path.join(foreign, 'config'), '[remote "origin"]\nurl = git@host:owner/foreign.git\n');
    writeFileSync(path.join(checkout, '.git'), `gitdir: ${foreign}\n`);
    writeFileSync(path.join(moduleGit, 'config'), '[remote "origin"]\nurl = git@host:owner/sub.git\n');
    writeFileSync(path.join(submodule, '.git'), `gitdir: ${path.relative(submodule, moduleGit)}\n`);
    const resolver = new ProjectResolver({ homeDir: path.join(dir, 'home') });
    expect(resolver.resolve(checkout)?.projectId).toBe(projectIdForPath(checkout));
    expect(resolver.resolve(submodule)?.label).toBe('sub');
    expect(resolver.resolve(submodule)?.source).toBe('git-remote');
  });

  it('rejects network metadata paths and oversized metadata', () => {
    const dir = fixture();
    const repo = path.join(dir, 'repo');
    const gitDir = path.join(repo, '.git');
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(path.join(gitDir, 'config'), '[remote "origin"]\nurl = git@host:owner/repo.git\n');
    writeFileSync(path.join(gitDir, 'commondir'), '\\\\server\\share');
    expect(new ProjectResolver({ homeDir: path.join(dir, 'home') }).resolve(repo)?.source).toBe('cwd');
    writeFileSync(path.join(gitDir, 'commondir'), '');
    writeFileSync(path.join(gitDir, 'config'), 'x'.repeat(1024 * 1024 + 1));
    expect(new ProjectResolver({ homeDir: path.join(dir, 'home') }).resolve(repo)?.source).toBe('cwd');
    const other = path.join(dir, 'other');
    mkdirSync(other);
    writeFileSync(path.join(other, '.git'), 'gitdir: \\\\server\\share\n');
    expect(new ProjectResolver({ homeDir: path.join(dir, 'home') }).resolve(other)?.source).toBe('cwd');
  });

  it('computes and caches weaker history and lexical aliases on demand', () => {
    const dir = fixture();
    const repo = path.join(dir, 'repo');
    const nested = path.join(repo, 'src');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    mkdirSync(nested);
    const sha = 'a'.repeat(40);
    git.mockReturnValue(`${sha}\n`);
    const history = new ProjectResolver({ homeDir: path.join(dir, 'home') }).resolve(repo);
    writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\nurl = git@host:owner/repo.git\n');
    const resolver = new ProjectResolver({ homeDir: path.join(dir, 'home') });
    const current = resolver.resolve(nested);
    git.mockClear();
    expect(git).not.toHaveBeenCalled();
    const aliases = resolver.aliases(nested);
    expect(aliases).toContain(history?.projectId);
    expect(aliases).toContain(projectIdForPath(repo));
    expect(aliases).toContain(projectIdForPath(nested));
    expect(aliases).not.toContain(current?.projectId);
    resolver.aliases(nested);
    expect(git).toHaveBeenCalledTimes(1);
  });

  it('uses the smallest root commit to join clones without remotes', () => {
    const dir = fixture();
    const first = path.join(dir, 'first');
    const second = path.join(dir, 'second');
    mkdirSync(path.join(first, '.git'), { recursive: true });
    mkdirSync(path.join(second, '.git'), { recursive: true });
    const shaA = 'a'.repeat(40);
    const shaB = 'b'.repeat(40);
    git.mockReturnValueOnce(`${shaB}\n${shaA}\n`).mockReturnValueOnce(`${shaA}\n`);
    const resolver = new ProjectResolver({ homeDir: path.join(dir, 'home') });
    const identity = resolver.resolve(first);
    expect(identity?.source).toBe('git-history');
    expect(identity?.projectId).toBe(resolver.resolve(second)?.projectId);
    expect(git).toHaveBeenCalledWith('git', ['-C', first, 'rev-list', '--max-parents=0', 'HEAD'], {
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
    });
  });

  it('does not identify home or filesystem roots without an explicit valid remote', () => {
    const home = fixture();
    const resolver = new ProjectResolver({ homeDir: home });
    expect(resolver.resolve(home)).toBeUndefined();
    expect(resolver.resolve('~')).toBeUndefined();
    expect(resolver.resolve(path.parse(home).root)).toBeUndefined();
    expect(resolver.resolve(path.parse(home).root, { remoteUrl: 'invalid' })).toBeUndefined();
    expect(resolver.resolve(home, { remoteUrl: 'git@host:owner/repo.git' })?.source).toBe('git-remote');
  });

  it('requires a dominant repository among distinct changed files', () => {
    const home = fixture();
    const repo = path.join(home, 'repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'config'), '[remote "origin"]\nurl = git@host:owner/repo.git\n');
    const resolver = new ProjectResolver({ homeDir: home });
    const files = Array.from({ length: 9 }, (_, i) => path.join(repo, 'missing', `${i}.ts`));
    const outside = Array.from({ length: 5 }, (_, i) => path.join(home, 'outside', `${i}.ts`));
    const expected = resolver.resolve(repo);
    expect(resolver.resolveFromFiles([...files, outside[0]])).toEqual(expected);
    expect(resolver.resolveFromFiles([...files.slice(0, 5), ...outside])).toBeUndefined();
    expect(resolver.resolveFromFiles(files.slice(0, 2))).toBeUndefined();
    expect(resolver.resolveFromFiles([...files.slice(0, 3), files[0], ...outside.slice(0, 2)])).toBeUndefined();
    expect(resolver.resolveFromFiles(['repo/missing/0.ts', '~/repo/missing/1.ts', 'repo/missing/2.ts'], home)).toEqual(expected);
  });

  it('ignores repositories at home and uses lexical cwd for missing unrelated directories', () => {
    const home = fixture();
    const child = path.join(home, 'project');
    mkdirSync(path.join(home, '.git'));
    mkdirSync(child);
    writeFileSync(path.join(home, '.git', 'config'), '[remote "origin"]\nurl = git@host:owner/dotfiles.git\n');
    const resolver = new ProjectResolver({ homeDir: home });
    expect(resolver.resolve(child)).toEqual({ projectId: projectIdForPath(child), source: 'cwd', label: 'project' });
    const missing = path.join(home, 'missing');
    expect(resolver.resolve(missing)?.projectId).toBe(projectIdForPath(missing));
    const elsewhere = path.join(fixture(), 'missing');
    expect(resolver.resolve(elsewhere)?.projectId).toBe(projectIdForPath(elsewhere));
    expect(resolver.resolve(elsewhere, { remoteUrl: 'git@host:owner/repo.git' })?.source).toBe('git-remote');
  });
});
