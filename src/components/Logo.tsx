/**
 * NBox TV logo — Coder's own design: red TV frame with antennae and
 * signal waves, white "N" with a red play button in the middle.
 */
export default function Logo({
  size,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      fill="none"
      className={className}
      role="img"
      aria-label="NBox TV"
    >
      {/* signal waves */}
      <path
        d="M55 37 A18 18 0 0 1 77 23"
        stroke="#E51919"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <path
        d="M45 34 A29 29 0 0 1 80 12"
        stroke="#E51919"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <path
        d="M123 23 A18 18 0 0 1 145 37"
        stroke="#E51919"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <path
        d="M120 12 A29 29 0 0 1 155 34"
        stroke="#E51919"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      {/* antennae */}
      <line
        x1="100"
        y1="68"
        x2="72"
        y2="40"
        stroke="#E51919"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <circle cx="72" cy="40" r="7" fill="#E51919" />
      <line
        x1="100"
        y1="68"
        x2="128"
        y2="40"
        stroke="#E51919"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <circle cx="128" cy="40" r="7" fill="#E51919" />
      {/* TV frame */}
      <rect
        x="26"
        y="68"
        width="148"
        height="112"
        rx="28"
        stroke="#E51919"
        strokeWidth="8"
      />
      {/* N */}
      <path d="M62 94 H77 L89 106 V124 L77 112 V154 H62 V94 Z" fill="#FFFFFF" />
      <path
        d="M123 94 H138 V154 H123 L98 130 L109 122 L123 136 V94 Z"
        fill="#FFFFFF"
      />
      {/* play button */}
      <polygon points="91,108 116,124 91,140" fill="#E51919" />
    </svg>
  );
}
