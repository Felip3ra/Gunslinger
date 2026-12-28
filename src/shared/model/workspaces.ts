import { z } from 'zod';

/** Painel SFTP: host e as duas pastas (null: a inicial de cada lado). */
export const workspaceSftpSchema = z.object({ hostId: z.string().min(1), localPath: z.string().nullable(), remotePath: z.string().nullable() });

export const workspacePaneSchema = z.object({
  profileId: z.string().nullable().default(null),
  cwd: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  /** Comando inicial (executado só depois da confirmação, ao abrir o workspace). */
  command: z.string().nullable().default(null),
  /** Painel SSH: conecta ao host (ignora profileId, cwd e projectId). O comando só vai depois de conectar. */
  hostId: z.string().min(1).nullable().default(null),
  /** Painel SFTP: ignora os outros campos e abre desconectado. */
  sftp: workspaceSftpSchema.nullable().default(null),
  /** Painel Git: a pasta do repositório; ignora os outros campos. */
  git: z.object({ cwd: z.string().min(1) }).nullable().default(null),
});
export type WorkspacePane = z.infer<typeof workspacePaneSchema>;

export type WorkspaceLayout =
  | { type: 'pane'; pane: WorkspacePane }
  | { type: 'split'; direction: 'row' | 'column'; sizes: number[]; children: WorkspaceLayout[] };

export const workspaceLayoutSchema: z.ZodType<WorkspaceLayout, unknown> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal('pane'), pane: workspacePaneSchema }),
    z
      .object({
        type: z.literal('split'),
        direction: z.enum(['row', 'column']),
        sizes: z.array(z.number().positive()),
        children: z.array(workspaceLayoutSchema).min(2),
      })
      .refine((s) => s.sizes.length === s.children.length, 'sizes e children devem ter o mesmo tamanho'),
  ]),
);

export const workspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tabs: z.array(workspaceLayoutSchema).min(1),
});
export type Workspace = z.infer<typeof workspaceSchema>;

export const workspacesFileSchema = z.object({
  version: z.literal(1),
  workspaces: z.array(workspaceSchema),
});
export type WorkspacesFile = z.infer<typeof workspacesFileSchema>;
export const defaultWorkspacesFile: WorkspacesFile = { version: 1, workspaces: [] };
