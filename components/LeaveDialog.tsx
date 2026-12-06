import { Modal, View, Text, TouchableOpacity } from "react-native";
import { MapList } from "../lib/types";
import { normalizeText } from "../lib/places";
import { styles } from "./styles";

// ─── Leave a map ──────────────────────────────────────────────────────────────

export function LeaveDialog({ map, myName: name, onCancel, onLeave, removing }: {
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
