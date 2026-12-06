

// ─── Types ────────────────────────────────────────────────────────────────────

export type Place = {
  id: string; name: string; category?: string; price?: string;
  area?: string; vibe?: string; dish?: string; recommender?: string;
  rating?: number; notes?: string; lat?: number; lng?: number;
  map_id?: string;
};

export type MapList = {
  id: string; name: string; emoji: string; category: string;
  code: string; members: string[]; places: Place[];
  created_at: number; owner_id?: string;
};

export type GeoResult = { display_name: string; lat: string; lon: string; name?: string; address?: Record<string, string> };

// ─── Name suggestions (Photon, built on OpenStreetMap) ────────────────────────

export type PlaceSuggestion = {
  name: string; lat: number; lng: number;
  street?: string; area?: string; city?: string; country?: string;
  kind?: string; // OpenStreetMap type, e.g. "restaurant", "cafe"
  isPlace: boolean; // a business or spot, not a street or town
};

// List order, remembered on this device
export type SortBy = "newest" | "az" | "rating";

// ─── Directions ───────────────────────────────────────────────────────────────

export type NavApp = "google" | "waze" | "apple";
export type Invite = { code: string; name?: string };
