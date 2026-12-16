import { useEffect, useState } from "react";
import { AlertTriangle, CircleAlert, CircleHelp, Loader2, Shield } from "lucide-react";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { activeLocale, t } from "@/lib/i18n";
import { macCuaDriverDetail, macCuaPermissionMessage, missingMacCuaPermissions, type MacCuaPermission } from "@/lib/mac-cua-permissions";
import { MacCuaRecoveryActions } from "./MacCuaRecoveryActions";

function permissionLabel(permission: MacCuaPermission) {
  if (activeLocale().startsWith("zh")) return permission === "screen" ? "屏幕录制" : "辅助功能";
  return permission === "screen" ? "Screen Recording" : "Accessibility";
}

function permissionState(permission: MacCuaPermission, missing: MacCuaPermission[]) {
  return missing.includes(permission) ? "missing" : "unknown";
}

export function MacLocalControl() {
  const { capabilities } = useDesktopCapabilities();
  const reason = capabilities.localComputer.available ? null : capabilities.localComputer.message;
  const missing = missingMacCuaPermissions(reason);
  const permissionMessage = macCuaPermissionMessage(missing);
  const [pending, setPending] = useState(false);
  const [awaitingGrant, setAwaitingGrant] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const retry = async () => {
    setPending(true);
    setError(null);
    try {
      await window.ogb?.localControl?.retry();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  };

  const openSettings = async () => {
    setError(null);
    setAwaitingGrant(true);
    try {
      const missing = missingMacCuaPermissions(reason);
      await window.ogb?.permOpenSettings?.(missing[0] ?? "accessibility");
    } catch (reason) {
      setAwaitingGrant(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  useEffect(() => {
    if (!awaitingGrant) return;
    let used = false;
    const onFocus = () => {
      if (used) return;
      if (document.visibilityState !== "visible") return;
      used = true;
      setAwaitingGrant(false);
      void retry();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [awaitingGrant]);

  if (capabilities.host.platform !== "darwin" || capabilities.localComputer.reasonCode === "remote-server") return null;
  if (capabilities.localComputer.available) return null;

  const renderPermission = (permission: MacCuaPermission) => {
    const status = permissionState(permission, missing);
    const Icon = status === "missing" ? CircleAlert : CircleHelp;
    const statusLabel = activeLocale().startsWith("zh")
      ? status === "missing" ? "需要开启" : "待核实"
      : status === "missing" ? "Required" : "Not checked";
    return (
      <div key={permission} className="flex min-h-10 items-center justify-between gap-3 border-t border-hairline/40 py-2">
        <span className="text-[13px] font-medium text-ink">{permissionLabel(permission)}</span>
        <span className={`inline-flex shrink-0 items-center gap-1.5 text-[12px] ${status === "missing" ? "text-warning" : "text-ink-secondary"}`}>
          <Icon size={14} aria-hidden="true" />{statusLabel}
        </span>
      </div>
    );
  };

  return (
    <section className="mt-4 rounded-xl border border-hairline/50 bg-card p-4" aria-labelledby="mac-local-control-title">
      <div className="flex items-start gap-3">
        <Shield size={17} className="mt-0.5 shrink-0 text-ink-secondary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div id="mac-local-control-title" className="text-[14px] font-medium text-ink">{t("computer.mac.permission.allowControl")}</div>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">
            {permissionMessage ?? t("computer.mac.permission.generic")}
          </p>
          <div className="mt-3">
            {renderPermission("screen")}
            {renderPermission("accessibility")}
          </div>
          {reason && <details className="mt-2 text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("computer.mac.permission.driverDetail")}</summary><p className="mt-1 break-words">{macCuaDriverDetail(reason)}</p></details>}
          {error && (
            <div className="mt-2 flex gap-1.5 text-[12px] text-danger">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {permissionMessage && reason && <MacCuaRecoveryActions reason={reason} />}
            {!permissionMessage && (
              <button
                type="button"
                onClick={() => void openSettings()}
                disabled={pending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 disabled:opacity-50"
              >
                {t("permissions.openSystemSettings")}
              </button>
            )}
            <button
              type="button"
              onClick={() => void retry()}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/50 px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-raised disabled:opacity-50"
            >
              {pending && <Loader2 size={13} className="animate-spin" />}
              {t("settings.profile.retry")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
