import { GeoResult, PlaceSuggestion } from "./types";

// Title for a location result: its name, or else its street address
export function geoTitle(r: GeoResult) {
  const a = r.address || {};
  const street = [a.house_number, a.road].filter(Boolean).join(" ");
  return r.name || street || r.display_name.split(",")[0];
}

// Second line: neighbourhood, city, country (so results from different cities are easy to tell apart)
export function geoSubtitle(r: GeoResult) {
  const a = r.address || {};
  const parts = [a.neighbourhood || a.suburb || a.quarter, a.city || a.town || a.village || a.municipality, a.country].filter(Boolean);
  return parts.length ? Array.from(new Set(parts)).join(", ") : r.display_name.split(",").slice(1, 3).join(",");
}

export const KIND_LABELS: Record<string, string> = {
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
export const PLACE_KEYS = ["amenity", "shop", "tourism", "leisure", "craft", "natural", "historic", "office", "healthcare", "club"];

export function suggestionSubtitle(s: PlaceSuggestion) {
  const parts = [s.street, s.area, s.city, s.country].filter(Boolean) as string[];
  return Array.from(new Set(parts)).join(", ");
}

export async function fetchPlaceSuggestions(query: string, near: { lat: number; lng: number } | null, signal: AbortSignal): Promise<PlaceSuggestion[]> {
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
