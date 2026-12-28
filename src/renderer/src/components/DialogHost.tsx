import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { useArmedAfterKeyup, useBlockUnarmedKeys } from './use-armed';
import { Modal } from './ui/modal';

export function DialogHost(): JSX.Element | null {
  const dialog = useStore((s) => s.dialog);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const armed = useArmedAfterKeyup(!!dialog);
  useBlockUnarmedKeys(!!dialog, armed);

  useEffect(() => {
    if (!dialog) return;
    primaryRef.current?.focus();
  }, [dialog]);

  if (!dialog) return null;
  const focused = dialog.buttons.find((b) => b.focus) ?? dialog.buttons.find((b) => b.primary);
  return (
    <Modal testId="dialog" title={dialog.title} onClose={() => dialog.resolve(null)}>
      <p>{dialog.message}</p>
      {dialog.detail && <pre className="dialog-detail">{dialog.detail}</pre>}
      <div className="modal-actions">
        {dialog.buttons.map((b) => (
          <button key={b.value} ref={b === focused ? primaryRef : undefined} className={b.primary ? 'primary' : b.danger ? 'danger' : ''} onClick={() => dialog.resolve(b.value)}>
            {b.label}
          </button>
        ))}
      </div>
    </Modal>
  );
}
