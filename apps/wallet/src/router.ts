import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
window.addEventListener("popstate", () => listeners.forEach((l) => l()));

export function navigate(path: string) {
  history.pushState(null, "", path);
  listeners.forEach((l) => l());
  window.scrollTo(0, 0);
}
export function usePath(): string {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => location.pathname);
}
