import { randomInt } from "crypto";
import prisma from "@/lib/prisma";

// Letters and digits only, so chat apps don't cut a trailing "-" or "_" off the link; no look-alikes (0/O, 1/l/I)
const ALPHABET = "23456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
// The code is the only thing protecting the file: 12 characters is about 70 bits, too many to guess
const CODE_LENGTH = 12;

export async function createDirectLink(mediaId: string, expiresIn: number) {
  const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return prisma.directLink.create({
    data: { code, mediaId, expiresAt: new Date(Date.now() + expiresIn * 1000) },
  });
}
