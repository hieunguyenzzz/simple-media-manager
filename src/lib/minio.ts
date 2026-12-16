import * as Minio from "minio";
import { Readable } from "stream";

const useSSL = process.env.MINIO_USE_SSL === "true";
const port = process.env.MINIO_PORT ? parseInt(process.env.MINIO_PORT) : (useSSL ? 443 : 80);

const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || "localhost",
  port,
  useSSL,
  // No default credentials: missing keys leave the client anonymous, so presigning fails and the private bucket refuses writes
  accessKey: process.env.MINIO_ACCESS_KEY ?? "",
  secretKey: process.env.MINIO_SECRET_KEY ?? "",
});

const BUCKET_NAME = process.env.MINIO_BUCKET || "media";

export async function ensureBucket(): Promise<void> {
  const exists = await minioClient.bucketExists(BUCKET_NAME);
  if (!exists) {
    await minioClient.makeBucket(BUCKET_NAME);
  }
  // Private bucket: drop any public-read policy so files are only reachable through presigned URLs
  await minioClient.setBucketPolicy(BUCKET_NAME, "");
}

export async function uploadFile(
  file: Buffer | Readable,
  size: number,
  filename: string,
  mimeType: string
): Promise<string> {
  await ensureBucket();
  try {
    await minioClient.putObject(BUCKET_NAME, filename, file, size, {
      "Content-Type": mimeType,
    });
  } catch (error) {
    // Drop any parts a failed multipart upload left behind
    await minioClient
      .removeIncompleteUpload(BUCKET_NAME, filename)
      .catch((e) => console.error(`removeIncompleteUpload ${filename} failed:`, e));
    throw error;
  }

  const protocol = process.env.MINIO_USE_SSL === "true" ? "https" : "http";
  const endpoint = process.env.MINIO_ENDPOINT || "localhost";
  const portStr = process.env.MINIO_PORT;

  // For standard ports (443 for HTTPS, 80 for HTTP), don't include in URL
  const isStandardPort = (protocol === "https" && portStr === "443") ||
                         (protocol === "http" && portStr === "80") ||
                         !portStr;

  const portSuffix = isStandardPort ? "" : `:${portStr}`;

  return `${protocol}://${endpoint}${portSuffix}/${BUCKET_NAME}/${filename}`;
}

export async function deleteFile(filename: string): Promise<void> {
  await minioClient.removeObject(BUCKET_NAME, filename);
}

export async function getPresignedUrl(
  filename: string,
  expiry: number = 60 * 60 * 24, // 24 hours
  downloadAs?: string
): Promise<string> {
  const respHeaders = downloadAs
    ? { "response-content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(downloadAs)}` }
    : undefined;
  return await minioClient.presignedGetObject(BUCKET_NAME, filename, expiry, respHeaders);
}

export { minioClient, BUCKET_NAME };
