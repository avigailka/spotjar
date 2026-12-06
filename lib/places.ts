import { Session } from "@supabase/supabase-js";
import { Place, SortBy } from "./types";

// ─── Constants ────────────────────────────────────────────────────────────────

export const CUISINE_COLORS: Record<string, string> = {
  japanese: "#3b82f6", chinese: "#6366f1", italian: "#0ea5e9",
  thai: "#14b8a6", french: "#8b5cf6", indian: "#f59e0b",
  korean: "#ec4899", mexican: "#f97316", vietnamese: "#10b981",
};

export function getPinColor(item?: string) {
  if (!item) return "#2563eb";
  const key = Object.keys(CUISINE_COLORS).find(k => (item || "").toLowerCase().includes(k));
  return key ? CUISINE_COLORS[key] : "#2563eb";
}

// 6 letters/digits, leaving out ones that are easy to mix up (O/0, I/1/L)
export function generateCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, b => chars[b % chars.length]).join("");
}

export const EMOJI_OPTIONS = ["🍜","☕","✂️","🌿","🏋️","🎨","🛍️","🍺","🌸","📚","🎵","🐾"];
export const CATEGORY_PRESETS = ["Restaurants", "Cafés", "Hair Salons", "Parks", "Gyms", "Shops", "Bars", "Custom…"];

// ─── Small components ─────────────────────────────────────────────────────────

// ─── Names ────────────────────────────────────────────────────────────────────

// The name a person chose at sign-up (or when first joining a map), shown on shared maps
export function myName(session: Session | null): string {
  return ((session?.user?.user_metadata as any)?.display_name || "").trim();
}

// ─── List search ──────────────────────────────────────────────────────────────

// Lowercase, without accents or extra spaces, so "cafe " finds "Café"
export function normalizeText(s?: string) {
  return (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

// Every word typed must appear somewhere in the place's details
// For spotting the same place twice: ignore case, accents, punctuation and a leading "The"
export function nameKey(s?: string) {
  return normalizeText(s).replace(/[^a-z0-9\s]/g, " ").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();
}
export function metersBetween(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}
export const SORT_LABELS: Record<SortBy, string> = { newest: "Newest", az: "A–Z", rating: "Top rated" };
export function loadSort(): SortBy {
  try { const v = window.localStorage.getItem("spotjar_sort"); if (v === "newest" || v === "az" || v === "rating") return v; } catch {}
  return "newest";
}
export function saveSort(v: SortBy) { try { window.localStorage.setItem("spotjar_sort", v); } catch {} }
export const addedAt = (p: Place) => Number(p.id) || 0; // place ids are the time they were added
export function sortPlaces(list: Place[], by: SortBy) {
  const out = [...list];
  if (by === "az") out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  else if (by === "rating") out.sort((a, b) => (b.rating || 0) - (a.rating || 0) || addedAt(b) - addedAt(a));
  else out.sort((a, b) => addedAt(b) - addedAt(a));
  return out;
}

export function placeMatches(p: Place, query: string) {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = normalizeText([p.name, p.category, p.area, p.vibe, p.dish, p.notes, p.recommender].join(" "));
  return words.every(w => text.includes(w));
}
