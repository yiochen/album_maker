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

export const PagesIcon: React.FC = () => (
    <svg {...base} aria-hidden="true">
        <path d="M8 3.5h9a2 2 0 0 1 2 2V16M5 7.5h8.5a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V9A1.5 1.5 0 0 1 5 7.5zM9.25 11v6M6.25 14h6" />
    </svg>
);

export const MoreIcon: React.FC = () => (
    <svg {...base} strokeWidth={3} aria-hidden="true">
        <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
);

const small = { ...base, width: 18, height: 18 };

export const CropIcon: React.FC = () => (
    <svg {...small} aria-hidden="true">
        <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />
    </svg>
);

export const ReplaceIcon: React.FC = () => (
    <svg {...small} aria-hidden="true">
        <path d="M7 4 4 7l3 3M4 7h13M17 20l3-3-3-3M20 17H7" />
    </svg>
);

export const EditIcon: React.FC = () => (
    <svg {...small} aria-hidden="true">
        <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4M13.5 6.5l4 4" />
    </svg>
);

export const DuplicateIcon: React.FC = () => (
    <svg {...small} aria-hidden="true">
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
    </svg>
);

export const ChevronDownIcon: React.FC = () => (
    <svg {...small} aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
    </svg>
);

const ALIGN_LINES = {
    left: 'M4 6h16M4 12h10M4 18h13',
    center: 'M4 6h16M7 12h10M5.5 18h13',
    right: 'M4 6h16M10 12h10M7 18h13',
} as const;

export const AlignIcon: React.FC<{ align: keyof typeof ALIGN_LINES }> = ({ align }) => (
    <svg {...small} aria-hidden="true">
        <path d={ALIGN_LINES[align]} />
    </svg>
);
