/**
 * The Coldwave mark (Horizon O), drawn straight on whatever is behind it in the strong text
 * colour: the O cut by the horizon, a heavy arc above the line, a light arc below, the blade
 * between. The logo kit's small cut, the one drawn for the 14 to 18 px this is shown at.
 */
export function Mark({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 16 512 512"
      aria-hidden
      focusable="false"
      fill="var(--fg-strong)"
    >
      <path d="M256,56 A216,216 0 0 1 466.6,224 L379,224 A132,132 0 0 0 256,140 L256,56 Z M256,56 A216,216 0 0 0 45.4,224 L133,224 A132,132 0 0 1 256,140 L256,56 Z" />
      <path d="M466.6,320 A216,216 0 0 1 256,488 L256,488 L256,436 A164,164 0 0 0 412.8,320 Z M45.4,320 A216,216 0 0 0 256,488 L256,488 L256,436 A164,164 0 0 1 99.2,320 Z" />
      <path d="M8,256 L504,256 L504,288 L8,288 Z" />
    </svg>
  );
}
