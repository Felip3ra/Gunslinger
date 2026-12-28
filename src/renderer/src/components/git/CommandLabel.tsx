/** Texto de uma opção com o comando do Git que ela usa, para quem já o conhece. */
export function CommandLabel({ label, command }: { label: string; command?: string | undefined }): JSX.Element {
  return (
    <>
      <span>{label}</span>{' '}
      {command && <code className="git-command">{command}</code>}
    </>
  );
}
