"use client";

import { useState } from "react";
import { DIRECT_LINK_EXPIRIES } from "@/lib/direct-link-expiries";

interface DirectLinkButtonProps {
  mediaId: string;
  className?: string;
}

// Asks how long the link should live, then copies a direct link that expires after that
export default function DirectLinkButton({ mediaId, className }: DirectLinkButtonProps) {
  const [open, setOpen] = useState(false);
  const [expiresIn, setExpiresIn] = useState<number>(DIRECT_LINK_EXPIRIES[1].seconds);
  const [status, setStatus] = useState<"idle" | "loading" | "copied" | "error">("idle");

  const generate = async () => {
    setStatus("loading");
    try {
      const response = await fetch(`/api/media/${mediaId}/link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      try {
        await navigator.clipboard.writeText(data.url);
      } catch {
        window.prompt("Copy this link:", data.url);
      }
      setStatus("copied");
      setTimeout(() => {
        setStatus("idle");
        setOpen(false);
      }, 2000);
    } catch (error) {
      console.error("Generate direct link failed:", error);
      setStatus("error");
    }
  };

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className={className}>
        Direct Link
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <label className="text-sm text-gray-400" htmlFor={`expiry-${mediaId}`}>Valid for</label>
      <select
        id={`expiry-${mediaId}`}
        value={expiresIn}
        onChange={(e) => setExpiresIn(Number(e.target.value))}
        className="px-2 py-2 rounded-md bg-gray-100 text-gray-900 text-sm"
      >
        {DIRECT_LINK_EXPIRIES.map((e) => (
          <option key={e.seconds} value={e.seconds}>{e.label}</option>
        ))}
      </select>
      <button onClick={generate} disabled={status === "loading"} className={className}>
        {status === "loading" ? "Creating..." : status === "copied" ? "Copied!" : status === "error" ? "Failed, retry" : "Copy Link"}
      </button>
    </div>
  );
}
