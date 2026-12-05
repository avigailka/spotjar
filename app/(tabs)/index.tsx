import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  View, Text, ScrollView, TextInput, TouchableOpacity,
  Modal, StyleSheet, Alert, FlatList,
  KeyboardAvoidingView, Platform, ActivityIndicator, Image, Share, Linking,
} from "react-native";
import { SafeAreaView, SafeAreaProvider } from "react-native-safe-area-context";
import SpotMap from "../../components/_SpotMap";
import type { LongPressEvent } from "react-native-maps";
import { createClient, Session } from "@supabase/supabase-js";

// ─── Supabase ─────────────────────────────────────────────────────────────────

// Password reset links come back as spotjar.pages.dev/#...type=recovery (or with an error if expired).
// Read this before anything else touches the address.
const URL_HASH = Platform.OS === "web" && typeof window !== "undefined" ? window.location.hash : "";
const OPENED_FROM_RESET_LINK = /type=recovery/.test(URL_HASH);
const RESET_LINK_ERROR = /error_code=|error=access_denied/.test(URL_HASH)
  ? "That reset link has expired or was already used. Request a new one below."
  : "";

const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
);

// ─── Types ────────────────────────────────────────────────────────────────────

type Place = {
  id: string; name: string; category?: string; price?: string;
  area?: string; vibe?: string; dish?: string; recommender?: string;
  rating?: number; notes?: string; lat?: number; lng?: number;
  map_id?: string;
};

type MapList = {
  id: string; name: string; emoji: string; category: string;
  code: string; members: string[]; places: Place[];
  created_at: number; owner_id?: string;
};

type GeoResult = { display_name: string; lat: string; lon: string; name?: string; address?: Record<string, string> };

// Title for a location result: its name, or else its street address
function geoTitle(r: GeoResult) {
  const a = r.address || {};
  const street = [a.house_number, a.road].filter(Boolean).join(" ");
  return r.name || street || r.display_name.split(",")[0];
}

// Second line: neighbourhood, city, country (so results from different cities are easy to tell apart)
function geoSubtitle(r: GeoResult) {
  const a = r.address || {};
  const parts = [a.neighbourhood || a.suburb || a.quarter, a.city || a.town || a.village || a.municipality, a.country].filter(Boolean);
  return parts.length ? Array.from(new Set(parts)).join(", ") : r.display_name.split(",").slice(1, 3).join(",");
}

// ─── Name suggestions (Photon, built on OpenStreetMap) ────────────────────────

type PlaceSuggestion = {
  name: string; lat: number; lng: number;
  street?: string; area?: string; city?: string; country?: string;
  kind?: string; // OpenStreetMap type, e.g. "restaurant", "cafe"
  isPlace: boolean; // a business or spot, not a street or town
};

const KIND_LABELS: Record<string, string> = {
  restaurant: "Restaurant", cafe: "Café", bar: "Bar", pub: "Pub", fast_food: "Fast food",
  bakery: "Bakery", ice_cream: "Ice cream", food_court: "Food court", biergarten: "Beer garden",
  pastry: "Pastry", confectionery: "Sweets", deli: "Deli", butcher: "Butcher", greengrocer: "Greengrocer",
  supermarket: "Supermarket", convenience: "Convenience store", wine: "Wine shop", alcohol: "Liquor store",
  coffee: "Coffee shop", tea: "Tea shop", cheese: "Cheese shop", seafood: "Seafood market",
  hairdresser: "Hair salon", beauty: "Beauty salon", massage: "Massage", cosmetics: "Cosmetics",
  books: "Bookstore", clothes: "Clothing", shoes: "Shoes", gift: "Gifts", florist: "Florist",
  park: "Park", beach: "Beach", garden: "Garden", playground: "Playground", viewpoint: "Viewpoint",
  museum: "Museum", gallery: "Gallery", attraction: "Attraction", theatre: "Theatre", cinema: "Cinema",
  fitness_centre: "Gym", sports_centre: "Sports centre", swimming_pool: "Pool", spa: "Spa",
  hotel: "Hotel", marketplace: "Market", nightclub: "Nightclub", dentist: "Dentist", doctors: "Doctor",
};
const PLACE_KEYS = ["amenity", "shop", "tourism", "leisure", "craft", "natural", "historic", "office", "healthcare", "club"];

function suggestionSubtitle(s: PlaceSuggestion) {
  const parts = [s.street, s.area, s.city, s.country].filter(Boolean) as string[];
  return Array.from(new Set(parts)).join(", ");
}

async function fetchPlaceSuggestions(query: string, near: { lat: number; lng: number } | null, signal: AbortSignal): Promise<PlaceSuggestion[]> {
  let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8`;
  if (near) url += `&lat=${near.lat.toFixed(4)}&lon=${near.lng.toFixed(4)}&zoom=12&location_bias_scale=0.1`;
  const res = await fetch(url, { signal }); // no custom headers, so iPhones don't block it
  if (!res.ok) return [];
  const json = await res.json();
  const all: PlaceSuggestion[] = (json.features || []).filter((f: any) => f?.properties?.name && f?.geometry?.coordinates).map((f: any) => {
    const p = f.properties;
    return {
      name: String(p.name).slice(0, 100),
      lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0],
      street: [p.housenumber, p.street].filter(Boolean).join(" ") || undefined,
      area: p.locality || p.district || undefined,
      city: p.city || p.county || undefined,
      country: p.country || undefined,
      kind: p.osm_value, isPlace: PLACE_KEYS.includes(p.osm_key),
    };
  });
  // Businesses and spots first, then streets and towns; drop duplicates
  const seen = new Set<string>();
  return [...all.filter(s => s.isPlace), ...all.filter(s => !s.isPlace)]
    .filter(s => { const k = `${s.name}|${s.street}|${s.city}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 5);
}

// Account: sign out, or delete the account (with a clear explanation first)
function AccountSheet({ open, name, email, onClose, onSignOut, onDeleteAccount }: {
  open: boolean; name?: string; email: string; onClose: () => void; onSignOut: () => void;
  onDeleteAccount: (removeRecommendations: boolean) => Promise<boolean>;
}) {
  const [step, setStep] = useState<"main" | "delete">("main");
  const [removeRecs, setRemoveRecs] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => { setStep("main"); setRemoveRecs(false); onClose(); };
  async function confirmDelete() {
    const msg = "Delete your SpotJar account? This can't be undone.";
    const go = Platform.OS === "web" ? window.confirm(msg) : await new Promise<boolean>(res =>
      Alert.alert("Delete account?", "This can't be undone.", [{ text: "Cancel", style: "cancel", onPress: () => res(false) }, { text: "Delete", style: "destructive", onPress: () => res(true) }]));
    if (!go) return;
    setBusy(true);
    const ok = await onDeleteAccount(removeRecs);
    setBusy(false);
    if (ok) close();
  }
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: "rgba(15,23,42,0.6)", justifyContent: "center", padding: 24 }}>
        <View style={{ backgroundColor: "white", borderRadius: 16, padding: 20, width: "100%", maxWidth: 420, alignSelf: "center" }}>
          {step === "main" ? <>
            <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a" }}>{name || "Your account"}</Text>
            <Text style={{ fontSize: 13, color: "#64748b", marginTop: 2, marginBottom: 16 }}>{email}</Text>
            <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center" }]} onPress={onSignOut}>
              <Text style={{ color: "white", fontWeight: "700" }}>Sign out</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btnGhost2, { alignItems: "center", marginTop: 10 }]} onPress={close}>
              <Text style={{ color: "#64748b", fontWeight: "700" }}>Close</Text>
            </TouchableOpacity>
            <TouchableOpacity style={{ alignSelf: "center", marginTop: 18, padding: 4 }} onPress={() => setStep("delete")}>
              <Text style={{ color: "#dc2626", fontSize: 12, fontWeight: "600" }}>Delete my account</Text>
            </TouchableOpacity>
          </> : <>
            <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a" }}>Delete your account?</Text>
            <Text style={{ fontSize: 13, color: "#475569", marginTop: 8, lineHeight: 19 }}>
              Your login and name tags are removed from every map.{"\n"}
              Maps only you use are deleted.{"\n"}
              Shared maps you made are handed to the friend who joined first, so they keep working.
            </Text>
            <TouchableOpacity onPress={() => setRemoveRecs(r => !r)} accessibilityRole="checkbox" aria-checked={removeRecs} accessibilityState={{ checked: removeRecs }}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 14 }}>
              <View style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: removeRecs ? "#dc2626" : "#94a3b8", backgroundColor: removeRecs ? "#dc2626" : "white", alignItems: "center", justifyContent: "center" }}>
                {removeRecs && <Text style={{ color: "white", fontSize: 12, fontWeight: "800", lineHeight: 14 }}>✓</Text>}
              </View>
              <Text style={{ flex: 1, fontSize: 13, color: "#334155" }}>Also remove the places I recommended on shared maps</Text>
            </TouchableOpacity>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 18 }}>
              <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center" }]} onPress={() => setStep("main")} disabled={busy}>
                <Text style={{ color: "#64748b", fontWeight: "700" }}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.btnPrimary, { flex: 1, alignItems: "center", backgroundColor: "#dc2626", opacity: busy ? 0.6 : 1 }]} onPress={confirmDelete} disabled={busy}>
                <Text style={{ color: "white", fontWeight: "700" }}>{busy ? "Deleting…" : "Delete"}</Text>
              </TouchableOpacity>
            </View>
          </>}
        </View>
      </View>
    </Modal>
  );
}

// "Been there" tick: private to each person
function BeenThereToggle({ on, onPress, style }: { on: boolean; onPress: () => void; style?: any }) {
  return (
    <TouchableOpacity onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel="Been there" testID="been-there"
      style={[{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 5, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1.5,
        borderColor: on ? "#16a34a" : "#cbd5e1", backgroundColor: on ? "#f0fdf4" : "white" }, style]}>
      <View style={{ width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: on ? "#16a34a" : "#94a3b8", backgroundColor: on ? "#16a34a" : "white", alignItems: "center", justifyContent: "center" }}>
        {on && <Text style={{ color: "white", fontSize: 11, fontWeight: "800", lineHeight: 13 }}>✓</Text>}
      </View>
      <Text style={{ fontSize: 12, fontWeight: "700", color: on ? "#15803d" : "#64748b" }}>Been there</Text>
    </TouchableOpacity>
  );
}

// ─── Constants ────────────────────────────────────────────────────────────────

const CUISINE_COLORS: Record<string, string> = {
  japanese: "#3b82f6", chinese: "#6366f1", italian: "#0ea5e9",
  thai: "#14b8a6", french: "#8b5cf6", indian: "#f59e0b",
  korean: "#ec4899", mexican: "#f97316", vietnamese: "#10b981",
};

function getPinColor(item?: string) {
  if (!item) return "#2563eb";
  const key = Object.keys(CUISINE_COLORS).find(k => (item || "").toLowerCase().includes(k));
  return key ? CUISINE_COLORS[key] : "#2563eb";
}

// 6 letters/digits, leaving out ones that are easy to mix up (O/0, I/1/L)
function generateCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, b => chars[b % chars.length]).join("");
}

const EMOJI_OPTIONS = ["🍜","☕","✂️","🌿","🏋️","🎨","🛍️","🍺","🌸","📚","🎵","🐾"];
const CATEGORY_PRESETS = ["Restaurants", "Cafés", "Hair Salons", "Parks", "Gyms", "Shops", "Bars", "Custom…"];

// ─── Small components ─────────────────────────────────────────────────────────

// ─── Names ────────────────────────────────────────────────────────────────────

// The name a person chose at sign-up (or when first joining a map), shown on shared maps
function myName(session: Session | null): string {
  return ((session?.user?.user_metadata as any)?.display_name || "").trim();
}

// ─── List search ──────────────────────────────────────────────────────────────

