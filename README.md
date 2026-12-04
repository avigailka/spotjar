# 🫙 SpotJar

> Your jar of favourite spots, always remembered.

## What is SpotJar?

Collect and share your favorite spots with friends. Never forget a gem.

Remember when someone in your group mentioned that amazing Italian restaurant downtown... or was it Chinese? 🤔 Getting old is hard. SpotJar is here to help!

Create shared maps with your friends and family to collect all your favourite spots — restaurants, cafés, hair salons, parks, gyms, shops and more. Add notes, ratings, must-try recommendations and who suggested each place, so you never forget a hidden gem again.

## How it works

- **Create a map** for any category — restaurants, salons, parks, anything
- **Add places** with location pins, ratings, notes and recommendations
- **Share your map** with friends using an invite link or a simple join code
- **Join friends' maps** to discover their favourite spots
- **Filter** by who recommended it, price range or rating

## Perfect for

- Friend groups who love discovering new restaurants
- Families sharing local favourites
- Anyone who's ever forgotten a great recommendation

## Tech Stack

- [Expo](https://expo.dev) / React Native — iOS, Android & Web
- [Supabase](https://supabase.com) — Auth & Database
- [react-native-maps](https://github.com/react-native-maps/react-native-maps) — Native maps (iOS/Android)
- [React Leaflet](https://react-leaflet.js.org) + OpenStreetMap — Web maps
- [Cloudflare Pages](https://pages.cloudflare.com) — Web hosting

## Getting Started

1. Clone the repo
2. Install dependencies: `npm install`
3. Copy `.env.example` to `.env` and fill in your keys
4. Run: `npx expo start`

To build the website: `npm run build:web` (output in `dist`). Cloudflare Pages runs this automatically on every push to `main`.

## Try it

🌐 Web app: [spotjar.pages.dev](https://spotjar.pages.dev). Works on any phone or computer, and you can add it to your home screen.

✈️ In Telegram: [@SpotJarBot](https://t.me/SpotJarBot)

📱 Google Play and iOS: coming soon