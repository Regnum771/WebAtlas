import type { ButtonHTMLAttributes, MouseEvent } from 'react';
import { Button as ShadcnButton } from './shadcn/button';
import { Spinner } from './Spinner';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'outline' | 'solid' | 'quiet' | 'danger';
  size?: 'md' | 'sm';
  busy?: boolean;
  /** Shown in place of children while busy. */
  busyLabel?: string;
}

/**
 * A busy button keeps focus (no `disabled`), shows a spinner and swallows clicks and form submits.
 * An `aria-disabled` button does the same without the spinner: it stays focusable, so a reason
 * tied to it with aria-describedby is reachable (U-10).
 */
export function Button({
  variant = 'outline',
  size = 'md',
  busy = false,
  busyLabel,
  type = 'button',
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const inert = busy || rest['aria-disabled'] === true || rest['aria-disabled'] === 'true';
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (inert) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  return (
    <ShadcnButton
      {...rest}
      variant={variant}
      size={size}
      type={type}
      onClick={handleClick}
      aria-busy={busy ? true : undefined}
      aria-disabled={inert ? true : undefined}
    >
      {busy ? (
        <>
          <Spinner />
          {busyLabel ?? children}
        </>
      ) : (
        children
      )}
    </ShadcnButton>
  );
}
