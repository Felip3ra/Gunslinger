import { z } from 'zod';
import type { PullRequest } from './types';

// eslint-disable-next-line no-control-regex
const branch = z.string().min(1).max(250).refine((b) => !b.startsWith('-') && !/[\s~^:?*[\\\x00-\x1f\x7f]/.test(b), 'branch inválida');
const remote = z.string().min(1).max(200).refine((r) => !r.startsWith('-'), 'remoto inválido');
export const pullTitleSchema = z.string().max(1000).refine((t) => !/[\0\r\n]/.test(t), 'título inválido');
export const pullBodySchema = z.string().max(200_000).refine((t) => !t.includes('\0'), 'descrição inválida');
export const pullBranchSchema = branch;
export const pullRemoteSchema = remote;
export const pullIdSchema = z.number().int().min(1).max(2_000_000_000);
/** O GitHub Actions já passou dos 32 bits. */
export const runIdSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const pullRequestSchema: z.ZodType<PullRequest> = z.object({ remote, sourceRemote: remote, source: branch, target: branch, title: pullTitleSchema, body: pullBodySchema, draft: z.boolean() });
