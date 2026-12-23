// How long a direct link (/d/<code>) can stay valid
export const DIRECT_LINK_EXPIRIES = [
  { seconds: 60 * 60, label: "1 hour" },
  { seconds: 60 * 60 * 24, label: "24 hours" },
  { seconds: 60 * 60 * 24 * 7, label: "7 days" },
] as const;
