import prisma from "@/lib/prisma";

// Lifetime of the URLs the app itself uses to show a file (long enough to finish a video)
export const VIEW_URL_EXPIRY = 60 * 60 * 6;

// SVG can carry script, so it is always served as a download (an <img> still renders it)
export function downloadNameFor(media: { mimeType: string; originalName: string }, forceDownload = false) {
  return forceDownload || media.mimeType === "image/svg+xml" ? media.originalName : undefined;
}

// Files are private to their uploader; anyone else gets "not found", not "forbidden"
export async function findOwnedMedia(userId: string, mediaId: string) {
  const media = await prisma.media.findUnique({ where: { id: mediaId } });
  return media && media.userId === userId ? media : null;
}
