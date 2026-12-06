import { useState } from "react";
import { Modal, View, Text, TouchableOpacity } from "react-native";
import { confirmAsk } from "../lib/messages";
import { styles } from "./styles";

// Account: sign out, or delete the account (with a clear explanation first)
export function AccountSheet({ open, name, email, onClose, onSignOut, onDeleteAccount }: {
  open: boolean; name?: string; email: string; onClose: () => void; onSignOut: () => void;
  onDeleteAccount: (removeRecommendations: boolean) => Promise<boolean>;
}) {
  const [step, setStep] = useState<"main" | "delete">("main");
  const [removeRecs, setRemoveRecs] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => { setStep("main"); setRemoveRecs(false); onClose(); };
  async function confirmDelete() {
    if (!(await confirmAsk("Delete your SpotJar account?", "This can't be undone.", "Delete", true))) return;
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
