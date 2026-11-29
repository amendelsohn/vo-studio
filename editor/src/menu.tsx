import React from 'react';

/**
 * A "⋯" button and the `.menu` it opens: for the actions a toolbar keeps out of the way (a scene's Delete). A click
 * outside or Esc shuts it; Esc does nothing else. Each item gets `close`, to shut the menu as it acts. With `face`, the
 * button shows that (words: "More ▾") in place of the ⋯, `buttonClass` its class, and `label` is its tooltip only.
 */
export const MoreMenu: React.FC<{
  label: string;
  className?: string;
  face?: React.ReactNode;
  buttonClass?: string;
  children: (close: () => void) => React.ReactNode;
}> = ({ label, className, face, buttonClass, children }) => {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || document.querySelector('.modal-back')) return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const close = () => setOpen(false);
  return (
    <span className={`menuwrap more${className ? ` ${className}` : ''}`} ref={box}>
      {face ? (
        <button className={buttonClass ?? 'small'} aria-haspopup="menu" aria-expanded={open} title={label} onClick={() => setOpen(!open)}>
          {face}
        </button>
      ) : (
        <button className="small ghost icon more-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} title={label} onClick={() => setOpen(!open)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      )}
      {open && (
        <div className="menu end" role="menu">
          {children(close)}
        </div>
      )}
    </span>
  );
};
