import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { deleteFile } from "@/lib/minio";
import { MediaType } from "@/generated/prisma/client";
import {
  MAX_FILE_SIZE,
  INVALID_TYPE_ERROR,
  getMediaType,
  resolveMimeType,
  authenticateRequest,
  saveMedia,
  shareLinkFor,
  toJsonMedia,
} from "@/lib/media-upload";

// GET - List all media for the authenticated user
export async function GET(request: NextRequest) {
  try {
    const user = await authenticateRequest(request);

    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type")?.toUpperCase();
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");
    const skip = (page - 1) * limit;

    const where = {
      userId: user.id,
      ...(type && (type === "IMAGE" || type === "VIDEO" || type === "DOCUMENT") ? { type: type as MediaType } : {}),
    };

    const [media, total] = await Promise.all([
      prisma.media.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.media.count({ where }),
    ]);

    return NextResponse.json({
      media: media.map(toJsonMedia),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Get media error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// POST - Upload new media
export async function POST(request: NextRequest) {
  try {
    const user = await authenticateRequest(request);

    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const formData = await request.formData();
    const file = formData.get("file") as File;

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: "File size exceeds 500MB limit" },
        { status: 400 }
      );
    }

    const mimeType = resolveMimeType(file.name, file.type);
    const mediaType = getMediaType(mimeType);
    if (!mediaType) {
      return NextResponse.json({ error: INVALID_TYPE_ERROR }, { status: 400 });
    }

    const media = await saveMedia({
      userId: user.id,
      originalName: file.name,
      mimeType,
      mediaType,
      size: file.size,
      data: Buffer.from(await file.arrayBuffer()),
    });
    const shareLink = shareLinkFor(request, media.id);

    return NextResponse.json({ media, shareLink, message: "File uploaded successfully" }, { status: 201 });
  } catch (error) {
    console.error("Upload error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// DELETE - Delete media by ID (passed as query param)
export async function DELETE(request: NextRequest) {
  try {
    const user = await authenticateRequest(request);

    if (!user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Media ID is required" },
        { status: 400 }
      );
    }

    const media = await prisma.media.findUnique({
      where: { id },
    });

    if (!media) {
      return NextResponse.json({ error: "Media not found" }, { status: 404 });
    }

    if (media.userId !== user.id) {
      return NextResponse.json({ error: "Not authorized" }, { status: 403 });
    }

    // Delete from MinIO
    await deleteFile(media.filename);

    // Delete from database
    await prisma.media.delete({ where: { id } });

    return NextResponse.json({ message: "Media deleted successfully" });
  } catch (error) {
    console.error("Delete error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
