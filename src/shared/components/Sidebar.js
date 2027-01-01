"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/utils/cn";
import { APP_CONFIG, UPDATER_CONFIG, GITHUB_CONFIG } from "@/shared/constants/config";
import { MEDIA_PROVIDER_KINDS } from "@/shared/constants/providers";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import Button from "./Button";
import { ConfirmModal } from "./Modal";
const ChangelogModal = dynamic(() => import("./ChangelogModal"), { ssr: false });

// const VISIBLE_MEDIA_KINDS = ["embedding", "image", "imageToText", "tts", "stt", "webSearch", "webFetch", "video", "music"];
const VISIBLE_MEDIA_KINDS = ["embedding", "image", "video", "tts", "stt", "systemone"];
// Combined entry: webSearch + webFetch share one page at /dashboard/media-providers/web
const COMBINED_WEB_ITEM = { id: "web", label: "Web Fetch & Search", icon: "travel_explore", href: "/dashboard/media-providers/web" };

const generalItems = [
  { href: "/dashboard/endpoint", label: "Endpoint & Key", icon: "api" },
  { href: "/dashboard/providers", label: "Providers", icon: "dns" },
  // { href: "/dashboard/basic-chat", label: "Basic Chat", icon: "chat" }, // Hidden
  { href: "/dashboard/combos", label: "Combos", icon: "layers" },
  { href: "/dashboard/usage", label: "Usage", icon: "bar_chart" },
  { href: "/dashboard/quota", label: "Quota Tracker", icon: "data_usage" },
];

const advancedItems = [
  { href: "/dashboard/token-saver", label: "Token Saver", icon: "savings" },
  { href: "/dashboard/cli-tools", label: "CLI Tools", icon: "terminal" },
];

const systemItems = [
  { href: "/dashboard/proxy-pools", label: "Proxy Pools", icon: "lan" },
  { href: "/dashboard/proxy-fitness", label: "Proxy Fitness", icon: "network_check" },
  { href: "/dashboard/skills", label: "Skills", icon: "extension" },
];

const debugItems = [
  { href: "/dashboard/console-log", label: "Console Log", icon: "terminal" },
  { href: "/dashboard/translator", label: "Translator", icon: "translate" },
];

function NavSection({ label, collapsed = false, onToggle, children, rail = false }) {
  if (rail) {
    return (
      <div className="pt-3 first:pt-0">
        <div className="mx-2 mb-2 h-px bg-border" />
        {children}
      </div>
    );
  }
  return (
    <div className="pt-5 first:pt-0">
      <button
        type="button"
        onClick={onToggle}
        disabled={!onToggle}
        className={cn(
          "flex items-center gap-1.5 px-3 mb-1 text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted/70",
          onToggle && "hover:text-text-muted cursor-pointer transition-colors"
        )}
      >
        {label}
        {onToggle && (
          <span
            className="material-symbols-outlined text-[14px] transition-transform"
            style={{ transform: collapsed ? "rotate(0deg)" : "rotate(180deg)" }}
          >
            expand_more
          </span>
        )}
      </button>
      {!collapsed && <div className="space-y-0.5">{children}</div>}
    </div>
  );
}

function NavLink({ item, active, onClose, indent = false, rail = false }) {
  return (
    <Link
      href={item.href}
      prefetch={false}
      onClick={onClose}
      title={rail ? item.label : undefined}
      aria-label={item.label}
      className={cn(
        "flex items-center gap-3 rounded-lg h-10 transition-colors border",
        rail ? "justify-center px-0" : indent ? "pl-8 pr-3" : "px-2",
        active
          ? "bg-m3-surface-container-highest text-text-main border-m3-outline-variant"
          : "text-text-muted hover:text-text-main hover:bg-m3-surface-container-low border-transparent"
      )}
    >
      {!indent && (
        <span
          className={cn(
            "material-symbols-outlined text-[18px]",
            rail && "mx-auto",
            active ? "text-m3-primary" : "text-text-subtle"
          )}
        >
          {item.icon}
        </span>
      )}
      {!rail && <span className="text-[13px] font-medium truncate">{item.label}</span>}
    </Link>
  );
}

