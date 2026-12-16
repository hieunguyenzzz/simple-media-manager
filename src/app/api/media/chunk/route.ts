import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile, readFile, readdir, rm, stat, statfs } from "fs/promises";
import { createReadStream } from "fs";
import { Readable } from "stream";
import os from "os";
import path from "path";
import { CHUNK_SIZE } from "@/lib/chunk-size";
import {
  MAX_CHUNKED_FILE_SIZE,
  INVALID_TYPE_ERROR,
  getMediaType,
  resolveMimeType,
  authenticateRequest,
  saveMedia,
  shareLinkFor,
} from "@/lib/media-upload";

// Large files are sent in small chunks so no single request outlives Traefik's 60s read timeout.
// Chunks live on local disk and finish state lives in memory: this assumes a single replica.
const CHUNK_ROOT = path.join(os.tmpdir(), "media-chunks");
// A live upload touches its folder every few seconds, so 30 min idle means abandoned
const STALE_AFTER_MS = 30 * 60 * 1000;
// Keep this much disk free beyond the upload itself (MinIO shares the host disk)
const DISK_RESERVE_BYTES = 10 * 1024 * 1024 * 1024;
const MAX_OPEN_UPLOADS_PER_USER = 5;

type Finished = { media: Awaited<ReturnType<typeof saveMedia>>; shareLink: string };
// A retried last chunk must not store the file twice: share the in-flight or finished result instead
const assembling = new Map<string, Promise<Finished>>();
const finished = new Map<string, Finished>();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class UploadRejected extends Error {}

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

// Drop chunk folders from uploads that were abandoned part-way
async function removeStaleUploads() {
  const entries = await readdir(CHUNK_ROOT).catch(() => [] as string[]);
  for (const entry of entries) {
    const dir = path.join(CHUNK_ROOT, entry);
    const info = await stat(dir).catch(() => null);
    if (info && Date.now() - info.mtimeMs > STALE_AFTER_MS) {
      await rm(dir, { recursive: true, force: true });
      console.log(`[upload] removed stale chunks ${entry}`);
    }
  }
}

async function* concatParts(parts: string[]) {
  for (const part of parts) {
    yield* createReadStream(part);
  }
}

async function countOpenUploads(userId: string): Promise<number> {
  const entries = await readdir(CHUNK_ROOT).catch(() => [] as string[]);
  return entries.filter((e) => e.startsWith(`${userId}-`)).length;
}

async function assemble(params: {
  dir: string;
  total: number;
  size: number;
  tag: string;
  userId: string;
  name: string;
  mimeType: string;
  mediaType: NonNullable<ReturnType<typeof getMediaType>>;
  request: NextRequest;
}): Promise<Finished | { error: string }> {
  const { dir, total, size, tag } = params;
  const parts = Array.from({ length: total }, (_, i) => path.join(dir, String(i)));
  const sizes = await Promise.all(parts.map((p) => stat(p).then((s) => s.size).catch(() => -1)));
  if (sizes.includes(-1)) {
    console.error(`${tag} missing chunks`);
    await rm(dir, { recursive: true, force: true });
    return { error: "Upload incomplete: some chunks are missing, please retry" };
  }
  const received = sizes.reduce((a, b) => a + b, 0);
  if (received !== size) {
    console.error(`${tag} size mismatch expected=${size} received=${received}`);
    await rm(dir, { recursive: true, force: true });
    return { error: "Upload incomplete: file size mismatch, please retry" };
  }

  // minio does not forward source-stream errors on multipart uploads, so fail the request ourselves
  const source = Readable.from(concatParts(parts));
  const sourceFailed = new Promise<never>((_, reject) => source.once("error", reject));
  const media = await Promise.race([
    saveMedia({
      userId: params.userId,
      originalName: params.name,
      mimeType: params.mimeType,
      mediaType: params.mediaType,
      size,
      data: source,
    }),
    sourceFailed,
  ]);
  await rm(dir, { recursive: true, force: true });
  console.log(`${tag} complete media=${media.id}`);
  return { media, shareLink: shareLinkFor(params.request, media.id) };
}

