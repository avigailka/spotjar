import { useState, useRef, useEffect, useMemo } from "react";
import { View, TouchableOpacity, Text, Platform, TextInput, ScrollView, FlatList, Modal, KeyboardAvoidingView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import SpotMap from "../components/_SpotMap";
import type { LongPressEvent } from "react-native-maps";
import { supabase } from "../lib/supabase";
import { GeoResult, MapList, Place, PlaceSuggestion, SortBy } from "../lib/types";
import { confirmAsk, notify } from "../lib/messages";
import { CATEGORY_PRESETS, EMOJI_OPTIONS, SORT_LABELS, generateCode, getPinColor, loadSort, metersBetween, nameKey, normalizeText, placeMatches, saveSort, sortPlaces } from "../lib/places";
import { KIND_LABELS, fetchPlaceSuggestions, geoSubtitle, geoTitle, suggestionSubtitle } from "../lib/search";
import { NAV_HINTS, NAV_LABELS, navAppsInOrder, navUrl, openExternal, rememberNavApp } from "../lib/directions";
import { shareInvite } from "../lib/invites";
import { Badge, BeenThereToggle, Icon, SHARE_ICON, Stars } from "../components/ui";
import { styles } from "../components/styles";
import { LeaveDialog } from "../components/LeaveDialog";

// ─── Map Detail Screen ────────────────────────────────────────────────────────

export function MapDetailScreen({ mapList, onUpdate, onBack, onDelete, onLeave, myName: ownName, userId }: {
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
    const flip = (on: boolean) => setVisited(v => { const n = new Set(v || []); if (on) n.add(p.id); else n.delete(p.id); return n; });
    flip(!was);
    const { error } = was
      ? await supabase.from("place_visits").delete().eq("place_id", p.id).eq("user_id", userId)
      : await supabase.from("place_visits").insert({ place_id: p.id, map_id: mapList.id });
    if (error) {
      flip(was);
      notify("Couldn't save that", "Please try again.");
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
    if (!(await confirmAsk("Make a new code?", "The old code and old invite links will stop working. Everyone already on the map stays.", "Make new code"))) return;
    setCodeSaving(true);
    let error: any = null;
    for (let i = 0; i < 3; i++) { // try again in the rare case the code is already taken
      const code = generateCode();
      ({ error } = await supabase.from("maps").update({ code }).eq("id", mapList.id));
      if (!error) { onUpdate({ ...mapList, code }); break; }
    }
    setCodeSaving(false);
    if (error) notify("Couldn't change the code", "Please try again.");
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
    if (!form.name?.trim()) { notify("Name required"); return; }
    if (!editing && placesCount >= 200) { notify("Place limit reached", "This map has reached the maximum of 200 places."); return; }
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
      notify("Error saving", e.message);
    } finally { setSaving(false); }
  }

  async function deletePlace(id: string) {
    if (!(await confirmAsk("Remove this place?", undefined, "Remove", true))) return;
    const { error } = await supabase.from("places").delete().eq("id", id);
    if (error) {
      notify("Couldn't remove the place", "Please try again.");
      return;
    }
    onUpdate({ ...mapList, places: mapList.places.filter(p => p.id !== id) });
  }

  // The owner removes a member: the database removes their access and name tag (and optionally their recommendations)
  async function removeMember(name: string, removeRecommendations: boolean): Promise<boolean> {
    const { error } = await supabase.rpc("remove_member", { p_map_id: mapList.id, p_name: name, p_remove_recommendations: removeRecommendations });
    if (error) {
      notify("Couldn't remove " + name, error.message);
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
    if (!name) { notify("The map needs a name"); return; }
    const updates = { name: name.slice(0, 100), emoji: (eEmoji || mapList.emoji).slice(0, 16), category: (eCategory.trim() || mapList.category).slice(0, 100) };
    setESaving(true);
    const { error } = await supabase.from("maps").update(updates).eq("id", mapList.id);
    setESaving(false);
    if (error) { notify("Couldn't save", error.message); return; }
    onUpdate({ ...mapList, ...updates });
    setSettingsOpen(false);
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
                  // The web map uses a tap, phone maps a long-press
                  if (Platform.OS === "web") notify("Tap anywhere on the map to drop a pin.");
                  else notify("Drop a pin", "Long-press anywhere on the map to set the location.");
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
            <TouchableOpacity style={{ backgroundColor: "#fef2f2", borderRadius: 12, padding: 14, alignItems: "center", borderWidth: 1.5, borderColor: "#fecaca", marginTop: 20 }} onPress={async () => {
              if (await confirmAsk("Delete this map?", "This cannot be undone.", "Delete", true)) { setSettingsOpen(false); onDelete(); }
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
