import { z } from 'zod';
import { gitHashSchema, gitPathSchema, gitSourceSchema } from '../git/schemas';
import { noteSections, type ReleaseDraft, type ReleaseRequest, type ReleaseRun, type ReleaseSeen, type ReleaseStep } from './types';

const hashes = z.array(gitHashSchema).max(20_000);
const target = z.enum(['prepare', 'tag']);
const remote = z.string().min(1).max(200).nullable();
const files = z.array(gitPathSchema).max(200);
const text = z.string().max(200_000);
/** Arquivos gravados antes de existir a escolha não têm o campo. */
const source = gitSourceSchema.nullable().default(null);
const branch = gitSourceSchema.shape.name.nullable().default(null);

export const releaseDraftSchema: z.ZodType<ReleaseDraft> = z.object({
  branch,
  start: gitHashSchema.nullable(),
  source,
  opened: hashes,
  selected: hashes,
  left: hashes,
  version: z.string().max(100).nullable(),
  files: files.nullable(),
  intro: text,
  notes: z.array(z.object({ hash: gitHashSchema, section: z.enum(noteSections), text: z.string().max(5000).nullable(), hidden: z.boolean() })).max(20_000),
  target,
  remote,
});

export const releaseRequestSchema: z.ZodType<ReleaseRequest> = z.object({ branch, start: gitHashSchema.nullable(), source, opened: hashes, selected: hashes, version: z.string().min(1).max(100), files, notes: text, target, remote });
export const releaseSeenSchema: z.ZodType<ReleaseSeen> = z.object({ head: gitHashSchema, last: gitHashSchema.nullable(), source: gitHashSchema.nullable(), apart: z.boolean() });

const step: z.ZodType<ReleaseStep> = z.object({
  id: z.string(),
  kind: z.enum(['branch', 'merge', 'copy', 'version', 'tag', 'push']),
  label: z.string(),
  command: z.string(),
  remote: z.boolean(),
  state: z.enum(['pending', 'running', 'done', 'failed', 'conflict', 'skipped']),
  hash: gitHashSchema.optional(),
});
const run: z.ZodType<ReleaseRun> = z.object({
  version: z.string(),
  tag: z.string(),
  partial: z.boolean(),
  apart: z.boolean().default(false),
  target,
  remote,
  branch: z.string(),
  path: z.string(),
  base: gitHashSchema,
  source,
  files,
  notes: z.string(),
  steps: z.array(step),
  commit: gitHashSchema.nullable(),
  adjusted: z.array(z.string()),
});

/** `releases.json`: uma montagem por repositório. */
export const releasesFileSchema = z.object({
  version: z.literal(1),
  releases: z.record(z.string(), z.object({ root: z.string(), draft: releaseDraftSchema.nullable(), run: run.nullable() })),
});
export type ReleasesFile = z.infer<typeof releasesFileSchema>;
