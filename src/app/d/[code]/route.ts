import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getPresignedUrl } from "@/lib/minio";
import { downloadNameFor } from "@/lib/media-access";

// GET - Public short link: redirect to a signed URL for the file until the link expires
export async function GET(_request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  try {
    const { code } = await params;
    // Postgres errors on some junk input (e.g. a NUL byte), so only look up well-formed codes
    const link = /^[A-Za-z0-9]+$/.test(code)
      ? await prisma.directLink.findUnique({ where: { code }, include: { media: true } })
      : null;
    const secondsLeft = link ? Math.floor((link.expiresAt.getTime() - Date.now()) / 1000) : 0;
    if (!link || secondsLeft < 1) {
      return new NextResponse("This link is invalid or has expired.", { status: 404, headers: { "Cache-Control": "no-store" } });
    }

    // Same lifetime as the link: the signed URL is what ends up in the address bar, so it gets refreshed and bookmarked
    const url = await getPresignedUrl(link.media.filename, secondsLeft, downloadNameFor(link.media));
    console.log(`Direct link opened media=${link.mediaId}`);
    return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Open direct link error:", error);
    return new NextResponse("Internal server error", { status: 500 });
  }
}
