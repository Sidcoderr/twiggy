/** Genie's serving dish. The lid lifts and lets out steam (see .cloche in styles.css). */
export function Cloche({ size = 84 }: { size?: number }) {
  return (
    <svg className="cloche" width={size} height={size} viewBox="5 4 27 27" fill="none" strokeLinecap="round" aria-hidden="true">
      <g className="steam" stroke="#f59e0b" strokeWidth="1.2">
        <path d="M12 22c-1.4-1.6 1.4-2.6 0-4.4" />
        <path d="M16 22c-1.4-1.6 1.4-2.6 0-4.4" />
        <path d="M20 22c-1.4-1.6 1.4-2.6 0-4.4" />
      </g>
      <g className="lid">
        <path d="M7.5 21.5C7.5 15.5 11 11 16 11s8.5 4.5 8.5 10.5z" fill="#ea580c" />
        <path d="M11 18.5c.5-2 1.6-3.5 3-4.3" stroke="#fdba74" strokeWidth="1.2" />
        <circle cx="16" cy="9.6" r="1.5" fill="#f59e0b" />
      </g>
      <path d="M5 23.5h22" stroke="#f1dcd2" strokeWidth="2.2" />
    </svg>
  );
}
