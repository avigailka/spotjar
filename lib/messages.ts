import { Platform, Alert } from "react-native";

// ─── Messages ─────────────────────────────────────────────────────────────────
// One way to show a message or ask a yes/no question, on the web and on phones.

export function joinText(title: string, message?: string) {
  return message ? `${/[.!?]$/.test(title) ? title : title + "."} ${message}` : title;
}
export function notify(title: string, message?: string) {
  if (Platform.OS === "web") window.alert(joinText(title, message));
  else Alert.alert(title, message);
}
export function confirmAsk(title: string, message?: string, okLabel = "OK", destructive = false): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(joinText(title, message)));
  return new Promise(res => Alert.alert(title, message, [
    { text: "Cancel", style: "cancel", onPress: () => res(false) },
    { text: okLabel, style: destructive ? "destructive" : "default", onPress: () => res(true) },
  ], { cancelable: true, onDismiss: () => res(false) }));
}
