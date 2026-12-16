import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { findOwnedMedia } from "@/lib/media-access";
import MediaViewer from "./MediaViewer";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function VideoPage({ params }: PageProps) {
  const { id } = await params;

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/v/${id}`)}`);
  }

  const media = await findOwnedMedia(user.id, id);
  if (!media) {
    notFound();
  }

  return (
    <MediaViewer
      id={media.id}
      originalName={media.originalName}
      type={media.type}
      mimeType={media.mimeType}
      size={Number(media.size)}
    />
  );
}
