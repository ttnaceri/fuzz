import { useEffect, useRef, useState } from 'react';

function getMenuPosition(x, y) {
  const width = 240;
  const height = 280;
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

export default function GameActionContextMenu({ as: Element = 'div', className, label, actions, children }) {
  const [position, setPosition] = useState(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!position) return undefined;

    const dismiss = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return;
      if (event.type === 'pointerdown' && menuRef.current?.contains(event.target)) return;
      setPosition(null);
    };

    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [position]);

  const openMenu = (x, y) => setPosition(getMenuPosition(x, y));

  return (
    <Element
      className={className}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu(event.clientX, event.clientY);
      }}
    >
      {children}
      <button
        className="game-action-menu__trigger"
        type="button"
        aria-label={label}
        title={label}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          openMenu(bounds.right, bounds.bottom);
        }}
      >
        <i className="fa-solid fa-ellipsis" aria-hidden="true" />
      </button>
      {position && (
        <div
          ref={menuRef}
          className="game-action-menu"
          role="menu"
          style={{ left: position.left, top: position.top }}
        >
          {actions.map((action) => action.separator ? (
            <div className="game-action-menu__separator" key={action.key} role="separator" />
          ) : (
            <button
              key={action.key}
              className={`game-action-menu__item${action.danger ? ' is-danger' : ''}`}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => {
                setPosition(null);
                action.onSelect();
              }}
            >
              <i className={`fa-solid ${action.icon}`} aria-hidden="true" />
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      )}
    </Element>
  );
}
