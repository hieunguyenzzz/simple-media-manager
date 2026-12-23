import { Readable } from "stream";
import { NextRequest } from "next/server";
import { v4 as uuidv4 } from "uuid";
import prisma from "@/lib/prisma";
import { uploadFile, deleteFile } from "@/lib/minio";
import { getCurrentUser, getAuthFromHeader } from "@/lib/auth";
import { MediaType, Media } from "@/generated/prisma/client";

const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",
];
const ALLOWED_VIDEO_TYPES = [
  "video/mp4",
  "video/webm",
  "video/ogg",
  "video/quicktime",
];
const ALLOWED_DOCUMENT_TYPES = [
  "application/pdf",
  "text/csv",
  "application/json",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-zip",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/markdown",
];
export const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500MB, single-request upload (held in memory)
export const MAX_CHUNKED_FILE_SIZE = 5 * 1024 * 1024 * 1024; // 5GB, chunked upload (streamed from disk)
export const INVALID_TYPE_ERROR =
  "Invalid file type. Only images, videos, PDFs, CSVs, JSON, ZIP, XLSX, and Markdown files are allowed.";

export function getMediaType(mimeType: string): MediaType | null {
  if (ALLOWED_IMAGE_TYPES.includes(mimeType)) {
    return MediaType.IMAGE;
  }
  if (ALLOWED_VIDEO_TYPES.includes(mimeType)) {
    return MediaType.VIDEO;
  }
  if (ALLOWED_DOCUMENT_TYPES.includes(mimeType)) {
    return MediaType.DOCUMENT;
  }
  return null;
}

// Browsers report .md as "", text/plain or text/x-markdown depending on OS, so trust the extension
export function resolveMimeType(fileName: string, reportedType: string): string {
  return /\.(md|markdown)$/i.test(fileName) ? "text/markdown" : reportedType;
}

export async function authenticateRequest(request: NextRequest) {
  // First check header-based auth (for API usage)
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const payload = await getAuthFromHeader(authHeader);
    if (payload) {
      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: { id: true, email: true, name: true },
      });
      if (user) return user;
    }
  }

  // Fall back to cookie-based auth; errors (missing JWT_SECRET, DB down) propagate as 500s, not as "not logged in"
  const user = await getCurrentUser();
  if (user) {
    return user;
  }

  return null;
}

export async function saveMedia(params: {
  userId: string;
  originalName: string;
  mimeType: string;
  mediaType: MediaType;
  size: number;
  data: Buffer | Readable;
}) {
  const fileExtension = params.originalName.split(".").pop() || "";
  const filename = `${uuidv4()}.${fileExtension}`;

  const url = await uploadFile(params.data, params.size, filename, params.mimeType);

  try {
    const media = await prisma.media.create({
      data: {
        filename,
        originalName: params.originalName,
        mimeType: params.mimeType,
        size: BigInt(params.size),
        url,
        type: params.mediaType,
        userId: params.userId,
      },
    });
    return toJsonMedia(media);
  } catch (error) {
    // Don't leave an object in MinIO that no Media row points to
    await deleteFile(filename).catch((e) => console.error(`delete orphaned ${filename} failed:`, e));
    throw error;
  }
}

// size is BIGINT (files up to 5GB); JSON can't carry bigint, and file sizes stay far below 2^53.
// url (the raw MinIO address) is left out: files are private, clients go through /api/media/[id]/file
export function toJsonMedia(media: Media) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { url, ...rest } = media;
  return { ...rest, size: Number(media.size) };
}

export function originFor(request: NextRequest): string {
  const host = request.headers.get("host") || "localhost:3000";
  const protocol = request.headers.get("x-forwarded-proto") || "http";
  return `${protocol}://${host}`;
}

export function shareLinkFor(request: NextRequest, mediaId: string): string {
  return `${originFor(request)}/v/${mediaId}`;
}
