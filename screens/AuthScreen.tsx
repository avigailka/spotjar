import { useState } from "react";
import { Platform, KeyboardAvoidingView, View, Text, Image, TextInput, TouchableOpacity, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Session } from "@supabase/supabase-js";
import { RESET_LINK_ERROR, supabase } from "../lib/supabase";
import { Invite } from "../lib/types";
import { notify } from "../lib/messages";
import { LOGO } from "../components/ui";
import { styles } from "../components/styles";

export function AuthScreen({ onAuth, invite }: { onAuth: (session: Session) => void; invite?: Invite | null }) {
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

export function NewPasswordScreen({ onDone }: { onDone: () => void }) {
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
    notify("Your new password is saved.");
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
