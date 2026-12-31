"use client";

import { Input } from "@/shared/components";

/** Reusable endpoint row component */
export default function EndpointRow({ label, url, copyId, copied, onCopy, badge, actions }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`text-xs font-medium px-3 h-10 inline-flex items-center justify-center rounded-m3-full shrink-0 min-w-[88px] ${
          (badge === "CF" || badge === "TS") ? "bg-m3-primary-container text-m3-on-primary-container" : "bg-m3-surface-container-high text-text-muted"
        }`}>{label}</span>
      <Input value={url} readOnly aria-label={`${label} endpoint URL`} className="flex-1 font-mono text-sm rounded-m3-full" />
      <button
        onClick={() => onCopy(url, copyId)}
        aria-label={copied === copyId ? "Copied" : `Copy ${label} endpoint URL`}
        className="m3-state flex items-center justify-center size-10 rounded-m3-full text-text-muted hover:text-primary transition-colors shrink-0"
      >
        <span className="material-symbols-outlined text-[18px]">{copied === copyId ? "check" : "content_copy"}</span>
      </button>
      {actions}
    </div>
  );
}
