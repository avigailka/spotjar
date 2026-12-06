import { Slot } from 'expo-router';

// SpotJar is a single screen (app/(tabs)/index.tsx); it handles its own navigation between the
// home screen and a map, so this layout just shows it.
export default function TabLayout() {
  return <Slot />;
}
