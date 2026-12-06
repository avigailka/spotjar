import { Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";

// ─── Supabase ─────────────────────────────────────────────────────────────────

// Password reset links come back as spotjar.pages.dev/#...type=recovery (or with an error if expired).
// Read this before anything else touches the address.
export const URL_HASH = Platform.OS === "web" && typeof window !== "undefined" ? window.location.hash : "";
export const OPENED_FROM_RESET_LINK = /type=recovery/.test(URL_HASH);
export const RESET_LINK_ERROR = /error_code=|error=access_denied/.test(URL_HASH)
  ? "That reset link has expired or was already used. Request a new one below."
  : "";

export const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!
);