// POST - Receive one chunk; the last chunk assembles the file and stores it
export async function POST(request: NextRequest) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  let tag = "[upload ?]";
  let index = -1;
  try {
    const form = await request.formData();
    const uploadId = String(form.get("uploadId") ?? "");
    index = Number(form.get("index"));
    const total = Number(form.get("total"));
    const name = String(form.get("name") ?? "");
    const size = Number(form.get("size"));
    const chunk = form.get("chunk");

    if (!UUID_RE.test(uploadId)) return badRequest("Invalid upload id");
    tag = `[upload ${uploadId}]`;
    if (!name || !Number.isInteger(size) || size < 0) return badRequest("Invalid file");
    if (size > MAX_CHUNKED_FILE_SIZE) return badRequest("File size exceeds 5GB limit");
    if (total !== Math.max(1, Math.ceil(size / CHUNK_SIZE)) || !Number.isInteger(index) || index < 0 || index >= total) {
      return badRequest("Invalid chunk index");
    }
    const expectedChunkSize = index < total - 1 ? CHUNK_SIZE : size - (total - 1) * CHUNK_SIZE;
    if (!(chunk instanceof File) || chunk.size !== expectedChunkSize) return badRequest("Invalid chunk");

    const mimeType = resolveMimeType(name, String(form.get("type") ?? ""));
    const mediaType = getMediaType(mimeType);
    if (!mediaType) return badRequest(INVALID_TYPE_ERROR);

    const key = `${user.id}-${uploadId}`;
    const dir = path.join(CHUNK_ROOT, key);
    const isLast = index === total - 1;

    if (isLast) {
      const done = finished.get(key) ?? (await assembling.get(key));
      if (done) {
        console.log(`${tag} repeated last chunk, returning stored media=${done.media.id}`);
        return NextResponse.json({ ...done, message: "File uploaded successfully" }, { status: 201 });
      }
    }

    if (index === 0) {
      console.log(`${tag} start user=${user.id} name=${name} size=${size} chunks=${total}`);
      await removeStaleUploads();
    }

    const isNewUpload = !(await stat(dir).catch(() => null));
    if (isNewUpload) {
      if ((await countOpenUploads(user.id)) >= MAX_OPEN_UPLOADS_PER_USER) {
        console.error(`${tag} too many open uploads for user=${user.id}`);
        return NextResponse.json({ error: "Too many uploads in progress, please wait" }, { status: 429 });
      }
      await mkdir(CHUNK_ROOT, { recursive: true });
      const fs = await statfs(CHUNK_ROOT);
      const freeBytes = fs.bavail * fs.bsize;
      if (freeBytes < size + DISK_RESERVE_BYTES) {
        console.error(`${tag} not enough disk free=${freeBytes} size=${size}`);
        return NextResponse.json({ error: "Server is low on disk space, please try later" }, { status: 507 });
      }
      // Pin the declared file so later chunks can't claim a bigger size than the disk check allowed
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "meta.json"), JSON.stringify({ name, size, total }));
    } else {
      const meta = JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8").catch(() => "{}"));
      if (meta.name !== name || meta.size !== size || meta.total !== total) {
        console.error(`${tag} chunk does not match the upload it belongs to`);
        return badRequest("Chunk does not match this upload");
      }
    }

    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, String(index)), Buffer.from(await chunk.arrayBuffer()));

    if (!isLast) {
      return NextResponse.json({ received: index });
    }

    const job = assemble({ dir, total, size, tag, userId: user.id, name, mimeType, mediaType, request }).then((r) => {
      if ("error" in r) throw new UploadRejected(r.error);
      return r;
    });
    assembling.set(key, job);
    try {
      const result = await job;
      finished.set(key, result);
      setTimeout(() => finished.delete(key), STALE_AFTER_MS).unref();
      return NextResponse.json({ ...result, message: "File uploaded successfully" }, { status: 201 });
    } finally {
      assembling.delete(key);
    }
  } catch (error) {
    if (error instanceof UploadRejected) return badRequest(error.message);
    console.error(`${tag} chunk ${index} error:`, error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
