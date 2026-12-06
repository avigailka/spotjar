import { Platform, Share } from "react-native";
import { Invite } from "./types";
import { notify } from "./messages";

// ─── Auth Screen ──────────────────────────────────────────────────────────────

// ─── Invite links ─────────────────────────────────────────────────────────────

// On the website, invite links use the address the site is opened from, so they keep working if the site moves.
// The Android app has no address of its own, so it uses the main website address.
export const SITE_URL = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "https://spotjar.pages.dev";

export function inviteLink(m: { code: string; name: string }) {
  return `${SITE_URL}/?join=${encodeURIComponent(m.code)}&n=${encodeURIComponent(m.name)}`;
}

export async function shareInvite(m: { code: string; name: string }) {
  const url = inviteLink(m);
  const text = `Join my "${m.name}" map on SpotJar! 🫙`;
  if (Platform.OS !== "web") {
    try { await Share.share({ message: `${text} ${url}` }); } catch {}
    return;
  }
  const nav: any = typeof navigator !== "undefined" ? navigator : null;
  if (nav?.share) {
    try { await nav.share({ title: "SpotJar", text, url }); return; }
    catch (e: any) { if (e?.name === "AbortError") return; }
  }
  try { await nav.clipboard.writeText(`${text} ${url}`); notify("Invite link copied! Paste it to a friend."); }
  catch { window.prompt("Copy this invite link:", url); }
}

// Reads an invite from the address (?join=CODE&n=Name) or from a Telegram start link (startapp=CODE)
export function readInviteFromUrl(): Invite | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search);
    let code = q.get("join") || q.get("tgWebAppStartParam");
    if (!code) code = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("tgWebAppStartParam");
    if (code && /^[A-Za-z0-9]{4,12}$/.test(code)) {
      const name = (q.get("n") || "").slice(0, 60) || undefined;
      return { code: code.toUpperCase(), name };
    }
  } catch {}
  return null;
}

export function clearInviteFromAddressBar() {
  if (Platform.OS !== "web") return;
  setTimeout(() => {
    try {
      const u = new URL(window.location.href);
      if (!u.searchParams.has("join")) return;
      u.searchParams.delete("join"); u.searchParams.delete("n");
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    } catch {}
  }, 300);
}

export function savePendingInvite(inv: Invite | null) {
  try {
    if (inv) window.localStorage.setItem("spotjar_pending_invite", JSON.stringify(inv));
    else window.localStorage.removeItem("spotjar_pending_invite");
  } catch {}
}

export function loadPendingInvite(): Invite | null {
  try { const v = window.localStorage.getItem("spotjar_pending_invite"); return v ? JSON.parse(v) : null; } catch { return null; }
}
