import { z } from 'zod';
import type { GitAction } from './actions';
import type { GitQuery } from './inquiry';
import type { CloneRequest } from './repos';
import type { MergeDraft } from './merge';
import { MAX_TYPED } from './typed';
import type { GitDiffTarget } from './types';

/** Relativo à raiz: sem byte nulo, sem sair da pasta e sem ser absoluto. O main ainda confere com o status. */
export const gitPathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((p) => !p.includes('\0') && !p.startsWith('/') && !/^[A-Za-z]:/.test(p) && !p.split('/').includes('..'), 'caminho inválido');
export const gitHashSchema = z.string().regex(/^[0-9a-f]{40,64}$/, 'commit inválido');
const branch = z.string().min(1).max(250);
const remote = z.string().min(1).max(200);
const message = z.string().min(1).max(100_000);
export const gitSourceSchema = z.object({ kind: z.enum(['branch', 'remote']), name: branch });
const source = gitSourceSchema;
/** Pasta do sistema, fora do repositório. */
// eslint-disable-next-line no-control-regex
const folder = z.string().min(1).max(4096).refine((p) => !/[\x00-\x1f]/.test(p), 'caminho inválido');
export const gitCloneSchema: z.ZodType<CloneRequest> = z.object({ url: z.string().min(1).max(2000), parent: folder, name: z.string().min(1).max(255), submodules: z.boolean() });
const paths = z.array(gitPathSchema).min(1).max(10_000);

export const gitActionSchema: z.ZodType<GitAction> = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['stage', 'unstage', 'discard', 'trash']), paths }),
  z.object({ type: z.literal('ignore'), path: gitPathSchema, rule: z.enum(['file', 'folder', 'extension']) }),
  z.object({ type: z.literal('commit'), message }),
  z.object({ type: z.literal('switch'), branch, remote: z.boolean() }),
  z.object({ type: z.literal('createBranch'), name: branch, start: gitHashSchema.nullable(), checkout: z.boolean() }),
  z.object({ type: z.literal('fetch') }),
  z.object({ type: z.literal('pull'), mode: z.enum(['ff', 'merge', 'rebase']) }),
  z.object({ type: z.literal('push'), setUpstream: remote.nullable() }),
  z.object({ type: z.enum(['stageHunk', 'unstageHunk', 'discardHunk']), path: gitPathSchema, hunk: z.number().int().min(0).max(1_000_000), diffId: z.string().regex(/^[0-9a-f]{64}$/), lines: z.array(z.number().int().min(0).max(1_000_000)).min(1).max(100_000).optional() }),
  z.object({ type: z.literal('amend'), message, head: gitHashSchema }),
  z.object({ type: z.literal('renameBranch'), from: branch, to: branch }),
  z.object({ type: z.enum(['deleteBranch', 'deleteTag']), name: branch, hash: gitHashSchema }),
  z.object({ type: z.literal('deleteRemoteBranch'), remote, name: branch, hash: gitHashSchema }),
  z.object({ type: z.literal('createTag'), name: branch, start: gitHashSchema, message: message.nullable() }),
  z.object({ type: z.literal('pushTag'), name: branch, remote }),
  z.object({ type: z.enum(['addRemote', 'setRemoteUrl']), name: remote, url: z.string().min(1).max(2000) }),
  z.object({ type: z.literal('renameRemote'), from: remote, to: remote }),
  z.object({ type: z.literal('removeRemote'), name: remote }),
  z.object({ type: z.literal('stashPush'), message: z.string().max(2000).refine((m) => !/[\0\r\n]/.test(m)), untracked: z.boolean() }),
  z.object({ type: z.enum(['stashApply', 'stashPop', 'stashDrop']), hash: gitHashSchema }),
  z.object({ type: z.literal('takeSide'), path: gitPathSchema, side: z.enum(['ours', 'theirs']), remove: z.boolean() }),
  z.object({ type: z.literal('takeSides'), paths, side: z.enum(['ours', 'theirs']) }),
  z.object({ type: z.literal('markResolved'), paths }),
  z.object({ type: z.literal('redoConflict'), path: gitPathSchema }),
  z.object({ type: z.enum(['continueOp', 'skipOp', 'abortOp']), op: z.enum(['merge', 'rebase', 'cherryPick', 'revert']) }),
  z.object({ type: z.literal('merge'), into: branch, intoHash: gitHashSchema, source, hash: gitHashSchema }),
  z.object({ type: z.literal('rebase'), branch, branchHash: gitHashSchema, onto: source, hash: gitHashSchema }),
  z.object({ type: z.literal('reset'), mode: z.enum(['soft', 'mixed', 'hard']), branch, head: gitHashSchema, hash: gitHashSchema }),
  z.object({ type: z.enum(['revert', 'cherryPick']), commits: z.array(gitHashSchema).min(1).max(200), mainline: z.number().int().min(1).max(100).nullable() }),
  z.object({
    type: z.literal('rewrite'),
    branch,
    head: gitHashSchema,
    base: gitHashSchema.nullable(),
    groups: z.array(z.object({ commits: z.array(gitHashSchema).min(1).max(200), message: message.nullable() })).min(1).max(200),
    drop: z.array(gitHashSchema).max(200),
  }),
  z.object({
    type: z.literal('undo'),
    of: z.enum(['merge', 'rebase', 'reset', 'revert', 'cherryPick', 'amend', 'pull']),
    branch,
    head: gitHashSchema,
    to: gitHashSchema,
    mode: z.enum(['soft', 'mixed', 'keep']),
  }),
  z.object({ type: z.literal('pushForce'), branch, remote, name: branch, hash: gitHashSchema }),
  z.object({ type: z.literal('addWorktree'), path: folder, branch, start: gitHashSchema.nullable() }),
  z.object({ type: z.literal('removeWorktree'), path: folder, state: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  z.object({ type: z.literal('updateSubmodules'), paths: z.array(gitPathSchema).min(1).max(200) }),
  z.object({ type: z.literal('bisectStart'), bad: gitHashSchema, good: gitHashSchema }),
  z.object({ type: z.literal('bisectMark'), as: z.enum(['good', 'bad', 'skip']), hash: gitHashSchema }),
  z.object({ type: z.literal('bisectReset') }),
  z.object({ type: z.literal('clean'), paths }),
  z.object({ type: z.literal('typed'), text: z.string().min(1).max(MAX_TYPED), confirmed: z.boolean() }),
]);

