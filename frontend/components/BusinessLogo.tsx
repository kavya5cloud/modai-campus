/* eslint-disable @next/next/no-img-element */
"use client";

import { useRef, useState } from "react";
import { ImageUp } from "lucide-react";
import { api } from "@/lib/api";
import type { Business } from "@/lib/business";
import { useWorkspace } from "@/lib/workspace";
import { Button, ErrorNote, Spinner, cx } from "./ui";

/** The logo on white, the way it prints. */
export function BusinessLogo({ src, className }: { src: string; className?: string }) {
  return <img src={src} alt="" className={cx("shrink-0 bg-white object-contain p-[3px]", className)} />;
}

/** Any picture the browser can open becomes a PNG of a sensible size, so people don't have to convert it first. */
async function toPng(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 600;
    const h = img.naturalHeight || 600;
    const scale = Math.min(1, 800 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error())), "image/png"));
  } catch {
    throw new Error("That file can't be opened as a picture. Try a PNG, JPEG or SVG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function LogoPicker() {
  const { ws, business, setBusiness } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState("");

  async function run(call: () => Promise<Business>) {
    setBusy(true);
    setError("");
    try {
      setBusiness(await call());
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }
  const put = (file?: File) =>
    file &&
    run(async () => {
      const fd = new FormData();
      fd.append("file", await toPng(file), "logo.png");
      return api<Business>(ws("/business/logo"), { method: "PUT", body: fd });
    });

  return (
    <div>
      <input ref={input} type="file" accept="image/*" className="hidden" aria-label="Logo file" onChange={(e) => (put(e.target.files?.[0]), (e.target.value = ""))} />
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), put(e.dataTransfer.files[0]))}
        className={cx("flex h-36 w-full items-center justify-center border border-dashed transition-colors", over ? "border-white bg-white/[0.08]" : "border-white/30 hover:border-white/60", business?.logo && "border-solid bg-white")}
      >
        {busy ? <Spinner /> : business?.logo ? <img src={business.logo} alt="Your logo" className="max-h-24 max-w-[70%] object-contain" /> : (
          <span className="flex flex-col items-center gap-2 px-4 text-[14px] text-muted"><ImageUp size={20} strokeWidth={1.5} aria-hidden /> Drop your logo here, or click to choose</span>
        )}
      </button>
      {business?.logo && (
        <div className="mt-2 flex gap-1">
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => input.current?.click()}>Replace</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api(ws("/business/logo"), { method: "DELETE" }))}>Remove</Button>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
