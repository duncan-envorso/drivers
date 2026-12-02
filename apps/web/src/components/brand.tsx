/** The Hamba mark: two pillars joined by a climbing bar, on a rounded square. */
export function Mark({ size = 34, bg = '#FFC72C', fg = '#121212' }: { size?: number; bg?: string; fg?: string }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <rect width="100" height="100" rx="24" fill={bg} />
      <rect x="22" y="20" width="17" height="60" rx="3" fill={fg} />
      <rect x="61" y="20" width="17" height="60" rx="3" fill={fg} />
      <polygon points="39,54 61,40 61,57 39,71" fill={fg} />
    </svg>
  );
}
