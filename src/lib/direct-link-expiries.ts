// Direct links are MinIO presigned URLs, which MinIO caps at 7 days
export const DIRECT_LINK_EXPIRIES = [
  { seconds: 60 * 60, label: "1 hour" },
  { seconds: 60 * 60 * 24, label: "24 hours" },
  { seconds: 60 * 60 * 24 * 7, label: "7 days" },
] as const;
