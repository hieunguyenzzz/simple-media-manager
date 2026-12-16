import { NextRequest, NextResponse } from "next/server";
import { getPresignedUrl } from "@/lib/minio";
import { authenticateRequest } from "@/lib/media-upload";
import { findOwnedMedia, downloadNameFor, VIEW_URL_EXPIRY } from "@/lib/media-access";

// GET - Redirect the owner to a short-lived URL for the file (?download=1 forces a download)
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const { id } = await params;
    const media = await findOwnedMedia(user.id, id);
    if (!media) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }

    const download = request.nextUrl.searchParams.get("download") === "1";
    const url = await getPresignedUrl(media.filename, VIEW_URL_EXPIRY, downloadNameFor(media, download));
    const response = NextResponse.redirect(url, 302);
    // Reuse the same signed URL (and the browser's cached file) for a while; it stays valid for 6 hours
    response.headers.set("Cache-Control", "private, max-age=300");
    return response;
  } catch (error) {
    console.error("Get media file error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
