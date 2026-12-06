import { Platform, Linking } from "react-native";
import { NavApp } from "./types";

export const NAV_LABELS: Record<NavApp, string> = { google: "Google Maps", waze: "Waze", apple: "Apple Maps" };
export const NAV_HINTS: Record<NavApp, string> = { google: "Opening hours, reviews and directions", waze: "Start driving directions", apple: "Directions in Apple Maps" };

export function isAppleDevice() {
  if (Platform.OS === "ios") return true;
  if (Platform.OS !== "web" || typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
}

// The apps to offer, with the person's last choice first
export function navAppsInOrder(): NavApp[] {
  const apps: NavApp[] = isAppleDevice() ? ["google", "waze", "apple"] : ["google", "waze"];
  let last: string | null = null;
  try { last = window.localStorage.getItem("spotjar_nav_app"); } catch {}
  return last && apps.includes(last as NavApp) ? [last as NavApp, ...apps.filter(a => a !== last)] : apps;
}

export function rememberNavApp(app: NavApp) {
  try { window.localStorage.setItem("spotjar_nav_app", app); } catch {}
}

export function navUrl(app: NavApp, p: { name: string; area?: string; lat?: number; lng?: number }) {
  const hasPin = typeof p.lat === "number" && typeof p.lng === "number";
  const text = encodeURIComponent([p.name, p.area].filter(Boolean).join(", "));
  if (app === "google") return hasPin
    ? `https://www.google.com/maps/search/${encodeURIComponent(p.name)}/@${p.lat},${p.lng},17z`
    : `https://www.google.com/maps/search/?api=1&query=${text}`;
  if (app === "waze") return hasPin
    ? `https://waze.com/ul?ll=${p.lat},${p.lng}&navigate=yes`
    : `https://waze.com/ul?q=${text}`;
  return hasPin
    ? `https://maps.apple.com/?q=${encodeURIComponent(p.name)}&ll=${p.lat},${p.lng}`
    : `https://maps.apple.com/?q=${text}`;
}

// Opens a link outside SpotJar: in a new tab on the web, via Telegram when inside Telegram, or the phone's app
export function openExternal(url: string) {
  if (Platform.OS !== "web") { Linking.openURL(url).catch(() => {}); return; }
  const tg = (window as any).Telegram?.WebApp;
  if (tg?.initData && tg.openLink) { tg.openLink(url); return; }
  window.open(url, "_blank", "noopener");
}
