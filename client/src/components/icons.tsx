import type { SVGProps } from 'react';

export type P = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 16, ...props }: P, children: React.ReactNode) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export const IconBot = (p: P) => base(p, <>
  <rect x="4" y="8" width="16" height="12" rx="2" /><path d="M12 8V4m-2 0h4" />
  <circle cx="9" cy="13.5" r="0.5" fill="currentColor" /><circle cx="15" cy="13.5" r="0.5" fill="currentColor" />
  <path d="M9 17h6" /></>);

export const IconUser = (p: P) => base(p, <>
  <circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" /></>);

export const IconSend = (p: P) => base(p, <><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4z" /></>);

export const IconPlus = (p: P) => base(p, <><path d="M12 5v14M5 12h14" /></>);

export const IconTrash = (p: P) => base(p, <><path d="M3 6h18m-2 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" /></>);

export const IconDownload = (p: P) => base(p, <><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><path d="M7 10l5 5 5-5M12 15V3" /></>);

export const IconFile = (p: P) => base(p, <><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6" /></>);

export const IconUpload = (p: P) => base(p, <><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><path d="M17 8l-5-5-5 5M12 3v12" /></>);

export const IconSettings = (p: P) => base(p, <>
  <circle cx="12" cy="12" r="3" />
  <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" /></>);

export const IconActivity = (p: P) => base(p, <path d="M22 12h-4l-3 9L9 3l-3 9H2" />);

export const IconChat = (p: P) => base(p, <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />);

export const IconCheck = (p: P) => base(p, <path d="M20 6L9 17l-5-5" />);

export const IconTasks = (p: P) => base(p, <><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11" /></>);

export const IconPlay = (p: P) => base(p, <path d="M5 3l14 9-14 9V3z" />);

export const IconPause = (p: P) => base(p, <><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></>);

export const IconX = (p: P) => base(p, <path d="M18 6L6 18M6 6l12 12" />);

export const IconArrowLeft = (p: P) => base(p, <path d="M19 12H5m7-7l-7 7 7 7" />);

export const IconSparkles = (p: P) => base(p, <>
  <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
  <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" /></>);

export const IconCopy = (p: P) => base(p, <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></>);

export const IconEdit = (p: P) => base(p, <><path d="M17 3a2.8 2.8 0 114 4L7.5 20.5 2 22l1.5-5.5z" /></>);

export const IconLogout = (p: P) => base(p, <><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><path d="M16 17l5-5-5-5M21 12H9" /></>);

export const IconChevronDown = (p: P) => base(p, <path d="M6 9l6 6 6-6" />);

export const IconFolder = (p: P) => base(p, <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />);

export const IconSliders = (p: P) => base(p, <><path d="M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3" /><circle cx="4" cy="12" r="2" /><circle cx="12" cy="10" r="2" /><circle cx="20" cy="14" r="2" /></>);

export const IconWrench = (p: P) => base(p, <path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z" />);