export const gitQuerySchema: z.ZodType<GitQuery> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('search'), by: z.enum(['message', 'author', 'file', 'content']), text: z.string().min(1).max(500).refine((t) => !/[\0\r\n]/.test(t)) }),
  z.object({ kind: z.literal('file'), path: gitPathSchema, hash: gitHashSchema.nullable() }),
  z.object({ kind: z.literal('reflog') }),
  z.object({ kind: z.literal('between'), from: gitHashSchema, to: gitHashSchema }),
]);

export const gitDiffTargetSchema: z.ZodType<GitDiffTarget> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), group: z.enum(['conflict', 'staged', 'unstaged', 'untracked']), path: gitPathSchema }),
  z.object({ kind: z.literal('commit'), hash: gitHashSchema, path: gitPathSchema }),
  z.object({ kind: z.literal('compare'), from: gitHashSchema, to: gitHashSchema, path: gitPathSchema, oldPath: gitPathSchema.optional() }),
]);

const position = z.number().int().min(0);
export const mergeDraftSchema: z.ZodType<MergeDraft> = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/),
    from: z.enum(['fresh', 'current']),
    text: z.string().max(8 * 1024 * 1024),
    ranges: z.array(z.object({ from: position, to: position, choice: z.enum(['ours', 'theirs', 'oursFirst', 'theirsFirst', 'ignored', 'remembered', 'edited']).nullable() })).max(100_000),
  })
  .refine(({ text, ranges }) => ranges.every((r) => r.from <= r.to && r.to <= text.length), 'trechos fora do texto');
export const mergeDraftFileSchema = z.object({ version: z.literal(1), path: gitPathSchema, draft: mergeDraftSchema });
