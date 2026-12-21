import React from 'react';

const base = {
    width: 22,
    height: 22,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
} as const;

export const WholeSpreadIcon: React.FC = () => (
    <svg {...base} aria-hidden="true">
        <rect x="2.5" y="5.5" width="19" height="13" rx="1.5" />
        <path d="M12 5.5v13" />
    </svg>
);

export const MoreIcon: React.FC = () => (
    <svg {...base} strokeWidth={3} aria-hidden="true">
        <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
);
