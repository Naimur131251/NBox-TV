"use client";

import { motion } from "framer-motion";

export default function SignalLoader({ size = 130 }: { size?: number }) {
  return (
    <div className="flex items-center justify-center">
      <svg
        width={size}
        height={size}
        viewBox="0 0 200 200"
        fill="none"
        className="overflow-visible"
      >
        {/* Left Antenna - Inner Wave (1st) - Exact Mirror of Right */}
        <motion.path
          d="M 55 37 A 18 18 0 0 1 77 23"
          stroke="#E51919"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
          animate={{ opacity: Array.of(0.15, 1, 0.15) }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Left Antenna - Outer Wave (2nd) - Exact Mirror of Right */}
        <motion.path
          d="M 45 34 A 29 29 0 0 1 80 12"
          stroke="#E51919"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
          animate={{ opacity: Array.of(0.15, 1, 0.15) }}
          transition={{
            duration: 1.4,
            delay: 0.35,
            repeat: Infinity,
            ease: "easeInOut",
          }}
        />

        {/* Right Antenna - Inner Wave (1st) */}
        <motion.path
          d="M 123 23 A 18 18 0 0 1 145 37"
          stroke="#E51919"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
          animate={{ opacity: Array.of(0.15, 1, 0.15) }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
        />
        {/* Right Antenna - Outer Wave (2nd) */}
        <motion.path
          d="M 120 12 A 29 29 0 0 1 155 34"
          stroke="#E51919"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
          animate={{ opacity: Array.of(0.15, 1, 0.15) }}
          transition={{
            duration: 1.4,
            delay: 0.35,
            repeat: Infinity,
            ease: "easeInOut",
          }}
        />

        {/* Static Logo Structure */}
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

        <rect
          x="26"
          y="68"
          width="148"
          height="112"
          rx="28"
          stroke="#E51919"
          strokeWidth="8"
        />

        {/* Fixed & Clean "N" Left Pillar */}
        <path
          d="M 62 94 H 77 L 89 106 V 124 L 77 112 V 154 H 62 V 94 Z"
          fill="#FFFFFF"
        />

        {/* Fixed & Clean "N" Right Pillar */}
        <path
          d="M 123 94 H 138 V 154 H 123 L 98 130 L 109 122 L 123 136 V 94 Z"
          fill="#FFFFFF"
        />

        {/* Static Play Triangle */}
        <polygon points="91,108 116,124 91,140" fill="#E51919" />
      </svg>
    </div>
  );
}
