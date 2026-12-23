import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, originFor } from "@/lib/media-upload";
import { findOwnedMedia } from "@/lib/media-access";
import { createDirectLink } from "@/lib/direct-link";
import { DIRECT_LINK_EXPIRIES } from "@/lib/direct-link-expiries";

// POST - Create a short direct link to the file that stops working after expiresIn seconds
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await authenticateRequest(request);
    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const expiresIn = Number(body?.expiresIn);
    if (!DIRECT_LINK_EXPIRIES.some((e) => e.seconds === expiresIn)) {
      return NextResponse.json({ error: "Invalid expiry" }, { status: 400 });
    }

    const { id } = await params;
    const media = await findOwnedMedia(user.id, id);
    if (!media) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }

    const link = await createDirectLink(media.id, expiresIn);
    const url = `${originFor(request)}/d/${link.code}`;
    const expiresAt = link.expiresAt.toISOString();
    console.log(`Direct link created media=${id} user=${user.id} expiresAt=${expiresAt}`);
    return NextResponse.json({ url, expiresAt });
  } catch (error) {
    console.error("Create direct link error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
