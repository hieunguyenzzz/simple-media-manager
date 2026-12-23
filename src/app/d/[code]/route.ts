import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getPresignedUrl } from "@/lib/minio";
import { downloadNameFor } from "@/lib/media-access";

// Range lets video players seek; the If-* headers let browsers reuse a cached copy
const REQUEST_HEADERS = ["range", "if-range", "if-none-match", "if-modified-since"];
const RESPONSE_HEADERS = ["content-length", "content-range", "accept-ranges", "etag", "last-modified"];

// GET - Public short link: serve the file itself (no redirect) until the link expires
export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await params;
    // Postgres errors on some junk input (e.g. a NUL byte), so only look up well-formed codes
    const link = /^[A-Za-z0-9]+$/.test(code)
      ? await prisma.directLink.findUnique({ where: { code }, include: { media: true } })
      : null;
    if (!link || link.expiresAt.getTime() <= Date.now()) {
      return new NextResponse("This link is invalid or has expired.", { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const { media } = link;

    // Only used by this request, so a minute is plenty
    const url = await getPresignedUrl(media.filename, 60);
    const upstreamHeaders = new Headers({ "Accept-Encoding": "identity" });
    for (const name of REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) upstreamHeaders.set(name, value);
    }
    const upstream = await fetch(url, { headers: upstreamHeaders, cache: "no-store", signal: request.signal });
    if (![200, 206, 304, 416].includes(upstream.status)) {
      await upstream.body?.cancel();
      console.error(`Direct link media=${media.id}: MinIO returned ${upstream.status}`);
      return new NextResponse("The file could not be loaded.", { status: 502, headers: { "Cache-Control": "no-store" } });
    }

    const disposition = downloadNameFor(media) ? "attachment" : "inline";
    const headers = new Headers({
      "Content-Type": media.mimeType,
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(media.originalName)}`,
      // Revalidate every time so an expired link stops working; no-transform keeps Next from gzipping byte ranges
      "Cache-Control": "private, no-cache, no-transform",
    });
    for (const name of RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }

    // Next answers HEAD through this handler but never reads the body, so release the MinIO connection
    if (request.method === "HEAD") await upstream.body?.cancel();
    console.log(`Direct link opened media=${media.id} status=${upstream.status}`);
    return new NextResponse(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
  } catch (error) {
    // The visitor closed the page or skipped ahead in a video
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("Open direct link error:", error);
    return new NextResponse("Internal server error", { status: 500 });
  }
}
