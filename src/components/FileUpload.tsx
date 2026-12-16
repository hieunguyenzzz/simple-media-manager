"use client";

import { useState, useRef } from "react";
import { CHUNK_SIZE } from "@/lib/chunk-size";

interface UploadResult {
  name: string;
  shareLink: string;
  url: string;
}

interface ChunkResponse {
  error?: string;
  shareLink?: string;
  media?: { id: string };
}

interface UploadFailure {
  name: string;
  message: string;
}

const MAX_ATTEMPTS = 3;

class UploadError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sendChunk(form: FormData, timeoutMs: number, onProgress: (loaded: number) => void): Promise<ChunkResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media/chunk");
    xhr.timeout = timeoutMs;
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      let data: ChunkResponse | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Non-JSON body (e.g. proxy error page); fall through to the status message
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data ?? {});
      } else {
        const message = data?.error || `Server error (HTTP ${xhr.status})`;
        reject(new UploadError(message, xhr.status >= 500));
      }
    };
    xhr.onerror = () => reject(new UploadError("Network error: the connection was lost", true));
    xhr.ontimeout = () => reject(new UploadError("The server took too long to respond", true));
    xhr.send(form);
  });
}

async function uploadInChunks(
  file: File,
  onProgress: (fileBytes: number) => void,
  onFinishing: () => void
): Promise<{ shareLink: string; media: { id: string } }> {
  const uploadId = crypto.randomUUID();
  const total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
  let result: ChunkResponse = {};

  for (let index = 0; index < total; index++) {
    const start = index * CHUNK_SIZE;
    const chunk = file.slice(start, start + CHUNK_SIZE);
    const isLast = index === total - 1;

    for (let attempt = 1; ; attempt++) {
      const form = new FormData();
      form.append("uploadId", uploadId);
      form.append("index", String(index));
      form.append("total", String(total));
      form.append("name", file.name);
      form.append("size", String(file.size));
      form.append("type", file.type);
      form.append("chunk", chunk);

      try {
        // The last chunk also waits for the server to store the whole file
        result = await sendChunk(form, isLast ? 10 * 60 * 1000 : 2 * 60 * 1000, (loaded) => {
          const sent = Math.min(loaded, chunk.size);
          onProgress(start + sent);
          if (isLast && sent >= chunk.size) onFinishing();
        });
        break;
      } catch (error) {
        if (!(error instanceof UploadError) || !error.retryable || attempt >= MAX_ATTEMPTS) throw error;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }

  if (!result.shareLink || !result.media) {
    throw new UploadError("Server returned an unexpected response", false);
  }
  return { shareLink: result.shareLink, media: result.media };
}

interface FileUploadProps {
  onUploadComplete: () => void;
}

export default function FileUpload({ onUploadComplete }: FileUploadProps) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<UploadFailure[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const copyToClipboard = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      textArea.style.position = "fixed";
      textArea.style.left = "-999999px";
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
    }
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;

    const list = Array.from(files);
    const totalBytes = list.reduce((sum, f) => sum + f.size, 0);
    let doneBytes = 0;
    const uploaded: UploadResult[] = [];
    const failed: UploadFailure[] = [];

    setUploading(true);
    setProgress(0);
    setResults([]);
    setErrors([]);

    for (const [fileIndex, file] of list.entries()) {
      const showProgress = (fileBytes: number) => {
        const sent = doneBytes + fileBytes;
        setProgress(totalBytes ? (sent / totalBytes) * 100 : 100);
        setStatus(
          `${list.length > 1 ? `File ${fileIndex + 1} of ${list.length} · ` : ""}${formatBytes(sent)} / ${formatBytes(totalBytes)}`
        );
      };

      try {
        const data = await uploadInChunks(file, showProgress, () => setStatus(`Finishing ${file.name}…`));
        uploaded.push({ name: file.name, shareLink: data.shareLink, url: `/api/media/${data.media.id}/file?download=1` });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed";
        console.error(`Failed to upload ${file.name}:`, error);
        failed.push({ name: file.name, message });
      }

      doneBytes += file.size;
      showProgress(0);
    }

    setUploading(false);
    setProgress(0);
    setStatus("");
    setResults(uploaded);
    setErrors(failed);
    onUploadComplete();

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div className="mb-8">
      <div
        className={`border-2 border-dashed rounded-lg p-8 text-center transition-colors ${
          dragActive
            ? "border-blue-500 bg-blue-50"
            : "border-gray-300 hover:border-gray-400"
        }`}
        onDragEnter={handleDrag}
        onDragLeave={handleDrag}
        onDragOver={handleDrag}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,.pdf,.csv,.json,.zip,.xlsx,.md,.markdown"
          onChange={(e) => handleFiles(e.target.files)}
          className="hidden"
          id="file-upload"
        />

        {uploading ? (
          <div className="space-y-4">
            <div className="w-16 h-16 mx-auto">
              <svg className="animate-spin text-blue-600" viewBox="0 0 24 24">
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                  fill="none"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                />
              </svg>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2.5">
              <div
                className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-gray-600">Uploading... {Math.round(progress)}%</p>
            {status && <p className="text-sm text-gray-500">{status}</p>}
          </div>
        ) : (
          <>
            <svg
              className="w-12 h-12 mx-auto text-gray-400 mb-4"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
              />
            </svg>
            <p className="text-gray-600 mb-2">
              Drag and drop files here, or{" "}
              <label
                htmlFor="file-upload"
                className="text-blue-600 hover:underline cursor-pointer"
              >
                browse
              </label>
            </p>
            <p className="text-sm text-gray-500">
              Supports images, videos, PDF, CSV, JSON, ZIP, and XLSX files
            </p>
            <p className="text-sm text-gray-500">Max file size: 5GB</p>
          </>
        )}
      </div>

      {errors.length > 0 && (
        <div className="mt-4 border border-red-200 bg-red-50 rounded-lg divide-y divide-red-100">
          {errors.map((err, index) => (
            <div key={index} className="p-3">
              <p className="text-sm font-medium text-red-700 truncate">Failed: {err.name}</p>
              <p className="text-xs text-red-600">{err.message}</p>
            </div>
          ))}
          <div className="p-2 text-center">
            <button
              onClick={() => setErrors([])}
              className="text-xs text-red-400 hover:text-red-600"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {results.length > 0 && (
        <div className="mt-4 border rounded-lg divide-y">
          {results.map((result, index) => (
            <div key={index} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-700 truncate">{result.name}</p>
                <p className="text-xs text-gray-400 truncate">{result.shareLink}</p>
              </div>
              <button
                onClick={() => copyToClipboard(result.shareLink, index)}
                className="shrink-0 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors"
              >
                {copiedIndex === index ? "Copied!" : "Copy Link"}
              </button>
              <a
                href={result.url}
                download
                className="shrink-0 px-3 py-1.5 text-xs font-medium rounded-md bg-gray-200 text-gray-700 hover:bg-gray-300 transition-colors"
              >
                Download
              </a>
            </div>
          ))}
          <div className="p-2 text-center">
            <button
              onClick={() => setResults([])}
              className="text-xs text-gray-400 hover:text-gray-600"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
