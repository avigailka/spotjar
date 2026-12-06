import { useState } from "react";
import { View, Image, Text, TouchableOpacity, ScrollView, Modal, KeyboardAvoidingView, Platform, TextInput, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { MapList } from "../lib/types";
import { notify } from "../lib/messages";
import { CATEGORY_PRESETS, EMOJI_OPTIONS, generateCode } from "../lib/places";
import { shareInvite } from "../lib/invites";
import { Icon, LOGO, PERSON_ICON, SHARE_ICON } from "../components/ui";
import { styles } from "../components/styles";
import { AccountSheet } from "../components/AccountSheet";
import { LeaveDialog } from "../components/LeaveDialog";

// ─── Home Screen ──────────────────────────────────────────────────────────────

export function HomeScreen({ maps, loading, loadFailed, onRetry, userId, userEmail, onOpen, onSignOut, onDeleteAccount, onMapCreated, onMapJoined, onLeave, myName: ownName }: {
  onDeleteAccount: (removeRecommendations: boolean) => Promise<boolean>;
  maps: MapList[];
  loading: boolean;
  loadFailed: boolean;
  onRetry: () => void;
  userId: string;
  userEmail: string;
  onOpen: (m: MapList) => void;
  onSignOut: () => void;
  onMapCreated: (m: MapList) => Promise<boolean>;
  onMapJoined: (code: string) => Promise<boolean | "cancelled">;
  myName?: string;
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
  const [leaveTarget, setLeaveTarget] = useState<MapList | null>(null);

  const myMapsCount = maps.filter(m => m.owner_id === userId).length;

  async function handleCreate() {
    if (!cName.trim()) { notify("Please enter a map name"); return; }
    if (myMapsCount >= 10) { notify("Map limit reached", "You can have a maximum of 10 maps. Delete one to create a new one."); return; }
    setSaving(true);
    const newMap = {
      id: Date.now().toString(),
      name: cName.trim(),
      emoji: cEmoji,
      category: cCategory === "Custom…" ? cCustomCat.trim() || "Places" : cCategory,
      code: generateCode(),
      // The creator's name tag (others get theirs when they join)
      members: ownName?.trim() ? [ownName.trim()] : [],
      created_at: Date.now(),
      owner_id: userId,
    };
    const { error } = await supabase.from("maps").insert(newMap);
    if (error) { notify("Error creating map", error.message); setSaving(false); return; }
    if (!(await onMapCreated({ ...newMap, places: [] }))) {
      notify("Couldn't create the map", "Please try again.");
      setSaving(false); return;
    }
    setCreateOpen(false);
    setCName(""); setCEmoji("🍜"); setCCategory("Restaurants");
    setCCustomCat("");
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
        {loading && maps.length === 0 && (
          <View style={{ alignItems: "center", paddingTop: 96 }} testID="maps-loading">
            <ActivityIndicator size="large" color="#2563eb" />
          </View>
        )}
        {!loading && loadFailed && maps.length === 0 && (
          <View style={{ alignItems: "center", paddingTop: 64, paddingHorizontal: 12 }} testID="load-failed">
            <Text style={{ fontSize: 40, marginBottom: 12 }}>📡</Text>
            <Text style={{ color: "white", fontSize: 20, fontWeight: "700", marginBottom: 8 }}>Couldn't load your maps</Text>
            <Text style={{ color: "#94a3b8", textAlign: "center", lineHeight: 20, marginBottom: 24 }}>Your maps are safe. Check your internet connection and try again.</Text>
            <TouchableOpacity onPress={onRetry} style={{ backgroundColor: "#2563eb", borderRadius: 12, paddingVertical: 14, alignSelf: "stretch", alignItems: "center" }}>
              <Text style={{ color: "white", fontWeight: "700", fontSize: 16 }}>Try again</Text>
            </TouchableOpacity>
          </View>
        )}
        {!loading && !loadFailed && maps.length === 0 && (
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
                      notify("You own this map, so you can't leave it.", "To remove it, open the map and use Delete this map in ⚙️ Map Settings.");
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
