import { useState, useRef, useEffect } from "react";
import { Platform, ActivityIndicator, View, Modal, Text, TextInput, TouchableOpacity } from "react-native";
import { SafeAreaView, SafeAreaProvider } from "react-native-safe-area-context";
import { Session } from "@supabase/supabase-js";
import { OPENED_FROM_RESET_LINK, supabase } from "../../lib/supabase";
import { Invite, MapList } from "../../lib/types";
import { notify } from "../../lib/messages";
import { myName } from "../../lib/places";
import { clearInviteFromAddressBar, loadPendingInvite, readInviteFromUrl, savePendingInvite } from "../../lib/invites";
import { styles } from "../../components/styles";
import { AuthScreen, NewPasswordScreen } from "../../screens/AuthScreen";
import { HomeScreen } from "../../screens/HomeScreen";
import { MapDetailScreen } from "../../screens/MapDetailScreen";

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [maps, setMaps] = useState<MapList[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null); // whose maps have finished loading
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
        notify("That invite link didn't work.", "Ask your friend for the map's code and use Join a Map.");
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

  // Loads my maps and their places. Tries twice; if both fail, the home screen offers "Try again"
  // (never the "Your jar is empty" welcome, which would look as if the maps were gone)
  async function loadMaps() {
    setLoading(true);
    setLoadFailed(false);
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await fetchMaps();
        setLoadedFor(session?.user.id ?? null);
        setLoading(false);
        return;
      } catch {
        if (attempt === 1) await new Promise(r => setTimeout(r, 1500));
      }
    }
    setLoadFailed(true);
    setLoadedFor(session?.user.id ?? null);
    setLoading(false);
  }

  async function fetchMaps() {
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
  }

  // Deletes the account in the database, then signs out on this device
  async function deleteAccount(removeRecommendations: boolean): Promise<boolean> {
    const { error } = await supabase.rpc("delete_my_account", { p_remove_recommendations: removeRecommendations });
    if (error) {
      notify("Couldn't delete your account", "Please try again.");
      return false;
    }
    await supabase.auth.signOut({ scope: "local" });
    setMaps([]); setScreen("home"); setActiveMap(null);
    notify("Your account has been deleted.");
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
      notify("Couldn't leave the map", error.message);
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
      loading={loading || loadedFor !== session.user.id}
      loadFailed={loadFailed}
      onRetry={loadMaps}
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
