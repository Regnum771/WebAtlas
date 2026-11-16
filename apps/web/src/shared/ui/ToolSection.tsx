import { useId, type ReactNode } from 'react';
import { cn } from '../lib/utils';

export interface ToolSectionProps {
  /** The visible heading. Without one, `label` names the group for assistive technology. */
  title?: ReactNode;
  label?: string;
  /** A wrapping row of buttons under the body. */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/**
 * One block of a tool menu: a heading, a column of content 8 px apart, and an optional row of
 * buttons. Separators between blocks belong to the menu (ToolGroupView), not to this.
 */
export function ToolSection({ title, label, actions, children, className }: ToolSectionProps) {
  const headingId = useId();
  const body = (
    <>
      {title && <h3 id={headingId} className={TOOL_HEADING_CLASS}>{title}</h3>}
      {children}
      {actions && <ToolActions>{actions}</ToolActions>}
    </>
  );
  const cls = cn('flex flex-col gap-gap', className);
  // A group, not a section: a named section is a landmark, and a menu should not add landmarks.
  if (title) return <div role="group" aria-labelledby={headingId} className={cls}>{body}</div>;
  return label ? <div role="group" aria-label={label} className={cls}>{body}</div> : <div className={cls}>{body}</div>;
}

/** The heading style of a tool menu block, for a block that keeps its own markup. */
export const TOOL_HEADING_CLASS = 'm-0 text-body font-[650] text-ink';

/** A wrapping row of buttons 6 px apart, as in a ToolSection's `actions`. */
export function ToolActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5">{children}</div>;
}
