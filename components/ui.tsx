import React from "react";
import { TouchableOpacity, View, Text, Image } from "react-native";

// "Been there" tick: private to each person
export function BeenThereToggle({ on, onPress, style }: { on: boolean; onPress: () => void; style?: any }) {
  return (
    <TouchableOpacity onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel="Been there" testID="been-there"
      style={[{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 5, paddingHorizontal: 10, borderRadius: 14, borderWidth: 1.5,
        borderColor: on ? "#16a34a" : "#cbd5e1", backgroundColor: on ? "#f0fdf4" : "white" }, style]}>
      <View style={{ width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, borderColor: on ? "#16a34a" : "#94a3b8", backgroundColor: on ? "#16a34a" : "white", alignItems: "center", justifyContent: "center" }}>
        {on && <Text style={{ color: "white", fontSize: 11, fontWeight: "800", lineHeight: 13 }}>✓</Text>}
      </View>
      <Text style={{ fontSize: 12, fontWeight: "700", color: on ? "#15803d" : "#64748b" }}>Been there</Text>
    </TouchableOpacity>
  );
}

export function Stars({ rating, onSet }: { rating: number; onSet?: (n: number) => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      {[1,2,3,4,5].map(i => (
        <TouchableOpacity key={i} onPress={() => onSet?.(i)} disabled={!onSet}>
          <Text style={{ fontSize: onSet ? 24 : 13, color: i <= rating ? "#f59e0b" : "#cbd5e1" }}>★</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function Badge({ children, color = "#eff6ff", textColor = "#1d4ed8" }: { children: React.ReactNode; color?: string; textColor?: string }) {
  return (
    <View style={{ backgroundColor: color, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, marginRight: 4, marginBottom: 4 }}>
      <Text style={{ color: textColor, fontSize: 11, fontWeight: "700" }}>{children}</Text>
    </View>
  );
}
// Small images instead of a whole icon font (much lighter to download)
export const LOGO = require("../assets/images/logo.png");
export const SHARE_ICON = require("../assets/images/icon-share.png");
export const PERSON_ICON = require("../assets/images/icon-person.png");
export function Icon({ source, size, color }: { source: any; size: number; color: string }) {
  return <Image source={source} style={{ width: size, height: size, tintColor: color }} accessibilityIgnoresInvertColors />;
}