// Lowercase, without accents or extra spaces, so "cafe " finds "Café"
function normalizeText(s?: string) {
  return (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

// Every word typed must appear somewhere in the place's details
// For spotting the same place twice: ignore case, accents, punctuation and a leading "The"
function nameKey(s?: string) {
  return normalizeText(s).replace(/[^a-z0-9\s]/g, " ").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();
}
function metersBetween(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

// List order, remembered on this device
type SortBy = "newest" | "az" | "rating";
const SORT_LABELS: Record<SortBy, string> = { newest: "Newest", az: "A–Z", rating: "Top rated" };
function loadSort(): SortBy {
  try { const v = window.localStorage.getItem("spotjar_sort"); if (v === "newest" || v === "az" || v === "rating") return v; } catch {}
  return "newest";
}
function saveSort(v: SortBy) { try { window.localStorage.setItem("spotjar_sort", v); } catch {} }
const addedAt = (p: Place) => Number(p.id) || 0; // place ids are the time they were added
function sortPlaces(list: Place[], by: SortBy) {
  const out = [...list];
  if (by === "az") out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  else if (by === "rating") out.sort((a, b) => (b.rating || 0) - (a.rating || 0) || addedAt(b) - addedAt(a));
  else out.sort((a, b) => addedAt(b) - addedAt(a));
  return out;
}

function placeMatches(p: Place, query: string) {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = normalizeText([p.name, p.category, p.area, p.vibe, p.dish, p.notes, p.recommender].join(" "));
  return words.every(w => text.includes(w));
}

// ─── Directions ───────────────────────────────────────────────────────────────

type NavApp = "google" | "waze" | "apple";
const NAV_LABELS: Record<NavApp, string> = { google: "Google Maps", waze: "Waze", apple: "Apple Maps" };
const NAV_HINTS: Record<NavApp, string> = { google: "Opening hours, reviews and directions", waze: "Start driving directions", apple: "Directions in Apple Maps" };

function isAppleDevice() {
  if (Platform.OS === "ios") return true;
  if (Platform.OS !== "web" || typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
}

// The apps to offer, with the person's last choice first
function navAppsInOrder(): NavApp[] {
  const apps: NavApp[] = isAppleDevice() ? ["google", "waze", "apple"] : ["google", "waze"];
  let last: string | null = null;
  try { last = window.localStorage.getItem("spotjar_nav_app"); } catch {}
  return last && apps.includes(last as NavApp) ? [last as NavApp, ...apps.filter(a => a !== last)] : apps;
}

function rememberNavApp(app: NavApp) {
  try { window.localStorage.setItem("spotjar_nav_app", app); } catch {}
}

function navUrl(app: NavApp, p: { name: string; area?: string; lat?: number; lng?: number }) {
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
function openExternal(url: string) {
  if (Platform.OS !== "web") { Linking.openURL(url).catch(() => {}); return; }
  const tg = (window as any).Telegram?.WebApp;
  if (tg?.initData && tg.openLink) { tg.openLink(url); return; }
  window.open(url, "_blank", "noopener");
}

function Stars({ rating, onSet }: { rating: number; onSet?: (n: number) => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {[1,2,3,4,5].map(i => (
        <TouchableOpacity key={i} onPress={() => onSet?.(i)} disabled={!onSet}>
          <Text style={{ fontSize: onSet ? 24 : 13, color: i <= rating ? "#f59e0b" : "#cbd5e1" }}>★</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function Badge({ children, color = "#eff6ff", textColor = "#1d4ed8" }: { children: React.ReactNode; color?: string; textColor?: string }) {
  return (
    <View style={{ backgroundColor: color, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginRight: 4, marginBottom: 4 }}>
      <Text style={{ color: textColor, fontSize: 11, fontWeight: "700" }}>{children}</Text>
    </View>
  );
}

// ─── Auth Screen ──────────────────────────────────────────────────────────────

// ─── Invite links ─────────────────────────────────────────────────────────────

// On the website, invite links use the address the site is opened from, so they keep working if the site moves.
// The Android app has no address of its own, so it uses the main website address.
const SITE_URL = Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : "https://spotjar.pages.dev";
// Small images instead of a whole icon font (much lighter to download)
const LOGO = require("../../assets/images/logo.png");
const SHARE_ICON = require("../../assets/images/icon-share.png");
const PERSON_ICON = require("../../assets/images/icon-person.png");
function Icon({ source, size, color }: { source: any; size: number; color: string }) {
  return <Image source={source} style={{ width: size, height: size, tintColor: color }} accessibilityIgnoresInvertColors />;
}
type Invite = { code: string; name?: string };

function inviteLink(m: { code: string; name: string }) {
  return `${SITE_URL}/?join=${encodeURIComponent(m.code)}&n=${encodeURIComponent(m.name)}`;
}

async function shareInvite(m: { code: string; name: string }) {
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
  try { await nav.clipboard.writeText(`${text} ${url}`); window.alert("Invite link copied! Paste it to a friend."); }
  catch { window.prompt("Copy this invite link:", url); }
}

// Reads an invite from the address (?join=CODE&n=Name) or from a Telegram start link (startapp=CODE)
function readInviteFromUrl(): Invite | null {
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

function clearInviteFromAddressBar() {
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

function savePendingInvite(inv: Invite | null) {
  try {
    if (inv) window.localStorage.setItem("spotjar_pending_invite", JSON.stringify(inv));
    else window.localStorage.removeItem("spotjar_pending_invite");
  } catch {}
}

function loadPendingInvite(): Invite | null {
  try { const v = window.localStorage.getItem("spotjar_pending_invite"); return v ? JSON.parse(v) : null; } catch { return null; }
}

function AuthScreen({ onAuth, invite }: { onAuth: (session: Session) => void; invite?: Invite | null }) {
  const [mode, setMode] = useState<"login" | "signup">(invite ? "signup" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(RESET_LINK_ERROR);
  const [notice, setNotice] = useState("");
  const [forgot, setForgot] = useState(!!RESET_LINK_ERROR);

  async function sendResetLink() {
    if (!email.trim()) { setError("Please enter your email"); return; }
    setLoading(true); setError(""); setNotice("");
    const redirectTo = Platform.OS === "web" ? window.location.origin : "https://spotjar.pages.dev";
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    setLoading(false);
    if (error) { setError(error.message); return; }
    setNotice("If there's an account for that email, a reset link is on its way. Check your inbox (and spam folder).");
  }

  async function handleSubmit() {
    if (mode === "signup" && !name.trim()) { setError("Please enter your name"); return; }
    if (!email.trim() || !password.trim()) { setError("Please enter email and password"); return; }
    if (password.length < 6) { setError("Password must be at least 6 characters"); return; }
    setLoading(true);
    setError("");
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { display_name: name.trim().slice(0, 40) } } });
        if (error) throw error;
        if (data.session) onAuth(data.session);
        else setError("Check your email to confirm your account!");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        if (data.session) onAuth(data.session);
      }
    } catch (e: any) {
      setError(e.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={[styles.container, { justifyContent: "center" }]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, justifyContent: "center", padding: 24 }}>
        {invite && (
          <View style={{ backgroundColor: "#1e3a8a", borderRadius: 12, padding: 12, marginBottom: 20, alignItems: "center" }}>
            <Text style={{ color: "#dbeafe", fontSize: 13 }}>You've been invited to join</Text>
            <Text style={{ color: "white", fontSize: 16, fontWeight: "700", marginTop: 2 }}>{invite.name || "a map on SpotJar"}</Text>
          </View>
        )}
        <View style={{ alignItems: "center", marginBottom: 32 }}>
          <Image source={LOGO} style={{ width: 80, height: 80, marginBottom: 12, borderRadius: 20 }} />
          <Text style={{ color: "white", fontSize: 28, fontWeight: "700", marginBottom: 4 }}>SpotJar</Text>
          <Text style={{ color: "#94a3b8", fontSize: 15, textAlign: "center" }}>Your jar of favourite spots, shared with friends</Text>
          {mode === "signup" && (
            <View style={{ marginTop: 18, paddingHorizontal: 8 }}>
              <Text style={{ color: "#cbd5e1", fontSize: 14, lineHeight: 21, textAlign: "center", marginBottom: 6 }}>Remember that amazing Italian place a friend mentioned… or was it Chinese? 🤔</Text>
              <Text style={{ color: "#cbd5e1", fontSize: 14, lineHeight: 21, textAlign: "center" }}>SpotJar keeps track of your group's favourite spots, who recommended them and what to order. Never forget a gem again! 💎</Text>
            </View>
          )}
        </View>

        <View style={{ backgroundColor: "white", borderRadius: 20, padding: 24, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 20 }}>
          {forgot ? (
            <View>
              <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a", marginBottom: 6 }}>Reset your password</Text>
              <Text style={{ fontSize: 13, color: "#64748b", marginBottom: 16, lineHeight: 19 }}>Enter your email and we'll send you a link to choose a new password.</Text>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Email</Text>
                <TextInput style={styles.formInput} value={email} onChangeText={setEmail}
                  placeholder="you@example.com" placeholderTextColor="#94a3b8"
                  autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
              </View>
              {error ? (
                <View style={{ backgroundColor: "#fef2f2", borderRadius: 8, padding: 10, marginBottom: 14, borderWidth: 1, borderColor: "#fecaca" }}>
                  <Text style={{ color: "#b91c1c", fontSize: 13 }}>{error}</Text>
                </View>
              ) : null}
              {notice ? (
                <View style={{ backgroundColor: "#f0fdf4", borderRadius: 8, padding: 10, marginBottom: 14, borderWidth: 1, borderColor: "#bbf7d0" }}>
                  <Text style={{ color: "#15803d", fontSize: 13 }}>{notice}</Text>
                </View>
              ) : null}
              <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center", paddingVertical: 14 }]} onPress={sendResetLink} disabled={loading}>
                {loading ? <ActivityIndicator color="white" /> : <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>Send reset link</Text>}
              </TouchableOpacity>
              <TouchableOpacity style={{ alignItems: "center", marginTop: 14 }} onPress={() => { setForgot(false); setError(""); setNotice(""); setMode("login"); }}>
                <Text style={{ color: "#2563eb", fontWeight: "700" }}>← Back to log in</Text>
              </TouchableOpacity>
            </View>
          ) : (
          <>
          {/* Mode toggle */}
          <View style={{ flexDirection: "row", backgroundColor: "#f1f5f9", borderRadius: 12, padding: 3, marginBottom: 24 }}>
            {(["login", "signup"] as const).map(m => (
              <TouchableOpacity key={m} style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: "center", backgroundColor: mode === m ? "white" : "transparent" }}
                onPress={() => { setMode(m); setError(""); }}>
                <Text style={{ fontWeight: "700", fontSize: 14, color: mode === m ? "#0f172a" : "#94a3b8" }}>
                  {m === "login" ? "Log In" : "Sign Up"}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {mode === "signup" && (
            <View style={styles.formGroup}>
              <Text style={styles.formLabel}>Your name</Text>
              <TextInput style={styles.formInput} value={name} onChangeText={setName}
                placeholder="Shown to friends on shared maps" placeholderTextColor="#94a3b8"
                autoCapitalize="words" autoCorrect={false} maxLength={40} />
            </View>
          )}
          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>Email</Text>
            <TextInput style={styles.formInput} value={email} onChangeText={setEmail}
              placeholder="you@example.com" placeholderTextColor="#94a3b8"
              autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
          </View>

          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>Password</Text>
            <TextInput style={styles.formInput} value={password} onChangeText={setPassword}
              placeholder="Min. 6 characters" placeholderTextColor="#94a3b8"
              secureTextEntry autoCapitalize="none" />
            {mode === "login" && (
              <TouchableOpacity onPress={() => { setForgot(true); setError(""); setNotice(""); }} style={{ alignSelf: "flex-end", marginTop: 8 }}>
                <Text style={{ color: "#2563eb", fontSize: 13, fontWeight: "600" }}>Forgot password?</Text>
              </TouchableOpacity>
            )}
          </View>

          {error ? (
            <View style={{ backgroundColor: "#fef2f2", borderRadius: 8, padding: 10, marginBottom: 14, borderWidth: 1, borderColor: "#fecaca" }}>
              <Text style={{ color: "#b91c1c", fontSize: 13 }}>{error}</Text>
            </View>
          ) : null}

          <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center", paddingVertical: 14 }]} onPress={handleSubmit} disabled={loading}>
            {loading ? <ActivityIndicator color="white" /> : <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>{invite ? (mode === "login" ? "Log In and Join →" : "Sign Up and Join →") : (mode === "login" ? "Log In →" : "Create Account →")}</Text>}
          </TouchableOpacity>
          </>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ─── Choose a new password (after opening a reset link) ───────────────────────

function NewPasswordScreen({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (pw.length < 6) { setError("Password must be at least 6 characters"); return; }
    if (pw !== pw2) { setError("The two passwords don't match"); return; }
    setLoading(true); setError("");
    const { error } = await supabase.auth.updateUser({ password: pw });
    setLoading(false);
    if (error) { setError(error.message); return; }
    if (Platform.OS === "web") { try { window.history.replaceState(window.history.state, "", window.location.pathname); } catch {} }
    Platform.OS === "web" ? window.alert("Your new password is saved.") : Alert.alert("Password saved", "Your new password is saved.");
    onDone();
  }
  return (
    <SafeAreaView style={[styles.container, { justifyContent: "center" }]}>
      <View style={{ padding: 24 }}>
        <View style={{ backgroundColor: "white", borderRadius: 20, padding: 24 }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a", marginBottom: 6 }}>Choose a new password</Text>
          <Text style={{ fontSize: 13, color: "#64748b", marginBottom: 16 }}>You'll use it to log in to SpotJar from now on.</Text>
          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>New password</Text>
            <TextInput style={styles.formInput} value={pw} onChangeText={setPw} placeholder="Min. 6 characters" placeholderTextColor="#94a3b8" secureTextEntry autoCapitalize="none" />
          </View>
          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>Repeat new password</Text>
            <TextInput style={styles.formInput} value={pw2} onChangeText={setPw2} placeholder="Type it again" placeholderTextColor="#94a3b8" secureTextEntry autoCapitalize="none"
              onSubmitEditing={save} />
          </View>
          {error ? (
            <View style={{ backgroundColor: "#fef2f2", borderRadius: 8, padding: 10, marginBottom: 14, borderWidth: 1, borderColor: "#fecaca" }}>
              <Text style={{ color: "#b91c1c", fontSize: 13 }}>{error}</Text>
            </View>
          ) : null}
          <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center", paddingVertical: 14 }]} onPress={save} disabled={loading}>
            {loading ? <ActivityIndicator color="white" /> : <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>Save new password</Text>}
          </TouchableOpacity>
        </View>
      </View>
    </SafeAreaView>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [maps, setMaps] = useState<MapList[]>([]);
  const [loading, setLoading] = useState(true);
  const [screen, setScreen] = useState<"home" | "map">("home");
  const [activeMap, setActiveMap] = useState<MapList | null>(null);
  const [pendingInvite, setPendingInvite] = useState<Invite | null>(null);
  const [recovering, setRecovering] = useState(OPENED_FROM_RESET_LINK);
  const [namePrompt, setNamePrompt] = useState<{ resolve: (name: string | null) => void } | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const joiningRef = useRef(false);

  // Pick up an invite link once, remember it through sign-up / email confirmation, then tidy the address bar
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const fromUrl = readInviteFromUrl();
    const inv = fromUrl || loadPendingInvite();
    if (fromUrl) savePendingInvite(fromUrl);
    if (inv) setPendingInvite(inv);
  }, []);

  // Asks once for a name (accounts made before names existed), and saves it to the account
  function askForName(): Promise<string | null> {
    return new Promise(resolve => setNamePrompt({ resolve }));
  }

  async function joinByCode(code: string): Promise<boolean | "cancelled"> {
    if (!session) return false;
    let name = myName(session);
    if (!name) {
      const typed = await askForName();
      if (!typed) return "cancelled";
      name = typed;
      await supabase.auth.updateUser({ data: { display_name: name } });
    }
    // Secure join: the database checks the code, adds this user to the map, and adds their name to the members
    const { data: joined, error: joinError } = await supabase.rpc("join_map_by_code", { p_code: code.trim().toUpperCase(), p_name: name });
    const mapData = Array.isArray(joined) ? joined[0] : joined;
    if (joinError || !mapData) return false;
    const { data: placesData } = await supabase.from("places").select("*").eq("map_id", mapData.id);
    const found: MapList = { ...mapData, places: placesData || [] };
    setMaps(ms => ms.find(m => m.id === found.id) ? ms.map(m => m.id === found.id ? found : m) : [...ms, found]);
    openMap(found);
    return true;
  }

  // Once logged in and maps are loaded, use the pending invite
  useEffect(() => {
    if (!session || loading || !pendingInvite || joiningRef.current) return;
    joiningRef.current = true;
    const inv = pendingInvite;
    savePendingInvite(null);
    setPendingInvite(null);
    joinByCode(inv.code).then(ok => {
      clearInviteFromAddressBar();
      if (ok === false) {
        const msg = "That invite link didn't work. Ask your friend for the map's code and use Join a Map.";
        Platform.OS === "web" ? window.alert(msg) : Alert.alert("Invite didn't work", msg);
      }
      joiningRef.current = false;
    });
  }, [session, loading, pendingInvite]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
      if (!session) setLoading(false);
    });
    supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(session);
    });
  }, []);

  useEffect(() => {
    if (session) loadMaps();
  }, [session?.user?.id]);

  // Accounts made before names existed: ask for a name once
  const askedNameRef = useRef(false);
  useEffect(() => {
    if (!session || loading || recovering || pendingInvite || namePrompt || askedNameRef.current || myName(session)) return;
    askedNameRef.current = true;
    askForName().then(async typed => {
      if (!typed) return;
      const { data } = await supabase.auth.updateUser({ data: { display_name: typed } });
      if (data?.user) setSession(s => s ? { ...s, user: data.user } : s);
    });
  }, [session, loading, recovering, pendingInvite, namePrompt]);

  // Make sure my own name tag is on the maps I own (older maps were made without it)
  const ownName = myName(session);
  useEffect(() => {
    if (!session || loading || !ownName) return;
    const missing = maps.filter(m => m.owner_id === session.user.id && !(m.members || []).some(n => n.toLowerCase() === ownName.toLowerCase()));
    if (missing.length === 0) return;
    missing.forEach(async m => {
      const members = [ownName, ...(m.members || [])].slice(0, 50);
      const { error } = await supabase.from("maps").update({ members }).eq("id", m.id);
      if (!error) {
        setMaps(ms => ms.map(x => x.id === m.id ? { ...x, members } : x));
        setActiveMap(a => a && a.id === m.id ? { ...a, members } : a);
      }
    });
  }, [session?.user?.id, loading, ownName, maps]);

  async function loadMaps() {
    setLoading(true);
    try {
      const userId = session?.user.id;
      if (!userId) return;
      const { data: userMaps, error: umError } = await supabase
        .from("user_maps").select("map_id").eq("user_id", userId);
      if (umError) throw umError;
      const mapIds = (userMaps || []).map((r: any) => r.map_id);
      if (mapIds.length === 0) { setMaps([]); return; }
      const { data: mapsData, error: mapsError } = await supabase
        .from("maps").select("*").in("id", mapIds);
      if (mapsError) throw mapsError;
      const { data: placesData, error: placesError } = await supabase
        .from("places").select("*").in("map_id", mapIds);
      if (placesError) throw placesError;
      const combined: MapList[] = (mapsData || []).map((m: any) => ({
        ...m, places: (placesData || []).filter((p: any) => p.map_id === m.id),
      }));
      setMaps(combined);
    } catch (e) {
      Platform.OS === "web" ? window.alert("Error loading data. Please check your internet connection and try again.") : Alert.alert("Error loading data", "Please check your internet connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  // Deletes the account in the database, then signs out on this device
  async function deleteAccount(removeRecommendations: boolean): Promise<boolean> {
    const { error } = await supabase.rpc("delete_my_account", { p_remove_recommendations: removeRecommendations });
    if (error) {
      Platform.OS === "web" ? window.alert("Couldn't delete your account. Please try again.") : Alert.alert("Couldn't delete your account", "Please try again.");
      return false;
    }
    await supabase.auth.signOut({ scope: "local" });
    setMaps([]); setScreen("home"); setActiveMap(null);
    Platform.OS === "web" ? window.alert("Your account has been deleted.") : Alert.alert("Your account has been deleted");
    return true;
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setMaps([]);
    setScreen("home");
    setActiveMap(null);
  }

  function openMap(m: MapList) { setActiveMap(m); setScreen("map"); }
  function updateMapLocally(updated: MapList) {
    setMaps(ms => ms.map(m => m.id === updated.id ? updated : m));
    setActiveMap(updated);
  }
  // Leave a map for real: the database removes access and the name tag (and optionally the person's recommendations)
  async function leaveMap(id: string, removeRecommendations: boolean): Promise<boolean> {
    const { error } = await supabase.rpc("leave_map", { p_map_id: id, p_remove_recommendations: removeRecommendations });
    if (error) {
      const msg = "Couldn't leave the map: " + error.message;
      Platform.OS === "web" ? window.alert(msg) : Alert.alert("Couldn't leave the map", error.message);
      return false;
    }
    setMaps(ms => ms.filter(m => m.id !== id));
    setScreen("home");
    return true;
  }

  async function deleteMap(id: string) {
    await supabase.from("maps").delete().eq("id", id);
    setMaps(ms => ms.filter(m => m.id !== id));
    setScreen("home");
  }

  if (authLoading) {
    return (
      <SafeAreaView style={[styles.container, { alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator size="large" color="#2563eb" />
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <View style={{ flex: 1, alignItems: "center", backgroundColor: "#0f172a" }}>
        <View style={{ flex: 1, width: "100%", maxWidth: Platform.OS === "web" ? 480 : undefined }}>
          <AuthScreen onAuth={setSession} invite={pendingInvite} />
        </View>
      </View>
    );
  }

  if (recovering) {
    return (
      <View style={{ flex: 1, alignItems: "center", backgroundColor: "#0f172a" }}>
        <View style={{ flex: 1, width: "100%", maxWidth: Platform.OS === "web" ? 480 : undefined }}>
          <NewPasswordScreen onDone={() => setRecovering(false)} />
        </View>
      </View>
    );
  }

  if (screen === "map" && activeMap) {
    return (
      <View style={{ flex: 1, alignItems: "center", backgroundColor: "#0f172a" }}>
      <View style={{ flex: 1, width: "100%", maxWidth: Platform.OS === "web" ? 480 : undefined }}>
      <MapDetailScreen
        mapList={activeMap}
        onUpdate={updateMapLocally}
        onBack={() => { setScreen("home"); loadMaps(); }}
        onDelete={() => deleteMap(activeMap.id)}
        onLeave={remove => leaveMap(activeMap.id, remove)}
        myName={myName(session)}
        userId={session.user.id}
      />
      </View>
      </View>
    );
  }

  return (
    <SafeAreaProvider>
    <View style={{ flex: 1, alignItems: "center", backgroundColor: "#0f172a" }}>
    <View style={{ flex: 1, width: "100%", maxWidth: Platform.OS === "web" ? 480 : undefined }}>
    <HomeScreen
      maps={maps}
      userId={session.user.id}
      userEmail={session.user.email || ""}
      onOpen={openMap}
      onSignOut={handleSignOut}
      onDeleteAccount={deleteAccount}
      onMapCreated={async m => {
        // Second step: link the new map to my account. If that fails, undo the first step so nothing half-made is left
        const { error } = await supabase.from("user_maps").insert({ user_id: session.user.id, map_id: m.id });
        if (error) { await supabase.from("maps").delete().eq("id", m.id); return false; }
        setMaps(ms => [...ms, m]);
        return true;
      }}
      onRemove={id => setMaps(ms => ms.filter(m => m.id !== id))}
      onLeave={leaveMap}
      onMapJoined={joinByCode}
      myName={myName(session)}
    />
    </View>
    </View>
    {/* Asked once, for accounts made before names existed */}
    <Modal visible={!!namePrompt} transparent animationType="fade" onRequestClose={() => { namePrompt?.resolve(null); setNamePrompt(null); }}>
      <View style={{ flex: 1, backgroundColor: "rgba(15,23,42,0.6)", justifyContent: "center", padding: 24 }}>
        <View style={{ backgroundColor: "white", borderRadius: 16, padding: 20, width: "100%", maxWidth: 420, alignSelf: "center" }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a" }}>What's your name?</Text>
          <Text style={{ fontSize: 13, color: "#64748b", marginTop: 4, marginBottom: 12 }}>Friends will see it on the maps you share, so they know who recommended what.</Text>
          <TextInput style={styles.formInput} value={nameDraft} onChangeText={setNameDraft} placeholder="Your name" placeholderTextColor="#94a3b8"
            autoCapitalize="words" autoCorrect={false} maxLength={40} autoFocus
            onSubmitEditing={() => { if (nameDraft.trim()) { namePrompt?.resolve(nameDraft.trim()); setNamePrompt(null); setNameDraft(""); } }} />
          <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
            <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center" }]} onPress={() => { namePrompt?.resolve(null); setNamePrompt(null); setNameDraft(""); }}>
              <Text style={{ color: "#64748b", fontWeight: "700" }}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btnPrimary, { flex: 1, alignItems: "center", opacity: nameDraft.trim() ? 1 : 0.5 }]}
              onPress={() => { if (nameDraft.trim()) { namePrompt?.resolve(nameDraft.trim()); setNamePrompt(null); setNameDraft(""); } }}>
              <Text style={{ color: "white", fontWeight: "700" }}>Continue</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
    </SafeAreaProvider>
  );
}

// ─── Leave a map ──────────────────────────────────────────────────────────────

function LeaveDialog({ map, myName: name, onCancel, onLeave, removing }: {
  map: MapList | null; myName: string; onCancel: () => void; onLeave: (removeRecommendations: boolean) => void;
  removing?: string; // set when the owner removes this member, instead of the person leaving
}) {
  const who = removing ?? name;
  const mine = map && who ? map.places.filter(p => normalizeText(p.recommender) === normalizeText(who)) : [];
  const listed = mine.slice(0, 3).map(p => p.name).join(", ") + (mine.length > 3 ? ` and ${mine.length - 3} more` : "");
  return (
    <Modal visible={!!map} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: "rgba(15,23,42,0.6)", justifyContent: "center", padding: 24 }}>
        <View style={{ backgroundColor: "white", borderRadius: 16, padding: 20, width: "100%", maxWidth: 420, alignSelf: "center" }}>
          <Text style={{ fontSize: 18, fontWeight: "700", color: "#0f172a" }}>{removing ? `Remove ${removing} from this map?` : `Leave "${map?.name}"?`}</Text>
          <Text style={{ fontSize: 13, color: "#64748b", marginTop: 6, lineHeight: 19 }}>
            {removing
              ? `${removing} will lose access to this map and their name tag will be removed. If they still have the code, they could rejoin.`
              : "You'll stop seeing this map and your name tag will be removed. You can rejoin anytime with the code."}
          </Text>
          {mine.length > 0 && (
            <Text style={{ fontSize: 13, color: "#0f172a", marginTop: 10, lineHeight: 19 }}>
              {removing ? `${removing} recommended` : "You recommended"} {mine.length} place{mine.length !== 1 ? "s" : ""} here: {listed}.
            </Text>
          )}
          <View style={{ gap: 8, marginTop: 16 }}>
            {mine.length > 0 ? (
              <>
                <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center" }]} onPress={() => onLeave(false)}>
                  <Text style={{ color: "white", fontWeight: "700" }}>{removing ? "Remove and keep their recommendations" : "Leave and keep my recommendations"}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={{ alignItems: "center", backgroundColor: "#fef2f2", borderWidth: 1.5, borderColor: "#fecaca", borderRadius: 10, paddingVertical: 12 }} onPress={() => onLeave(true)}>
                  <Text style={{ color: "#ef4444", fontWeight: "700" }}>{removing ? `Remove ${removing} and their recommendations (${mine.length})` : `Leave and remove them (${mine.length})`}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity style={{ alignItems: "center", backgroundColor: "#fef2f2", borderWidth: 1.5, borderColor: "#fecaca", borderRadius: 10, paddingVertical: 12 }} onPress={() => onLeave(false)}>
                <Text style={{ color: "#ef4444", fontWeight: "700" }}>{removing ? `Remove ${removing}` : "Leave map"}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={{ alignItems: "center", paddingVertical: 10 }} onPress={onCancel}>
              <Text style={{ color: "#64748b", fontWeight: "700" }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ─── Home Screen ──────────────────────────────────────────────────────────────

function HomeScreen({ maps, userId, userEmail, onOpen, onSignOut, onDeleteAccount, onMapCreated, onMapJoined, onRemove, onLeave, myName: ownName }: {
  onDeleteAccount: (removeRecommendations: boolean) => Promise<boolean>;
  maps: MapList[];
  userId: string;
  userEmail: string;
  onOpen: (m: MapList) => void;
  onSignOut: () => void;
  onMapCreated: (m: MapList) => Promise<boolean>;
  onMapJoined: (code: string) => Promise<boolean | "cancelled">;
  myName?: string;
  onRemove: (id: string) => void;
  onLeave: (id: string, removeRecommendations: boolean) => Promise<boolean>;
}) {
  const [accountOpen, setAccountOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState("");
  const [saving, setSaving] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [customEmoji, setCustomEmoji] = useState(false);

  const [cName, setCName] = useState("");
  const [cEmoji, setCEmoji] = useState("🍜");
  const [cCategory, setCCategory] = useState("Restaurants");
  const [cCustomCat, setCCustomCat] = useState("");
  const [cMemberName, setCMemberName] = useState("");
  const [cMembers, setCMembers] = useState<string[]>([]);
  const [leaveTarget, setLeaveTarget] = useState<MapList | null>(null);

  const myMapsCount = maps.filter(m => m.owner_id === userId).length;

  async function handleCreate() {
    if (!cName.trim()) { Platform.OS === "web" ? window.alert("Please enter a map name") : Alert.alert("Please enter a map name"); return; }
    if (myMapsCount >= 10) { Platform.OS === "web" ? window.alert("Map limit reached. You can have a maximum of 10 maps. Delete one to create a new one.") : Alert.alert("Map limit reached", "You can have a maximum of 10 maps. Delete one to create a new one."); return; }
    setSaving(true);
    const newMap = {
      id: Date.now().toString(),
      name: cName.trim(),
      emoji: cEmoji,
      category: cCategory === "Custom…" ? cCustomCat.trim() || "Places" : cCategory,
      code: generateCode(),
      // The creator is a member too (by the name they chose), plus any names typed in
      members: Array.from(new Set([...(ownName ? [ownName] : []), ...cMembers].map(n => n.trim()).filter(Boolean)))
        .filter((n, i, all) => all.findIndex(x => x.toLowerCase() === n.toLowerCase()) === i),
      created_at: Date.now(),
      owner_id: userId,
    };
    const { error } = await supabase.from("maps").insert(newMap);
    if (error) { Platform.OS === "web" ? window.alert("Error creating map: " + error.message) : Alert.alert("Error creating map", error.message); setSaving(false); return; }
    if (!(await onMapCreated({ ...newMap, places: [] }))) {
      Platform.OS === "web" ? window.alert("Couldn't create the map. Please try again.") : Alert.alert("Couldn't create the map", "Please try again.");
      setSaving(false); return;
    }
    setCreateOpen(false);
    setCName(""); setCEmoji("🍜"); setCCategory("Restaurants");
    setCCustomCat(""); setCMembers([]); setCMemberName("");
    setCustomEmoji(false);
    setSaving(false);
  }

  async function handleJoin() {
    const success = await onMapJoined(joinCode);
    if (success === "cancelled") return;
    if (!success) setJoinError("No map found with that code. Check with your friend!");
    else { setJoinOpen(false); setJoinCode(""); setJoinError(""); }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={{ backgroundColor: "#0f172a", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Image source={LOGO} style={{ width: 28, height: 28, borderRadius: 6 }} />
          <Text style={styles.logo}><Text style={{ color: "#60a5fa" }}>SpotJar</Text></Text>
        </View>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <TouchableOpacity onPress={() => setAccountOpen(true)} accessibilityLabel="Your account" testID="account-button"
              style={{ flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 110 }}>
              <Icon source={PERSON_ICON} size={18} color="#94a3b8" />
              <Text style={{ color: "#94a3b8", fontSize: 12 }} numberOfLines={1}>{ownName || userEmail.split("@")[0]}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.btnPrimary} onPress={() => setCreateOpen(true)}>
              <Text style={{ color: "white", fontWeight: "700", fontSize: 13 }}>+ New Map</Text>
            </TouchableOpacity>
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
          <TouchableOpacity
            style={[styles.btnGhost, { flex: 1, alignItems: "center", borderColor: editMode ? "#60a5fa" : "rgba(255,255,255,0.25)" }]}
            onPress={() => setEditMode(e => !e)}>
            <Text style={{ color: editMode ? "#60a5fa" : "white", fontWeight: "700", fontSize: 13 }}>{editMode ? "✓ Done" : "✏️ Edit"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btnGhost, { flex: 1, alignItems: "center" }]} onPress={() => setJoinOpen(true)}>
            <Text style={{ color: "white", fontWeight: "700", fontSize: 13 }}>🔗 Join a Map</Text>
          </TouchableOpacity>
        </View>
        {myMapsCount >= 8 && (
          <Text style={{ color: "#f59e0b", fontSize: 11, marginTop: 6, textAlign: "center" }}>
            {10 - myMapsCount} map{10 - myMapsCount !== 1 ? "s" : ""} remaining on your plan
          </Text>
        )}
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        {maps.length === 0 && (
          <View style={{ alignItems: "center", paddingTop: 64, paddingHorizontal: 12 }}>
            <Image source={LOGO} style={{ width: 72, height: 72, marginBottom: 14, borderRadius: 18 }} />
            <Text style={{ color: "white", fontSize: 20, fontWeight: "700", marginBottom: 8 }}>Your jar is empty… for now! 🫙</Text>
            <Text style={{ color: "#94a3b8", textAlign: "center", lineHeight: 20, marginBottom: 24 }}>Start a map for your favourite restaurants, cafés, salons or parks. Or hop into a friend's map with the code they sent you.</Text>
            <TouchableOpacity onPress={() => setCreateOpen(true)} style={{ backgroundColor: "#2563eb", borderRadius: 12, paddingVertical: 14, alignSelf: "stretch", alignItems: "center", marginBottom: 10 }}>
              <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>+ Create a map</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setJoinOpen(true)} style={{ borderColor: "#334155", borderWidth: 1, borderRadius: 12, paddingVertical: 14, alignSelf: "stretch", alignItems: "center" }}>
              <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>🔗 Join with a code</Text>
            </TouchableOpacity>
          </View>
        )}
        {maps.map(m => (
          <TouchableOpacity key={m.id} style={[styles.mapCard, editMode && { opacity: 0.95 }]} onPress={() => !editMode && onOpen(m)}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <View style={styles.mapEmoji}>
                <Text style={{ fontSize: 28 }}>{m.emoji}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: "#0f172a", fontSize: 17, fontWeight: "700", marginBottom: 2 }}>{m.name}</Text>
                <Text style={{ color: "#64748b", fontSize: 13 }}>{m.category} · {m.places.length} place{m.places.length !== 1 ? "s" : ""}</Text>
                <Text style={{ color: "#94a3b8", fontSize: 11, marginTop: 4 }}>
                  👥 {m.members.length > 0 ? m.members.slice(0,3).join(", ") + (m.members.length > 3 ? ` +${m.members.length - 3}` : "") : "Just you"}
                </Text>
              </View>
              <Text style={{ color: "#94a3b8", fontSize: 20 }}>›</Text>
              {editMode && (
                <TouchableOpacity
                  onPress={() => {
                    if (m.owner_id === userId) {
                      const msg = "You own this map, so you can't leave it. To remove it, open the map and use Delete this map in ⚙️ Map Settings.";
                      Platform.OS === "web" ? window.alert(msg) : Alert.alert("This is your map", msg);
                    } else {
                      setLeaveTarget(m);
                    }
                  }}
                  style={{ backgroundColor: "#fef2f2", borderRadius: 8, padding: 6, marginLeft: 4 }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={{ fontSize: 18 }}>🗑️</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity style={[styles.codeTag, { flexDirection: "row", alignItems: "center", gap: 6 }]} onPress={() => shareInvite(m)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} accessibilityLabel={`Share an invite link to ${m.name}`}>
              <Text style={{ color: "#2563eb", fontSize: 11, fontWeight: "700", letterSpacing: 1 }}>CODE: {m.code}</Text>
              <Icon source={SHARE_ICON} size={14} color="#2563eb" />
            </TouchableOpacity>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* CREATE MODAL */}
      <LeaveDialog map={leaveTarget} myName={ownName || ""} onCancel={() => setLeaveTarget(null)}
        onLeave={async remove => { if (leaveTarget && await onLeave(leaveTarget.id, remove)) setLeaveTarget(null); }} />

      <Modal visible={createOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <View style={styles.modalContainer}>
          <View style={styles.modalInner}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>✨ New Map</Text>
              <TouchableOpacity onPress={() => setCreateOpen(false)}>
                <Text style={{ fontSize: 22, color: "#94a3b8" }}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flex: 1, padding: 20 }} keyboardShouldPersistTaps="handled">
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Map Name</Text>
                <TextInput style={styles.formInput} value={cName} onChangeText={setCName} placeholder="e.g. Vancouver Eats, Hair Salons…" placeholderTextColor="#94a3b8" />
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Icon</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {[...EMOJI_OPTIONS, "Custom…"].map(e => (
                    <TouchableOpacity key={e} onPress={() => { if (e === "Custom…") { setCEmoji(""); setCustomEmoji(true); } else { setCEmoji(e); setCustomEmoji(false); } }}
                      style={{ width: e === "Custom…" ? "auto" : 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: e === "Custom…" ? 12 : 0, backgroundColor: (customEmoji && e === "Custom…") || cEmoji === e ? "#eff6ff" : "#f8fafc", borderWidth: 1.5, borderColor: (customEmoji && e === "Custom…") || cEmoji === e ? "#2563eb" : "#e2e8f0" }}>
                      <Text style={{ fontSize: e === "Custom…" ? 13 : 22, fontWeight: e === "Custom…" ? "700" : "400", color: (customEmoji && e === "Custom…") || cEmoji === e ? "#2563eb" : "#64748b" }}>{e}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {customEmoji && (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 }}>
                    <View style={{ width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "#f8fafc", borderWidth: 1.5, borderColor: "#e2e8f0" }}>
                      <Text style={{ fontSize: 26 }}>{cEmoji || "?"}</Text>
                    </View>
                    <TextInput style={[styles.formInput, { flex: 1 }]} value={cEmoji} onChangeText={t => setCEmoji(t.slice(-2))}
                      placeholder="Tap emoji keyboard…" placeholderTextColor="#94a3b8" autoFocus />
                  </View>
                )}
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Category</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {CATEGORY_PRESETS.map(c => (
                    <TouchableOpacity key={c} style={[styles.chip, cCategory === c && styles.chipActive]} onPress={() => setCCategory(c)}>
                      <Text style={[styles.chipText, cCategory === c && styles.chipTextActive]}>{c}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {cCategory === "Custom…" && (
                  <TextInput style={[styles.formInput, { marginTop: 8 }]} value={cCustomCat} onChangeText={setCCustomCat} placeholder="Type your category…" placeholderTextColor="#94a3b8" />
                )}
              </View>
              <Text style={{ color: "#94a3b8", fontSize: 12, marginBottom: 12 }}>After creating it, share the map's code or invite link. Friends who join appear as members under their own names.</Text>
              <View style={{ flexDirection: "row", gap: 12, marginTop: 8, marginBottom: 40 }}>
                <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center" }]} onPress={() => setCreateOpen(false)}>
                  <Text style={{ color: "#64748b", fontWeight: "700" }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnPrimary, { flex: 2, alignItems: "center" }]} onPress={handleCreate} disabled={saving}>
                  {saving ? <ActivityIndicator color="white" /> : <Text style={{ color: "white", fontWeight: "700" }}>Create Map 🗺️</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
          </View>
          </View>
        </SafeAreaView>
      </Modal>

      {/* JOIN MODAL */}
      <Modal visible={joinOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <View style={styles.modalContainer}>
          <View style={[styles.modalInner, { padding: 20 }]}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>🔗 Join a Map</Text>
            <TouchableOpacity onPress={() => { setJoinOpen(false); setJoinCode(""); setJoinError(""); }}>
              <Text style={{ fontSize: 22, color: "#94a3b8" }}>✕</Text>
            </TouchableOpacity>
          </View>
          <Text style={{ color: "#64748b", marginBottom: 20, lineHeight: 20 }}>
            Ask a friend to share their map code. You'll find it on the map card on their home screen.
          </Text>
          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>Map Code</Text>
            <TextInput
              style={[styles.formInput, { fontSize: 22, fontWeight: "700", letterSpacing: 4, textAlign: "center" }]}
              value={joinCode} onChangeText={t => { setJoinCode(t.toUpperCase()); setJoinError(""); }}
              placeholder="ABC123" placeholderTextColor="#cbd5e1"
              autoCapitalize="characters" autoCorrect={false} maxLength={6}
            />
            {joinError ? <Text style={{ color: "#ef4444", fontSize: 13, marginTop: 6, textAlign: "center" }}>{joinError}</Text> : null}
          </View>
          <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center", paddingVertical: 14, marginTop: 8 }]} onPress={handleJoin}>
            <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>Join Map →</Text>
          </TouchableOpacity>
          </View>
          </View>
        </SafeAreaView>
      </Modal>
      <AccountSheet open={accountOpen} name={ownName} email={userEmail} onClose={() => setAccountOpen(false)}
        onSignOut={() => { setAccountOpen(false); onSignOut(); }} onDeleteAccount={onDeleteAccount} />
    </SafeAreaView>
  );
}

// ─── Map Detail Screen ────────────────────────────────────────────────────────

function MapDetailScreen({ mapList, onUpdate, onBack, onDelete, onLeave, myName: ownName, userId }: {
  mapList: MapList;
  onUpdate: (m: MapList) => void;
  onBack: () => void;
  onDelete: () => void;
  onLeave: (removeRecommendations: boolean) => Promise<boolean>;
  myName: string;
  userId: string;
}) {
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [eName, setEName] = useState(mapList.name);
  const [eEmoji, setEEmoji] = useState(mapList.emoji);
  const [eCategory, setECategory] = useState(mapList.category);
  const [eSaving, setESaving] = useState(false);
  const [tab, setTab] = useState<"map" | "list">("map");
  const [filters, setFilters] = useState({ search: "", recommender: "", price: "", minRating: 0, visit: "" as "" | "been" | "notyet" });
  // My own "Been there" ticks for this map (private to me). null = feature not available yet
  const [visited, setVisited] = useState<Set<string> | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>(loadSort);
  const [addOpen, setAddOpen] = useState(false);
  const [directionsFor, setDirectionsFor] = useState<Place | null>(null);
  const [recOther, setRecOther] = useState(false); // "Someone else…" chosen in Recommended By
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Partial<Place>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Always read the tapped place from the latest data, so edits show on the card straight away
  const selectedPlace = selectedId ? mapList.places.find(p => p.id === selectedId) || null : null;
  const setSelectedPlace = (p: Place | null) => setSelectedId(p ? p.id : null);
  const [pinMode, setPinMode] = useState(false);
  const [saving, setSaving] = useState(false);

  const [geoQuery, setGeoQuery] = useState("");
  const [geoResults, setGeoResults] = useState<GeoResult[]>([]);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoStatus, setGeoStatus] = useState<"idle" | "success" | "noresults">("idle");
  const geoTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapRef = useRef<any>(null);

  const [nameSuggestions, setNameSuggestions] = useState<PlaceSuggestion[]>([]);
  const [nameLoading, setNameLoading] = useState(false);
  const nameTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameAbort = useRef<AbortController | null>(null);
  const [filledNote, setFilledNote] = useState("");
  const locFromSuggestion = useRef(false);
  const autoFilled = useRef<{ area?: string; category?: string }>({}); // values a suggestion filled in (not typed) // the location was filled in by a name suggestion

  useEffect(() => {
    let cancelled = false;
    supabase.from("place_visits").select("place_id").eq("map_id", mapList.id).then(({ data, error }) => {
      if (cancelled) return;
      setVisited(error ? null : new Set((data || []).map((r: any) => r.place_id))); // hidden if the table isn't set up
    });
    return () => { cancelled = true; };
  }, [mapList.id]);

  async function toggleVisited(p: Place) {
    if (!visited) return;
    const was = visited.has(p.id);
    const flip = (on: boolean) => setVisited(v => { const n = new Set(v || []); on ? n.add(p.id) : n.delete(p.id); return n; });
    flip(!was);
    const { error } = was
      ? await supabase.from("place_visits").delete().eq("place_id", p.id).eq("user_id", userId)
      : await supabase.from("place_visits").insert({ place_id: p.id, map_id: mapList.id });
    if (error) {
      flip(was);
      Platform.OS === "web" ? window.alert("Couldn't save that. Please try again.") : Alert.alert("Couldn't save that", "Please try again.");
    }
  }

  // Is the place being added already on this map?
  function findDuplicate(): Place | null {
    if (editing) return null;
    const key = nameKey(form.name);
    if (key.length < 3) return null;
    const hasLoc = typeof form.lat === "number" && typeof form.lng === "number";
    return mapList.places.find(p => {
      const k = nameKey(p.name);
      const pHasLoc = typeof p.lat === "number" && typeof p.lng === "number";
      const dist = hasLoc && pHasLoc ? metersBetween(form.lat as number, form.lng as number, p.lat as number, p.lng as number) : null;
      if (k === key) return dist === null || dist < 300; // same name (a chain's other branch doesn't count)
      return dist !== null && dist < 60 && (k.includes(key) || key.includes(k)); // e.g. "Bao Bei" vs "Bao Bei Brasserie"
    }) || null;
  }
  const duplicate = addOpen ? findDuplicate() : null;

  function openExisting(p: Place) {
    setAddOpen(false); clearNameSuggestions(); setPinMode(false);
    setSelectedPlace(p); setTab("map");
  }

  const [codeSaving, setCodeSaving] = useState(false);
  async function changeCode() {
    const msg = "Make a new code? The old code and old invite links will stop working. Everyone already on the map stays.";
    const go = Platform.OS === "web" ? window.confirm(msg) : await new Promise<boolean>(res =>
      Alert.alert("New code", msg, [{ text: "Cancel", style: "cancel", onPress: () => res(false) }, { text: "Make new code", onPress: () => res(true) }]));
    if (!go) return;
    setCodeSaving(true);
    let error: any = null;
    for (let i = 0; i < 3; i++) { // try again in the rare case the code is already taken
      const code = generateCode();
      ({ error } = await supabase.from("maps").update({ code }).eq("id", mapList.id));
      if (!error) { onUpdate({ ...mapList, code }); break; }
    }
    setCodeSaving(false);
    if (error) Platform.OS === "web" ? window.alert("Couldn't change the code. Please try again.") : Alert.alert("Couldn't change the code", "Please try again.");
  }

  const isOwner = mapList.owner_id === userId;
  const placesCount = mapList.places.length;

  const recommenders = Array.from(new Set([
    ...mapList.members,
    ...mapList.places.map(p => (p.recommender || "").trim()).filter(Boolean),
  ]));
  const filtersOn = !!(filters.search.trim() || filters.recommender || filters.price || filters.minRating || filters.visit);

  // Worked out only when the places, filters, ticks or order change (not on every keystroke)
  const filtered = useMemo(() => mapList.places.filter(p => {
    if (filters.search && !placeMatches(p, filters.search)) return false;
    if (filters.recommender && p.recommender !== filters.recommender) return false;
    if (filters.price && p.price !== filters.price) return false;
    if (filters.minRating && (p.rating || 0) < filters.minRating) return false;
    if (visited && filters.visit === "been" && !visited.has(p.id)) return false;
    if (visited && filters.visit === "notyet" && visited.has(p.id)) return false;
    return true;
  }), [mapList.places, filters, visited]);
  const sortedList = useMemo(() => sortPlaces(filtered, sortBy), [filtered, sortBy]);
  const mapPins = useMemo(() => visited ? filtered.map(p => ({ ...p, visited: visited.has(p.id) })) : filtered, [filtered, visited]);

  function searchLocation(query: string) {
    setGeoQuery(query); setGeoResults([]); setGeoStatus("idle");
    if (geoTimeout.current) clearTimeout(geoTimeout.current);
    if (!query.trim()) return;
    geoTimeout.current = setTimeout(async () => {
      setGeoLoading(true);
      try {
        // Search near the places already in this map first, then anywhere else
        const q = encodeURIComponent(query.trim());
        const base = `https://nominatim.openstreetmap.org/search?q=${q}&format=jsonv2&addressdetails=1&limit=5`;
        // No custom headers: iPhones would then block the request (browsers identify the site to OpenStreetMap themselves)
        const pts = mapList.places.filter(p => typeof p.lat === "number" && typeof p.lng === "number");
        let nearby: GeoResult[] = [];
        if (pts.length > 0) {
          const lats = pts.map(p => p.lat as number), lngs = pts.map(p => p.lng as number);
          const pad = 0.25; // roughly 25 km around the map's places
          const box = `${Math.min(...lngs) - pad},${Math.max(...lats) + pad},${Math.max(...lngs) + pad},${Math.min(...lats) - pad}`;
          try { nearby = await (await fetch(`${base}&viewbox=${box}&bounded=1`)).json(); } catch {}
        }
        if (nearby.length > 0) setGeoResults(nearby.slice(0, 5)); // show nearby results straight away
        let elsewhere: GeoResult[] = [];
        if (nearby.length < 5) {
          try {
            if (pts.length > 0) await new Promise(r => setTimeout(r, 1100)); // OpenStreetMap asks for at most one search per second
            elsewhere = await (await fetch(base)).json();
          } catch {}
        }
        const raw: GeoResult[] = [...nearby, ...elsewhere];
        const seen = new Set<string>();
        const data = raw.filter(r => { const k = r.display_name; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
        setGeoResults(data);
        setGeoStatus(data.length === 0 ? "noresults" : "idle");
      } catch { setGeoStatus("noresults"); }
      finally { setGeoLoading(false); }
    }, 600);
  }

  function clearNameSuggestions() {
    if (nameTimeout.current) clearTimeout(nameTimeout.current);
    nameAbort.current?.abort();
    setNameSuggestions([]); setNameLoading(false);
  }

  // Typing a name (when adding) suggests matching places nearby
  function onNameChange(text: string) {
    setForm(f => ({ ...f, name: text }));
    setFilledNote("");
    if (editing) return;
    if (nameTimeout.current) clearTimeout(nameTimeout.current);
    nameAbort.current?.abort();
    if (text.trim().length < 3) { setNameSuggestions([]); setNameLoading(false); return; }
    nameTimeout.current = setTimeout(async () => {
      // Search near the pin if one is set, otherwise near this map's places
      const pts = mapList.places.filter(p => typeof p.lat === "number" && typeof p.lng === "number");
      const near = typeof form.lat === "number" && typeof form.lng === "number" ? { lat: form.lat, lng: form.lng }
        : pts.length ? { lat: pts.reduce((s, p) => s + (p.lat as number), 0) / pts.length, lng: pts.reduce((s, p) => s + (p.lng as number), 0) / pts.length }
        : null;
      const ctrl = new AbortController(); nameAbort.current = ctrl;
      setNameLoading(true);
      try {
        const results = await fetchPlaceSuggestions(text.trim(), near, ctrl.signal);
        if (!ctrl.signal.aborted) setNameSuggestions(results);
      } catch { if (!ctrl.signal.aborted) setNameSuggestions([]); }
      finally { if (!ctrl.signal.aborted) setNameLoading(false); }
    }, 450);
  }

  // Fill in the form from a suggestion, without overwriting anything already typed
  function pickNameSuggestion(s: PlaceSuggestion) {
    const label = s.kind ? KIND_LABELS[s.kind] : undefined;
    const skipLabel = mapList.category === "Restaurants" && s.kind === "restaurant"; // "Restaurant" isn't a cuisine
    const hadLocation = typeof form.lat === "number" && typeof form.lng === "number" && !locFromSuggestion.current;
    // A field counts as typed by the person if it has text that a suggestion didn't put there
    const typed = (v: string | undefined, auto: string | undefined) => !!v?.trim() && v !== auto;
    const area = typed(form.area, autoFilled.current.area) ? form.area : (s.area || s.city || "");
    const category = typed(form.category, autoFilled.current.category) ? form.category : (label && !skipLabel ? label : "");
    autoFilled.current = {
      area: typed(form.area, autoFilled.current.area) ? undefined : area,
      category: typed(form.category, autoFilled.current.category) ? undefined : category,
    };
    setForm(f => ({ ...f, name: s.name, area, category, ...(hadLocation ? {} : { lat: s.lat, lng: s.lng }) }));
    setFilledNote(hadLocation ? "Details filled in. Your pin stays where you put it." : "📍 Location and details filled in. You can change anything.");
    if (!hadLocation) { locFromSuggestion.current = true; setGeoQuery([s.name, s.street].filter(Boolean).join(", ")); setGeoResults([]); setGeoStatus("success"); }
    clearNameSuggestions();
  }

  function pickGeoResult(r: GeoResult) {
    locFromSuggestion.current = false;
    setForm(f => ({ ...f, lat: parseFloat(r.lat), lng: parseFloat(r.lon) }));
    setGeoQuery(geoTitle(r));
    setGeoResults([]); setGeoStatus("success");
  }

  function handleMapLongPress(e: LongPressEvent) {
    const { latitude, longitude } = e.nativeEvent.coordinate;
    locFromSuggestion.current = false;
    setForm(f => ({ ...f, lat: latitude, lng: longitude }));
    setGeoStatus("success"); setGeoQuery(""); setGeoResults([]);
    setPinMode(false); setAddOpen(true);
  }

  function openAdd(p?: Place) {
    setEditing(p ? p.id : null);
    setForm(p ? { ...p } : { rating: 0 });
    setRecOther(!!p?.recommender && !mapList.members.includes(p.recommender) && p.recommender !== ownName);
    setGeoQuery(""); setGeoResults([]);
    setGeoStatus(p?.lat ? "success" : "idle");
    locFromSuggestion.current = false; autoFilled.current = {}; clearNameSuggestions(); setFilledNote("");
    setPinMode(false); setAddOpen(true);
  }

  async function savePlace() {
    if (!form.name?.trim()) { Platform.OS === "web" ? window.alert("Name required") : Alert.alert("Name required"); return; }
    if (!editing && placesCount >= 200) { Platform.OS === "web" ? window.alert("Place limit reached. This map has reached the maximum of 200 places.") : Alert.alert("Place limit reached", "This map has reached the maximum of 200 places."); return; }
    setSaving(true);
    try {
      if (editing) {
        const { error } = await supabase.from("places").update(form).eq("id", editing);
        if (error) throw error;
        onUpdate({ ...mapList, places: mapList.places.map(p => p.id === editing ? { ...p, ...form } : p) });
      } else {
        const newPlace = { ...form, id: Date.now().toString(), map_id: mapList.id } as Place;
        const { error } = await supabase.from("places").insert(newPlace);
        if (error) throw error;
        onUpdate({ ...mapList, places: [...mapList.places, newPlace] });
      }
      setAddOpen(false);
    } catch (e: any) {
      Platform.OS === "web" ? window.alert("Error saving: " + e.message) : Alert.alert("Error saving", e.message);
    } finally { setSaving(false); }
  }

  async function deletePlace(id: string) {
    const ask = "Remove this place?";
    const go = Platform.OS === "web" ? window.confirm(ask) : await new Promise<boolean>(res =>
      Alert.alert(ask, "", [{ text: "Cancel", style: "cancel", onPress: () => res(false) }, { text: "Remove", style: "destructive", onPress: () => res(true) }]));
    if (!go) return;
    const { error } = await supabase.from("places").delete().eq("id", id);
    if (error) {
      Platform.OS === "web" ? window.alert("Couldn't remove the place. Please try again.") : Alert.alert("Couldn't remove the place", "Please try again.");
      return;
    }
    onUpdate({ ...mapList, places: mapList.places.filter(p => p.id !== id) });
  }

  // The owner removes a member: the database removes their access and name tag (and optionally their recommendations)
  async function removeMember(name: string, removeRecommendations: boolean): Promise<boolean> {
    const { error } = await supabase.rpc("remove_member", { p_map_id: mapList.id, p_name: name, p_remove_recommendations: removeRecommendations });
    if (error) {
      Platform.OS === "web" ? window.alert("Couldn't remove " + name + ": " + error.message) : Alert.alert("Couldn't remove " + name, error.message);
      return false;
    }
    onUpdate({
      ...mapList,
      members: mapList.members.filter(m => normalizeText(m) !== normalizeText(name)),
      places: removeRecommendations ? mapList.places.filter(p => normalizeText(p.recommender) !== normalizeText(name)) : mapList.places,
    });
    return true;
  }

  // The owner renames the map or changes its icon / category
  async function saveDetails() {
    const name = eName.trim();
    if (!name) { Platform.OS === "web" ? window.alert("The map needs a name") : Alert.alert("The map needs a name"); return; }
    const updates = { name: name.slice(0, 100), emoji: (eEmoji || mapList.emoji).slice(0, 16), category: (eCategory.trim() || mapList.category).slice(0, 100) };
    setESaving(true);
    const { error } = await supabase.from("maps").update(updates).eq("id", mapList.id);
    setESaving(false);
    if (error) { Platform.OS === "web" ? window.alert("Couldn't save: " + error.message) : Alert.alert("Couldn't save", error.message); return; }
    onUpdate({ ...mapList, ...updates });
    setSettingsOpen(false);
  }

  async function updateMembers(members: string[]) {
    await supabase.from("maps").update({ members }).eq("id", mapList.id);
    onUpdate({ ...mapList, members });
  }

  function focusOn(p: Place) {
    setSelectedPlace(p); setTab("map");
    if (p.lat && p.lng && mapRef.current) {
      mapRef.current.animateToRegion({ latitude: p.lat, longitude: p.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 600);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
          <TouchableOpacity onPress={onBack}>
            <Text style={{ color: "#60a5fa", fontSize: 17, fontWeight: "700" }}>‹ Back</Text>
          </TouchableOpacity>
          <Text style={{ color: "white", fontSize: 16, fontWeight: "700" }} numberOfLines={1}>
            {mapList.emoji} {mapList.name}
          </Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TouchableOpacity style={styles.btnGhost} onPress={() => { setEName(mapList.name); setEEmoji(mapList.emoji); setECategory(mapList.category); setSettingsOpen(true); }}>
            <Text style={{ color: "white", fontSize: 13 }}>⚙️</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btnPrimary, placesCount >= 200 && { opacity: 0.5 }]} onPress={() => openAdd()}>
            <Text style={{ color: "white", fontWeight: "700", fontSize: 13 }}>+ Add</Text>
          </TouchableOpacity>
        </View>
      </View>

      {placesCount >= 180 && (
        <View style={{ backgroundColor: "#1e293b", paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={{ color: "#f59e0b", fontSize: 11, textAlign: "center" }}>
            {200 - placesCount} place{200 - placesCount !== 1 ? "s" : ""} remaining in this map
          </Text>
        </View>
      )}

      <View style={styles.tabs}>
        {(["map","list"] as const).map(t => (
          <TouchableOpacity key={t} style={[styles.tab, tab === t && styles.tabActive]} onPress={() => setTab(t)}>
            <Text style={[styles.tabText, tab === t && styles.tabTextActive]}>
              {t === "map" ? "🗺 Map" : `📋 List (${filtered.length})`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === "map" && (
        <View style={{ flex: 1, position: "relative" }}>
          <View style={Platform.OS === "web"
            ? { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }
            : { flex: 1 }}>
            <SpotMap
              mapRef={mapRef}
              places={mapPins}
              pinMode={pinMode}
              onLongPress={handleMapLongPress}
              onMarkerPress={setSelectedPlace}
              getPinColor={getPinColor}
            />
          </View>

          {/* Bottom info panel: shows when a marker is tapped */}
          {selectedPlace && (
            <View style={styles.infoPanel}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={{ fontWeight: "700", fontSize: 16, color: "#0f172a", marginBottom: 4 }}>{selectedPlace.name}</Text>
                  <Text style={{ fontSize: 13, color: "#64748b", marginBottom: 2 }}>{[selectedPlace.category, selectedPlace.price, selectedPlace.area].filter(Boolean).join(" · ")}</Text>
                  {selectedPlace.dish ? <Text style={{ fontSize: 13, color: "#64748b", marginBottom: 2 }}>✨ {selectedPlace.dish}</Text> : null}
                  {selectedPlace.notes ? <Text style={{ fontSize: 12, fontStyle: "italic", color: "#94a3b8", marginBottom: 6 }}>"{selectedPlace.notes}"</Text> : null}
                  {selectedPlace.recommender?.trim() ? <Text style={{ fontSize: 12, color: "#2563eb", fontWeight: "700" }}>via {selectedPlace.recommender}</Text> : null}
                  {visited && <BeenThereToggle on={visited.has(selectedPlace.id)} onPress={() => toggleVisited(selectedPlace)} style={{ marginTop: 8 }} />}
                </View>
                <TouchableOpacity onPress={() => setSelectedPlace(null)}>
                  <Text style={{ fontSize: 20, color: "#94a3b8" }}>✕</Text>
                </TouchableOpacity>
              </View>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center", paddingHorizontal: 4 }]} onPress={() => openAdd(selectedPlace)}>
                  <Text style={{ color: "#64748b", fontWeight: "700", fontSize: 13 }}>✏️ Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnPrimary, { flex: 1.3, alignItems: "center", paddingHorizontal: 4 }]} onPress={() => setDirectionsFor(selectedPlace)}>
                  <Text style={{ color: "white", fontWeight: "700", fontSize: 13 }}>🧭 Directions</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center", paddingHorizontal: 4 }]} onPress={() => { setTab("list"); }}>
                  <Text style={{ color: "#64748b", fontWeight: "700", fontSize: 13 }}>📋 List</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      )}

      {tab === "list" && (
        <View style={{ flex: 1, backgroundColor: "#f8fafc" }}>
          <View style={styles.filterBar}>
            <TextInput style={styles.searchInput} placeholder="Search…" value={filters.search} onChangeText={t => setFilters(f => ({ ...f, search: t }))} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
              {visited && <>
                {([["notyet", "Not been yet"], ["been", "✓ Been there"]] as const).map(([v, l]) => (
                  <TouchableOpacity key={v} style={[styles.chip, filters.visit === v && styles.chipActive]}
                    onPress={() => setFilters(f => ({ ...f, visit: f.visit === v ? "" : v }))}>
                    <Text style={[styles.chipText, filters.visit === v && styles.chipTextActive]}>{l}</Text>
                  </TouchableOpacity>
                ))}
                <View style={{ width: 1, backgroundColor: "#e2e8f0", marginHorizontal: 8 }} />
              </>}
              <TouchableOpacity style={[styles.chip, !filters.recommender && styles.chipActive]} onPress={() => setFilters(f => ({ ...f, recommender: "" }))}>
                <Text style={[styles.chipText, !filters.recommender && styles.chipTextActive]}>All</Text>
              </TouchableOpacity>
              {recommenders.map(m => (
                <TouchableOpacity key={m} style={[styles.chip, filters.recommender === m && styles.chipActive]}
                  onPress={() => setFilters(f => ({ ...f, recommender: filters.recommender === m ? "" : m }))}>
                  <Text style={[styles.chipText, filters.recommender === m && styles.chipTextActive]}>{m}</Text>
                </TouchableOpacity>
              ))}
              <View style={{ width: 1, backgroundColor: "#e2e8f0", marginHorizontal: 8 }} />
              {["$","$$","$$$","$$$$"].map(p => (
                <TouchableOpacity key={p} style={[styles.chip, filters.price === p && styles.chipActive]}
                  onPress={() => setFilters(f => ({ ...f, price: filters.price === p ? "" : p }))}>
                  <Text style={[styles.chipText, filters.price === p && styles.chipTextActive]}>{p}</Text>
                </TouchableOpacity>
              ))}
              <View style={{ width: 1, backgroundColor: "#e2e8f0", marginHorizontal: 8 }} />
              {[{l:"3+⭐",v:3},{l:"4+⭐",v:4},{l:"5⭐",v:5}].map(({l,v}) => (
                <TouchableOpacity key={v} style={[styles.chip, filters.minRating === v && styles.chipActive]}
                  onPress={() => setFilters(f => ({ ...f, minRating: filters.minRating === v ? 0 : v }))}>
                  <Text style={[styles.chipText, filters.minRating === v && styles.chipTextActive]}>{l}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {mapList.places.length > 1 && (
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
                <Text style={{ color: "#94a3b8", fontSize: 12 }}>
                  {filtered.length === mapList.places.length ? `${filtered.length} places` : `${filtered.length} of ${mapList.places.length} places`}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }} accessibilityRole="radiogroup" accessibilityLabel="Sort by">
                  {(Object.keys(SORT_LABELS) as SortBy[]).map(k => (
                    <TouchableOpacity key={k} onPress={() => { setSortBy(k); saveSort(k); }} accessibilityRole="radio" accessibilityState={{ selected: sortBy === k }} aria-checked={sortBy === k}
                      style={{ paddingVertical: 3, paddingHorizontal: 8, borderRadius: 8, backgroundColor: sortBy === k ? "#eff6ff" : "transparent" }}>
                      <Text style={{ fontSize: 12, fontWeight: "700", color: sortBy === k ? "#1d4ed8" : "#94a3b8" }}>{SORT_LABELS[k]}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
          </View>
          <FlatList data={sortedList} keyExtractor={p => p.id} contentContainerStyle={{ padding: 12, gap: 10 }}
            ListEmptyComponent={
              mapList.places.length > 0 && filtersOn ? (
                <View style={{ alignItems: "center", padding: 40 }}>
                  <Text style={{ fontSize: 36 }}>🔍</Text>
                  <Text style={{ color: "#64748b", marginTop: 8, fontWeight: "600" }}>No places match your search</Text>
                  <TouchableOpacity onPress={() => setFilters({ search: "", recommender: "", price: "", minRating: 0, visit: "" })} style={{ marginTop: 12, borderWidth: 1, borderColor: "#cbd5e1", borderRadius: 10, paddingVertical: 8, paddingHorizontal: 16 }}>
                    <Text style={{ color: "#2563eb", fontWeight: "700" }}>Clear filters</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ alignItems: "center", padding: 40 }}><Text style={{ fontSize: 40 }}>{mapList.emoji}</Text><Text style={{ color: "#94a3b8", marginTop: 8 }}>No places yet. Add one!</Text></View>
              )
            }
            renderItem={({ item: p }) => (
              <TouchableOpacity style={[styles.card, selectedPlace?.id === p.id && styles.cardSelected]} onPress={() => focusOn(p)}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                  <Text style={styles.cardName} numberOfLines={1}>{p.name}</Text>
                  <View style={{ flexDirection: "row", gap: 4 }}>
                    <TouchableOpacity onPress={() => setDirectionsFor(p)} accessibilityLabel={`Directions to ${p.name}`}><Text style={{ fontSize: 16 }}>🧭</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => openAdd(p)} accessibilityLabel={`Edit ${p.name}`}><Text style={{ fontSize: 16 }}>✏️</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => deletePlace(p.id)} accessibilityLabel={`Remove ${p.name}`}><Text style={{ fontSize: 16 }}>🗑️</Text></TouchableOpacity>
                  </View>
                </View>
                <Stars rating={p.rating || 0} />
                <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 6 }}>
                  {p.category && <Badge color="#eff6ff" textColor="#1d4ed8">{p.category}</Badge>}
                  {p.price && <Badge color="#f0fdf4" textColor="#15803d">{p.price}</Badge>}
                  {p.vibe && <Badge color="#faf5ff" textColor="#7c3aed">{p.vibe}</Badge>}
                  {p.area && <Badge color="#f0f9ff" textColor="#0369a1">📍 {p.area}</Badge>}
                </View>
                {p.notes && <Text style={styles.cardNotes} numberOfLines={2}>"{p.notes}"</Text>}
                <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
                  {p.recommender?.trim() ? <Text style={styles.cardRecommender}>via <Text style={{ color: "#2563eb" }}>{p.recommender}</Text></Text> : <View />}
                  {p.dish && <Text style={styles.cardDish}>✨ {p.dish}</Text>}
                </View>
                {visited && <BeenThereToggle on={visited.has(p.id)} onPress={() => toggleVisited(p)} style={{ marginTop: 8, alignSelf: "flex-start" }} />}
              </TouchableOpacity>
            )}
          />
        </View>
      )}

      {/* ADD/EDIT MODAL */}
      <LeaveDialog map={leaveOpen ? mapList : null} myName={ownName} onCancel={() => setLeaveOpen(false)}
        onLeave={async remove => { const ok = await onLeave(remove); if (ok) setLeaveOpen(false); }} />
      <LeaveDialog map={removeTarget ? mapList : null} myName={ownName} removing={removeTarget || undefined} onCancel={() => setRemoveTarget(null)}
        onLeave={async remove => { if (removeTarget && await removeMember(removeTarget, remove)) setRemoveTarget(null); }} />

      {/* Directions: pick an app (last choice first) */}
      <Modal visible={!!directionsFor} transparent animationType="fade" onRequestClose={() => setDirectionsFor(null)}>
        <TouchableOpacity activeOpacity={1} onPress={() => setDirectionsFor(null)} style={{ flex: 1, backgroundColor: "rgba(15,23,42,0.5)", justifyContent: "flex-end" }}>
          <TouchableOpacity activeOpacity={1} style={{ backgroundColor: "white", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 }}>
            <Text style={{ fontSize: 17, fontWeight: "700", color: "#0f172a" }}>🧭 Directions to {directionsFor?.name}</Text>
            <Text style={{ fontSize: 13, color: "#64748b", marginTop: 4, marginBottom: 14 }}>Open in…</Text>
            {directionsFor && navAppsInOrder().map(app => (
              <TouchableOpacity key={app} onPress={() => { rememberNavApp(app); openExternal(navUrl(app, directionsFor)); setDirectionsFor(null); }}
                style={{ borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, marginBottom: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: "#0f172a" }}>{NAV_LABELS[app]}</Text>
                <Text style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>{NAV_HINTS[app]}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setDirectionsFor(null)} style={{ alignItems: "center", paddingVertical: 10, marginTop: 4 }}>
              <Text style={{ color: "#64748b", fontWeight: "700", fontSize: 15 }}>Cancel</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal visible={addOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <View style={styles.modalContainer}>
          <View style={styles.modalInner}>
          <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{editing ? "✏️ Edit" : `✨ Add to ${mapList.name}`}</Text>
              <TouchableOpacity onPress={() => setAddOpen(false)}>
                <Text style={{ fontSize: 22, color: "#94a3b8" }}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ flex: 1, padding: 20 }} keyboardShouldPersistTaps="handled">
              <View style={[styles.formGroup, { zIndex: 10 }]}>
                <Text style={styles.formLabel}>Name *</Text>
                <View>
                  <TextInput style={styles.formInput} value={form.name || ""} onChangeText={onNameChange}
                    placeholder={editing ? "e.g. Bao Bei, Great Clips…" : "Start typing, e.g. Bao Bei…"} placeholderTextColor="#94a3b8"
                    autoCorrect={false} maxLength={100} testID="place-name" />
                  {nameLoading && <ActivityIndicator size="small" color="#2563eb" style={{ position: "absolute", right: 12, top: 12 }} />}
                </View>
                {!!filledNote && !duplicate && <Text style={{ color: "#15803d", fontSize: 12, fontWeight: "600", marginTop: 6 }}>{filledNote}</Text>}
                {duplicate && (
                  <View testID="duplicate-notice" style={{ marginTop: 8, backgroundColor: "#fffbeb", borderWidth: 1, borderColor: "#fcd34d", borderRadius: 10, padding: 10, flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ flex: 1, color: "#92400e", fontSize: 12 }}>
                      <Text style={{ fontWeight: "700" }}>{duplicate.name}</Text> is already on this map{duplicate.recommender?.trim() ? ` (via ${duplicate.recommender})` : ""}.
                    </Text>
                    <TouchableOpacity onPress={() => openExisting(duplicate)} style={{ backgroundColor: "white", borderWidth: 1, borderColor: "#fcd34d", borderRadius: 8, paddingVertical: 5, paddingHorizontal: 10 }}>
                      <Text style={{ color: "#92400e", fontWeight: "700", fontSize: 12 }}>Show it</Text>
                    </TouchableOpacity>
                  </View>
                )}
                {nameSuggestions.length > 0 && (
                  <View style={styles.geoDropdown}>
                    {nameSuggestions.map((s, i) => (
                      <TouchableOpacity key={`${s.name}-${s.lat}-${s.lng}`} style={[styles.geoResult, { borderBottomWidth: 1, borderBottomColor: "#f1f5f9" }]} onPress={() => pickNameSuggestion(s)}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <Text style={{ fontSize: 13, color: "#0f172a", fontWeight: "600", flexShrink: 1 }} numberOfLines={1}>{s.name}</Text>
                          {s.kind && KIND_LABELS[s.kind] && <Text style={{ fontSize: 10, color: "#2563eb", backgroundColor: "#eff6ff", paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, overflow: "hidden" }}>{KIND_LABELS[s.kind]}</Text>}
                        </View>
                        <Text style={{ fontSize: 11, color: "#94a3b8", marginTop: 1 }} numberOfLines={1}>{suggestionSubtitle(s)}</Text>
                      </TouchableOpacity>
                    ))}
                    <TouchableOpacity style={[styles.geoResult, { alignItems: "center" }]} onPress={clearNameSuggestions}>
                      <Text style={{ fontSize: 12, color: "#64748b" }}>Not listed? Hide suggestions</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
              {[
                { label: mapList.category === "Restaurants" ? "Cuisine" : "Type", key: "category", placeholder: "e.g. Italian, Balayage…" },
                { label: "Area / Neighbourhood", key: "area", placeholder: "e.g. Gastown, Kits…" },
                { label: "Vibe / Occasion", key: "vibe", placeholder: "e.g. Date night, Quick lunch" },
                { label: "Must-Try / Do", key: "dish", placeholder: "e.g. Truffle ramen, Ask for balayage…" },
              ].map(({ label, key, placeholder }) => (
                <View key={key} style={styles.formGroup}>
                  <Text style={styles.formLabel}>{label}</Text>
                  <TextInput style={styles.formInput} value={(form as any)[key] || ""} onChangeText={t => setForm(f => ({ ...f, [key]: t }))} placeholder={placeholder} placeholderTextColor="#94a3b8" />
                </View>
              ))}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Price Range</Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {["$","$$","$$$","$$$$"].map(p => (
                    <TouchableOpacity key={p} style={[styles.chip, form.price === p && styles.chipActive]} onPress={() => setForm(f => ({ ...f, price: p }))}>
                      <Text style={[styles.chipText, form.price === p && styles.chipTextActive]}>{p}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Recommended By</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  {(ownName && !mapList.members.some(n => n.toLowerCase() === ownName.toLowerCase()) ? [ownName, ...mapList.members] : mapList.members).map(m => (
                    <TouchableOpacity key={m} style={[styles.chip, !recOther && form.recommender === m && styles.chipActive]} onPress={() => { setRecOther(false); setForm(f => ({ ...f, recommender: m })); }}>
                      <Text style={[styles.chipText, !recOther && form.recommender === m && styles.chipTextActive]}>{m}</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity style={[styles.chip, recOther && styles.chipActive]} onPress={() => { if (!recOther) { setRecOther(true); setForm(f => ({ ...f, recommender: "" })); } }}>
                    <Text style={[styles.chipText, recOther && styles.chipTextActive]}>Someone else…</Text>
                  </TouchableOpacity>
                </ScrollView>
                {recOther && (
                  <TextInput style={[styles.formInput, { marginTop: 8 }]} value={form.recommender || ""} onChangeText={t => setForm(f => ({ ...f, recommender: t }))}
                    placeholder="Who recommended it? (e.g. Mom, Dana from work)" placeholderTextColor="#94a3b8" maxLength={100} autoCapitalize="words" autoFocus />
                )}
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Rating</Text>
                <Stars rating={form.rating || 0} onSet={v => setForm(f => ({ ...f, rating: v }))} />
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>Notes</Text>
                <TextInput style={[styles.formInput, { height: 80, textAlignVertical: "top" }]} value={form.notes || ""} onChangeText={t => setForm(f => ({ ...f, notes: t }))} placeholder="Any tips or details?" placeholderTextColor="#94a3b8" multiline />
              </View>
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>📍 Location</Text>
                <View>
                  <TextInput style={[styles.formInput, geoStatus === "success" && { borderColor: "#22c55e" }]}
                    value={geoQuery} onChangeText={searchLocation}
                    placeholder="Search to find on map…" placeholderTextColor="#94a3b8" autoCorrect={false} />
                  {geoLoading && <ActivityIndicator size="small" color="#2563eb" style={{ position: "absolute", right: 12, top: 12 }} />}
                </View>
                {geoResults.length > 0 && (
                  <View style={styles.geoDropdown}>
                    {geoResults.map((r, i) => (
                      <TouchableOpacity key={i} style={[styles.geoResult, i < geoResults.length - 1 && { borderBottomWidth: 1, borderBottomColor: "#f1f5f9" }]} onPress={() => pickGeoResult(r)}>
                        <Text style={{ fontSize: 13, color: "#0f172a", fontWeight: "600" }} numberOfLines={1}>{geoTitle(r)}</Text>
                        <Text style={{ fontSize: 11, color: "#94a3b8", marginTop: 1 }} numberOfLines={1}>{geoSubtitle(r)}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {geoStatus === "success" && (
                  <View style={styles.locSuccess}>
                    <Text style={{ color: "#15803d", fontSize: 12, fontWeight: "600" }}>✅ Location set! ({form.lat?.toFixed(4)}, {form.lng?.toFixed(4)})</Text>
                  </View>
                )}
                {geoStatus === "noresults" && <Text style={{ color: "#f59e0b", fontSize: 12, marginTop: 4 }}>⚠️ No results. Try a different name</Text>}
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10, gap: 8 }}>
                  <View style={{ flex: 1, height: 1, backgroundColor: "#e2e8f0" }} />
                  <Text style={{ color: "#94a3b8", fontSize: 12 }}>or</Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: "#e2e8f0" }} />
                </View>
                <TouchableOpacity style={styles.pinBtn} onPress={() => {
                  setPinMode(true); setAddOpen(false); setTab("map");
                  if (Platform.OS === "web") {
                    window.alert("Tap anywhere on the map to drop a pin.");
                  } else {
                    Alert.alert("Drop a pin", "Long-press anywhere on the map to set the location.", [{ text: "Got it" }]);
                  }
                }}>
                  <Text style={{ color: "#2563eb", fontWeight: "700", fontSize: 13 }}>{Platform.OS === "web" ? "📍 Tap the map to drop a pin" : "📍 Long-press on map to drop a pin"}</Text>
                </TouchableOpacity>
              </View>
              <View style={{ flexDirection: "row", gap: 12, marginTop: 8, marginBottom: 40 }}>
                <TouchableOpacity style={[styles.btnGhost2, { flex: 1, alignItems: "center" }]} onPress={() => setAddOpen(false)}>
                  <Text style={{ color: "#64748b", fontWeight: "700" }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btnPrimary, { flex: 2, alignItems: "center" }]} onPress={savePlace} disabled={saving}>
                  {saving ? <ActivityIndicator color="white" /> : <Text style={{ color: "white", fontWeight: "700" }}>Save {mapList.emoji}</Text>}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
          </View>
          </View>
        </SafeAreaView>
      </Modal>

      {/* SETTINGS MODAL */}
      <Modal visible={settingsOpen} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={{ flex: 1, backgroundColor: "white" }}>
          <View style={styles.modalContainer}>
          <View style={[styles.modalInner, { padding: 20 }]}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>⚙️ Map Settings</Text>
            <TouchableOpacity onPress={() => setSettingsOpen(false)}>
              <Text style={{ fontSize: 22, color: "#94a3b8" }}>✕</Text>
            </TouchableOpacity>
          </View>
          {isOwner && (
            <View style={[styles.formGroup, { marginTop: 8 }]}>
              <Text style={styles.formLabel}>Name & icon</Text>
              <TextInput style={styles.formInput} value={eName} onChangeText={setEName} placeholder="Map name" placeholderTextColor="#94a3b8" maxLength={100} />
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {Array.from(new Set([mapList.emoji, ...EMOJI_OPTIONS])).map(e => (
                  <TouchableOpacity key={e} onPress={() => setEEmoji(e)}
                    style={{ width: 40, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: eEmoji === e ? "#eff6ff" : "#f8fafc", borderWidth: 1.5, borderColor: eEmoji === e ? "#2563eb" : "#e2e8f0" }}>
                    <Text style={{ fontSize: 20 }}>{e}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
                {Array.from(new Set([...CATEGORY_PRESETS.filter(c => c !== "Custom…"), mapList.category])).map(c => (
                  <TouchableOpacity key={c} style={[styles.chip, eCategory === c && styles.chipActive]} onPress={() => setECategory(c)}>
                    <Text style={[styles.chipText, eCategory === c && styles.chipTextActive]}>{c}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {(eName.trim() !== mapList.name || eEmoji !== mapList.emoji || eCategory !== mapList.category) && (
                <TouchableOpacity style={[styles.btnPrimary, { alignItems: "center", marginTop: 12, opacity: eSaving ? 0.6 : 1 }]} onPress={saveDetails} disabled={eSaving}>
                  <Text style={{ color: "white", fontWeight: "700" }}>{eSaving ? "Saving…" : "Save changes"}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          <View style={[styles.formGroup, { marginTop: isOwner ? 0 : 8 }]}>
            <Text style={styles.formLabel}>Share Code</Text>
            <TouchableOpacity onPress={() => shareInvite(mapList)} activeOpacity={0.7} style={{ backgroundColor: "#f0f9ff", borderRadius: 12, padding: 16, alignItems: "center", borderWidth: 1.5, borderColor: "#bae6fd" }}>
              <Text style={{ fontSize: 32, fontWeight: "700", letterSpacing: 6, color: "#0369a1" }}>{mapList.code}</Text>
              <Text style={{ color: "#64748b", fontSize: 12, marginTop: 4 }}>Friends can join with this code</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10 }}>
                <Icon source={SHARE_ICON} size={16} color="#2563eb" />
                <Text style={{ color: "#2563eb", fontSize: 13, fontWeight: "700" }}>Tap to share an invite link</Text>
              </View>
            </TouchableOpacity>
            {isOwner && (
              <TouchableOpacity onPress={changeCode} disabled={codeSaving} style={{ alignSelf: "center", marginTop: 8, padding: 4 }}>
                <Text style={{ color: "#64748b", fontSize: 12, fontWeight: "600" }}>{codeSaving ? "Making a new code…" : "🔄 Make a new code"}</Text>
              </TouchableOpacity>
            )}
          </View>
          <View style={styles.formGroup}>
            <Text style={styles.formLabel}>Members</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
              {mapList.members.map(m => (
                <View key={m} style={{ flexDirection: "row", alignItems: "center", backgroundColor: "#eff6ff", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, gap: 6 }}>
                  <Text style={{ color: "#1d4ed8", fontWeight: "700" }}>{m}</Text>
                  {isOwner && normalizeText(m) !== normalizeText(ownName) && (
                    <TouchableOpacity onPress={() => { setSettingsOpen(false); setRemoveTarget(m); }} accessibilityLabel={`Remove ${m} from this map`}>
                      <Text style={{ color: "#93c5fd", fontWeight: "700" }}>✕</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))}
              {mapList.members.length === 0 && <Text style={{ color: "#94a3b8", fontSize: 13 }}>No members yet</Text>}
            </View>
            <Text style={{ color: "#94a3b8", fontSize: 12, lineHeight: 17 }}>
              Friends join with the code or an invite link and appear here under their own names.
              {isOwner ? " Tap ✕ to remove someone from the map." : ""}
            </Text>
          </View>
          {isOwner && (
            <TouchableOpacity style={{ backgroundColor: "#fef2f2", borderRadius: 12, padding: 14, alignItems: "center", borderWidth: 1.5, borderColor: "#fecaca", marginTop: 20 }} onPress={() => {
              if (Platform.OS === "web") {
                if (window.confirm("Delete this map? This cannot be undone.")) { setSettingsOpen(false); onDelete(); }
              } else {
                Alert.alert("Delete this map?", "This cannot be undone.", [
                  { text: "Cancel", style: "cancel" },
                  { text: "Delete", style: "destructive", onPress: () => { setSettingsOpen(false); onDelete(); } },
                ]);
              }
            }}>
              <Text style={{ color: "#ef4444", fontWeight: "700", fontSize: 15 }}>🗑️ Delete this map</Text>
            </TouchableOpacity>
          )}
          {!isOwner && (
            <TouchableOpacity style={{ backgroundColor: "#fef2f2", borderRadius: 12, padding: 14, alignItems: "center", borderWidth: 1.5, borderColor: "#fecaca", marginTop: 20 }}
              onPress={() => { setSettingsOpen(false); setLeaveOpen(true); }}>
              <Text style={{ color: "#ef4444", fontWeight: "700", fontSize: 15 }}>🚪 Leave this map</Text>
            </TouchableOpacity>
          )}
          </View>
          </View>
        </SafeAreaView>
      </Modal>

      {pinMode && (
        <View style={styles.pinBanner}>
          <Text style={{ color: "white", fontWeight: "700", fontSize: 13 }}>{Platform.OS === "web" ? "📍 Tap the map to drop a pin" : "📍 Long-press to drop a pin"}</Text>
          <TouchableOpacity onPress={() => { setPinMode(false); setAddOpen(true); }}>
            <Text style={{ color: "#f87171", fontWeight: "700" }}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0f172a" },
  header: { backgroundColor: "#0f172a", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 },
  logo: { color: "white", fontSize: 20, fontWeight: "700" },
  btnPrimary: { backgroundColor: "#2563eb", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 9 },
  btnGhost: { borderWidth: 1.5, borderColor: "rgba(255,255,255,0.25)", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 9 },
  btnGhost2: { borderWidth: 1.5, borderColor: "#e2e8f0", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 9 },
  tabs: { flexDirection: "row", backgroundColor: "#1e293b", paddingHorizontal: 16, paddingBottom: 10 },
  tab: { flex: 1, paddingVertical: 8, alignItems: "center", borderRadius: 8 },
  tabActive: { backgroundColor: "#2563eb" },
  tabText: { color: "#94a3b8", fontWeight: "600", fontSize: 14 },
  tabTextActive: { color: "white" },
  filterBar: { backgroundColor: "white", padding: 12, borderBottomWidth: 1, borderBottomColor: "#f1f5f9" },
  searchInput: { backgroundColor: "#f8fafc", borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  chip: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20, borderWidth: 1.5, borderColor: "#e2e8f0", marginRight: 6 },
  chipActive: { backgroundColor: "#2563eb", borderColor: "#2563eb" },
  chipText: { color: "#64748b", fontWeight: "700", fontSize: 12 },
  chipTextActive: { color: "white" },
  card: { backgroundColor: "white", borderRadius: 12, padding: 14, borderWidth: 1.5, borderColor: "#e2e8f0" },
  cardSelected: { borderColor: "#2563eb", shadowColor: "#2563eb", shadowOpacity: 0.15, shadowRadius: 8 },
  cardName: { fontWeight: "700", fontSize: 15, color: "#0f172a", flex: 1, marginRight: 8 },
  cardNotes: { fontSize: 12, color: "#64748b", fontStyle: "italic", marginTop: 4, lineHeight: 17 },
  cardRecommender: { fontSize: 12, color: "#94a3b8", fontWeight: "700" },
  cardDish: { fontSize: 11, color: "#94a3b8" },
  mapCard: { backgroundColor: "white", borderRadius: 16, padding: 16, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 8 },
  mapEmoji: { width: 52, height: 52, borderRadius: 14, backgroundColor: "#f0f9ff", alignItems: "center", justifyContent: "center" },
  codeTag: { marginTop: 12, backgroundColor: "#f0f9ff", borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10, alignSelf: "flex-start", borderWidth: 1, borderColor: "#bae6fd" },
  modalContainer: { flex: 1, alignItems: "center" },
  modalInner: { flex: 1, width: "100%", maxWidth: 480 },
  modalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 20, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: "#f1f5f9" },
  modalTitle: { fontSize: 20, fontWeight: "700", color: "#0f172a" },
  formGroup: { marginBottom: 16 },
  formLabel: { fontSize: 11, fontWeight: "700", color: "#64748b", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 },
  formInput: { backgroundColor: "#f8fafc", borderWidth: 1.5, borderColor: "#e2e8f0", borderRadius: 10, paddingHorizontal: 13, paddingVertical: 10, fontSize: 15, color: "#0f172a" },
  geoDropdown: { backgroundColor: "white", borderRadius: 10, borderWidth: 1.5, borderColor: "#e2e8f0", marginTop: 4, overflow: "hidden", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 8, elevation: 4 },
  geoResult: { padding: 12 },
  locSuccess: { marginTop: 6, backgroundColor: "#f0fdf4", borderRadius: 8, padding: 8, borderWidth: 1, borderColor: "#bbf7d0" },
  pinBtn: { marginTop: 8, borderWidth: 1.5, borderColor: "#2563eb", borderRadius: 10, padding: 12, alignItems: "center", borderStyle: "dashed" },
  pinBanner: { position: "absolute", bottom: 20, left: 16, right: 16, backgroundColor: "#0f172a", borderRadius: 14, padding: 14, flexDirection: "row", justifyContent: "space-between", alignItems: "center", shadowColor: "#000", shadowOpacity: 0.3, shadowRadius: 12 },
  infoPanel: { position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "white", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 20, elevation: 10, zIndex: 1000 },
});