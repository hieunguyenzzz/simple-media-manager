import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile, readdir, rm, stat } from "fs/promises";
import { createReadStream } from "fs";
import { Readable } from "stream";
import os from "os";
import path from "path";
import {
  MAX_FILE_SIZE,
  INVALID_TYPE_ERROR,
  getMediaType,
  resolveMimeType,
  authenticateRequest,
  saveMedia,
  shareLinkFor,
} from "@/lib/media-upload";

// Large files are sent in small chunks so no single request outlives Traefik's 60s read timeout.
const CHUNK_ROOT = path.join(os.tmpdir(), "media-chunks");
const MAX_CHUNK_SIZE = 16 * 1024 * 1024;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

// POST - Receive one chunk; the last chunk assembles the file and stores it
export async function POST(request: NextRequest) {
  const user = await authenticateRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const form = await request.formData();
  const uploadId = String(form.get("uploadId") ?? "");
  const index = Number(form.get("index"));
  const total = Number(form.get("total"));
  const name = String(form.get("name") ?? "");
  const size = Number(form.get("size"));
  const chunk = form.get("chunk");

  if (!UUID_RE.test(uploadId)) return badRequest("Invalid upload id");
  if (!Number.isInteger(total) || total < 1 || !Number.isInteger(index) || index < 0 || index >= total) {
    return badRequest("Invalid chunk index");
  }
  if (!(chunk instanceof File) || chunk.size > MAX_CHUNK_SIZE) return badRequest("Invalid chunk");
  if (!name || !Number.isInteger(size) || size <= 0) return badRequest("Invalid file");
  if (size > MAX_FILE_SIZE) return badRequest("File size exceeds 500MB limit");

  const mimeType = resolveMimeType(name, String(form.get("type") ?? ""));
  const mediaType = getMediaType(mimeType);
  if (!mediaType) return badRequest(INVALID_TYPE_ERROR);

  const tag = `[upload ${uploadId}]`;
  const dir = path.join(CHUNK_ROOT, `${user.id}-${uploadId}`);

  try {
    if (index === 0) {
      console.log(`${tag} start user=${user.id} name=${name} size=${size} chunks=${total}`);
      await removeStaleUploads();
    }

    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, String(index)), Buffer.from(await chunk.arrayBuffer()));

    if (index < total - 1) {
      return NextResponse.json({ received: index });
    }

    const parts = Array.from({ length: total }, (_, i) => path.join(dir, String(i)));
    const sizes = await Promise.all(parts.map((p) => stat(p).then((s) => s.size).catch(() => -1)));
    if (sizes.includes(-1)) {
      console.error(`${tag} missing chunks`);
      await rm(dir, { recursive: true, force: true });
      return badRequest("Upload incomplete: some chunks are missing, please retry");
    }
    const received = sizes.reduce((a, b) => a + b, 0);
    if (received !== size) {
      console.error(`${tag} size mismatch expected=${size} received=${received}`);
      await rm(dir, { recursive: true, force: true });
      return badRequest("Upload incomplete: file size mismatch, please retry");
    }

    const media = await saveMedia({
      userId: user.id,
      originalName: name,
      mimeType,
      mediaType,
      size,
      data: Readable.from(concatParts(parts)),
    });
    await rm(dir, { recursive: true, force: true });
    console.log(`${tag} complete media=${media.id}`);

    return NextResponse.json(
      { media, shareLink: shareLinkFor(request, media.id), message: "File uploaded successfully" },
      { status: 201 }
    );
  } catch (error) {
    console.error(`${tag} chunk ${index}/${total} error:`, error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
