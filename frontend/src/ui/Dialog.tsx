import React, { useEffect, useRef } from "react";
import { Icon } from "./icons";

interface DialogProps {
  title: string;
  onClose: () => void;
  /** Leave out the close button when the dialog asks a question. */
  question?: boolean;
  children: React.ReactNode;
}

/** The browser's own modal dialog: it keeps the keyboard inside and closes on Escape. */
export const Dialog: React.FC<DialogProps> = ({ title, onClose, question, children }) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-safe]")?.focus();
    return () => {
      dialog.close();
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="dlg"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose(); // the dimmed area around it
      }}
    >
      {/* Fills the dialog, so that a press on its padding is not one outside it. */}
      <div className="dlg-in">
        <div className="dlg-h">
          <h2 id="dialog-title">{title}</h2>
          {!question && (
            <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Close" onClick={onClose}>
              <Icon name="x" />
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  );
};
