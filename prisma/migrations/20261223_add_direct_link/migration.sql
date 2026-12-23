-- Short direct links: /d/<code> redirects to a freshly signed MinIO URL until expiresAt
CREATE TABLE "DirectLink" (
    "code" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DirectLink_pkey" PRIMARY KEY ("code")
);

CREATE INDEX "DirectLink_mediaId_idx" ON "DirectLink"("mediaId");

ALTER TABLE "DirectLink" ADD CONSTRAINT "DirectLink_mediaId_fkey" FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE;