export default function Sidebar({ onClose, collapsed = false }) {
  const pathname = usePathname();
  const [mediaOpen, setMediaOpen] = useState(false);
  const [showChangelogModal, setShowChangelogModal] = useState(false);
  const [isDisconnected, setIsDisconnected] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [shutdownCountdown, setShutdownCountdown] = useState(0);
  const [enableTranslator, setEnableTranslator] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(true);
  const [systemOpen, setSystemOpen] = useState(true);
  const [providerStatus, setProviderStatus] = useState(null);
  const { copied, copy } = useCopyToClipboard(2000);

  const INSTALL_CMD = UPDATER_CONFIG.installCmdLatest;

  useEffect(() => {
    let cancelled = false;
    fetch("/api/providers?summary=1")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const conns = data?.connections || [];
        const active = new Set(conns.filter((c) => c.isActive).map((c) => c.provider));
        const all = new Set(conns.map((c) => c.provider));
        setProviderStatus({ active: active.size, total: all.size });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [pathname]);

  useEffect(() => {
    fetch("/api/settings")
      .then(res => res.json())
      .then(data => { if (data.enableTranslator) setEnableTranslator(true); })
      .catch(() => {});
  }, []);

  // Lazy check for new npm version in background after initial render
  useEffect(() => {
    const timer = setTimeout(() => {
      fetch("/api/version")
        .then(res => res.json())
        .then(data => { if (data.hasUpdate) setUpdateInfo(data); })
        .catch(() => {});
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  const isActive = (href) => {
    if (href === "/dashboard/endpoint") {
      return pathname === "/dashboard" || pathname.startsWith("/dashboard/endpoint");
    }
    return pathname.startsWith(href);
  };

  // Open manual update panel (no countdown yet — user must click Copy to trigger shutdown)
  const handleUpdate = () => {
    setShowUpdateModal(false);
    setIsUpdating(true);
  };

  // Triggered by Copy button inside ManualUpdatePanel: copy + countdown + shutdown
  const handleCopyAndShutdown = async () => {
    try { await navigator.clipboard.writeText(INSTALL_CMD); } catch { /* clipboard blocked */ }
    copy(INSTALL_CMD);
    let remaining = UPDATER_CONFIG.shutdownCountdownSec;
    setShutdownCountdown(remaining);
    const timer = setInterval(() => {
      remaining -= 1;
      setShutdownCountdown(remaining);
      if (remaining <= 0) {
        clearInterval(timer);
        fetch("/api/version/shutdown", { method: "POST" }).catch(() => {});
        setIsDisconnected(true);
      }
    }, 1000);
  };

  const handleCancelUpdate = () => {
    setIsUpdating(false);
    setShutdownCountdown(0);
  };

  // Note: legacy updater poll removed. New flow: copy install cmd + shutdown server,
  // user runs the command manually in another terminal.


  return (
    <>
      <aside
        className={cn(
          "flex flex-col border-r border-border bg-m3-surface-container-low h-full transition-[width] duration-200 ease-in-out",
          collapsed ? "w-16 shrink-0" : "w-56 shrink-0"
        )}
      >
        {/* Logo */}
        <div className={cn("flex flex-col gap-2", collapsed ? "px-2 py-3 items-center" : "px-4 py-3")}>
          <Link href="/dashboard" prefetch={false} className={cn("flex items-center gap-2.5", collapsed && "justify-center")} title={APP_CONFIG.name}>
            <div className="flex items-center justify-center size-8 rounded-lg bg-m3-primary shrink-0">
              <span className="material-symbols-outlined text-white text-[18px]">hub</span>
            </div>
            {!collapsed && (
              <div className="flex flex-col min-w-0">
                <h1 className="text-sm font-semibold tracking-tight text-text-main truncate">
                  {APP_CONFIG.name}
                </h1>
                <span className="text-[10px] font-mono text-text-muted leading-none">
                  v{APP_CONFIG.version}
                </span>
              </div>
            )}
          </Link>
          {updateInfo && !collapsed && (
            <div className="flex flex-col gap-1.5 rounded p-1 -m-1">
              <span className="text-xs font-semibold text-green-600 dark:text-amber-500">
                ↑ New version available: v{updateInfo.latestVersion}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowUpdateModal(true)}
                  className="px-2 py-1 rounded bg-green-600 hover:bg-green-700 dark:bg-amber-500 dark:hover:bg-amber-600 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  {updateInfo.canAutoRestart ? "Update & Restart" : "Update now"}
                </button>
                <button
                  onClick={() => copy(updateInfo.installCommand || INSTALL_CMD)}
                  title="Copy install command"
                  className="flex-1 text-left hover:opacity-80 transition-opacity cursor-pointer min-w-0"
                >
                  <code className="block text-[10px] text-green-600/80 dark:text-amber-400/70 font-mono truncate">
                    {copied ? "✓ copied!" : (updateInfo.installCommand || INSTALL_CMD)}
                  </code>
                </button>
              </div>
              <div className="flex items-center mt-0.5">
                <button
                  type="button"
                  onClick={() => setShowChangelogModal(true)}
                  className="text-[10px] text-green-600/80 hover:text-green-700 dark:text-amber-500/80 dark:hover:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[12px]">description</span>
                  Check new changelog
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className={cn("flex-1 py-2 overflow-y-auto custom-scrollbar", collapsed ? "px-2 space-y-1" : "px-3")}>
          <NavSection label="General" rail={collapsed}>
            {generalItems.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} rail={collapsed} />
            ))}
          </NavSection>

          <NavSection label="Advanced features" collapsed={!advancedOpen} onToggle={() => setAdvancedOpen((v) => !v)} rail={collapsed}>
            {advancedItems.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} rail={collapsed} />
            ))}
          </NavSection>

          <NavSection label="System" collapsed={!systemOpen} onToggle={() => setSystemOpen((v) => !v)} rail={collapsed}>
            {/* Media Providers accordion */}
            {!collapsed && (
              <button
                onClick={() => setMediaOpen((v) => !v)}
                className={cn(
                  "w-full flex items-center gap-3 px-2 h-10 rounded-lg transition-colors border",
                  pathname.startsWith("/dashboard/media-providers")
                    ? "bg-m3-surface-container-highest text-text-main border-m3-outline-variant"
                    : "text-text-muted hover:text-text-main hover:bg-m3-surface-container-low border-transparent"
                )}
              >
                <span className="material-symbols-outlined text-[18px]">perm_media</span>
                <span className="text-[13px] font-medium flex-1 text-left">Media Providers</span>
                <span className="material-symbols-outlined text-[16px] transition-transform" style={{ transform: mediaOpen ? "rotate(180deg)" : "rotate(0deg)" }}>
                  expand_more
                </span>
              </button>
            )}
            {collapsed && (
              <NavLink
                item={{ href: "/dashboard/media-providers/embedding", label: "Media Providers", icon: "perm_media" }}
                active={pathname.startsWith("/dashboard/media-providers")}
                onClose={onClose}
                rail
              />
            )}
            {mediaOpen && !collapsed && (
              <div className="space-y-0.5">
                {MEDIA_PROVIDER_KINDS.filter((k) => VISIBLE_MEDIA_KINDS.includes(k.id)).map((kind) => (
                  <NavLink
                    key={kind.id}
                    item={{ href: `/dashboard/media-providers/${kind.id}`, label: kind.label, icon: kind.icon }}
                    active={pathname.startsWith(`/dashboard/media-providers/${kind.id}`)}
                    onClose={onClose}
                    indent
                  />
                ))}
                <NavLink
                  item={COMBINED_WEB_ITEM}
                  active={pathname.startsWith(COMBINED_WEB_ITEM.href)}
                  onClose={onClose}
                  indent
                />
              </div>
            )}

            {systemItems.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} rail={collapsed} />
            ))}

            {debugItems.map((item) => (
              (item.href !== "/dashboard/translator" || enableTranslator) && (
                <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} rail={collapsed} />
              )
            ))}
          </NavSection>
        </nav>

        {/* Status card + settings */}
        <div className={cn("pb-3 pt-2 space-y-1 border-t border-border", collapsed ? "px-2" : "px-3")}>
          <NavLink
            item={{ href: "/dashboard/profile", label: "Settings", icon: "settings" }}
            active={isActive("/dashboard/profile")}
            onClose={onClose}
            rail={collapsed}
          />

          {!collapsed && (
            <Link
              href="/dashboard/providers"
              prefetch={false}
              onClick={onClose}
              className="flex items-center justify-between gap-3 rounded-lg bg-m3-surface-container px-3 py-2.5 border border-border"
            >
              <div className="min-w-0">
                <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-text-muted">Providers</p>
                <p className="text-[13px] font-semibold text-text-main">
                  {providerStatus
                    ? `${providerStatus.active} / ${providerStatus.total} active`
                    : "—"}
                </p>
              </div>
              <span
                className={cn(
                  "size-2.5 rounded-full shrink-0",
                  providerStatus && providerStatus.active > 0 ? "bg-emerald-500" : "bg-m3-outline-variant"
                )}
              />
            </Link>
          )}
        </div>


      </aside>


      {/* Changelog Modal */}
      {showChangelogModal && (
        <ChangelogModal isOpen={showChangelogModal} onClose={() => setShowChangelogModal(false)} />
      )}

      {/* Update Confirmation Modal */}
      <ConfirmModal
        isOpen={showUpdateModal}
        onClose={() => setShowUpdateModal(false)}
        onConfirm={handleUpdate}
        title="Update VansRouter"
        message={`Show install command for v${updateInfo?.latestVersion || ""}? You can copy it and shutdown to install manually.`}
        confirmText="Show Command"
        cancelText="Cancel"
        variant="primary"
      />

      {/* Disconnected / Updating Overlay */}
      {(isDisconnected || isUpdating) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6">
          {isUpdating ? (
            <ManualUpdatePanel
              latestVersion={updateInfo?.latestVersion}
              installCmd={INSTALL_CMD}
              copied={copied}
              onCopyAndShutdown={handleCopyAndShutdown}
              onCancel={handleCancelUpdate}
              countdown={shutdownCountdown}
              isDisconnected={isDisconnected}
            />
          ) : (
            <div className="text-center p-8">
              <div className="flex items-center justify-center size-16 rounded-full bg-red-500/20 text-red-500 mx-auto mb-4">
                <span className="material-symbols-outlined text-[32px]">power_off</span>
              </div>
              <h2 className="text-xl font-semibold text-white mb-2">Server Disconnected</h2>
              <p className="text-text-muted mb-6">The proxy server has been stopped.</p>
              <Button variant="secondary" onClick={() => globalThis.location.reload()}>
                Reload Page
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}


function ManualUpdatePanel({ latestVersion, installCmd, copied, onCopyAndShutdown, onCancel, countdown, isDisconnected }) {
  const isCountingDown = countdown > 0;
  return (
    <div className="w-full max-w-lg rounded-xl bg-neutral-900/95 border border-white/10 p-6 text-white">
      <div className="flex items-center gap-3 mb-4">
        <div className="flex items-center justify-center size-11 rounded-full bg-amber-500/20 text-amber-400">
          <span className="material-symbols-outlined text-[24px]">content_copy</span>
        </div>
        <div>
          <h2 className="text-lg font-semibold">Update VansRouter{latestVersion ? ` to v${latestVersion}` : ""}</h2>
          <p className="text-xs text-white/60">
            {isDisconnected
              ? "Server stopped. Paste the command into a terminal to install."
              : isCountingDown
                ? `Command copied. Server will stop in ${countdown}s...`
                : "Click the button below to copy the install command and shutdown."}
          </p>
        </div>
      </div>

      <p className="text-sm text-white/80 mb-2">Install command:</p>
      <div className="w-full px-3 py-2 rounded bg-white/5 mb-4">
        <code className="text-xs font-mono text-amber-400 break-all">{installCmd}</code>
      </div>

      <ol className="text-xs text-white/70 space-y-1 list-decimal list-inside mb-4">
        <li>Click <strong>Copy & Shutdown</strong> below.</li>
        <li>Paste the command into your terminal and press Enter.</li>
        <li>Run <code className="px-1 rounded bg-white/10 text-green-400">vansrouter</code> again after install.</li>
      </ol>

      {isDisconnected ? (
        <Button variant="secondary" fullWidth onClick={() => globalThis.location.reload()}>
          Reload Page
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={isCountingDown}>
            Cancel
          </Button>
          <Button variant="primary" fullWidth onClick={onCopyAndShutdown} disabled={isCountingDown}>
            {copied ? "✓ Copied — shutting down..." : isCountingDown ? `Shutting down in ${countdown}s` : "Copy & Shutdown"}
          </Button>
        </div>
      )}
    </div>
  );
}

