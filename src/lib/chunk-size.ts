// Shared by the browser uploader and /api/media/chunk; each chunk finishes well inside Traefik's 60s read timeout
export const CHUNK_SIZE = 8 * 1024 * 1024;
