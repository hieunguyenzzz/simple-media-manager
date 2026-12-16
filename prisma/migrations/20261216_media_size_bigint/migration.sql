-- Chunked uploads allow files up to 5GB, past INT's 2^31-1 limit
ALTER TABLE "Media" ALTER COLUMN "size" SET DATA TYPE BIGINT;
