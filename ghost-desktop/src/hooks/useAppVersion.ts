import { useState, useEffect } from "react";

let cached: string | null = null;

/**
 * Returns the app version string from Electron (e.g. "0.2.0-beta").
 * Calls IPC once on first mount, caches the result in module scope so
 * subsequent mounts are synchronous.
 */
export function useAppVersion(): string {
  const [version, setVersion] = useState<string>(cached ?? "");

  useEffect(() => {
    if (cached) {
      setVersion(cached);
      return;
    }
    const api = (window as any).electronAPI;
    if (typeof api?.getVersion === "function") {
      api.getVersion().then((v: string) => {
        cached = v;
        setVersion(v);
      });
    } else {
      // Dev fallback: read from import.meta.env or hardcode
      const fallback = (import.meta as any).env?.VITE_APP_VERSION ?? "dev";
      cached = fallback;
      setVersion(fallback);
    }
  }, []);

  return version;
}
