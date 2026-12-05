# 🫙 SpotJar

> Your jar of favourite spots, always remembered.

## What is SpotJar?

Collect and share your favourite spots with friends. Never forget a gem.

Remember when someone in your group mentioned that amazing Italian restaurant downtown... or was it Chinese? 🤔 Getting old is hard. SpotJar is here to help!

Make maps of your favourite places: restaurants, cafés, hair salons, parks, gyms, shops and more. Keep them to yourself or share them with friends and family. Add notes, ratings, what to order and who recommended each place, so you never forget a hidden gem again.

## How it works

- **Create a map** for anything: restaurants, salons, parks, you name it
- **Add places quickly**: start typing a name and SpotJar suggests matching places nearby, then fills in the location, area and type for you
- **Remember who recommended it** and what to order or try
- **Tick off places you've been to**. Your ticks are private, even on shared maps
- **Search, filter and sort** your list by name, who recommended it, price, rating or whether you've been
- **Get directions** in Google Maps, Apple Maps or Waze
- **Share a map** with an invite link or a simple join code, or keep it private
- **Spot duplicates**: SpotJar tells you if a place is already on the map

## Perfect for

- Friend groups who love discovering new restaurants
- Families sharing local favourites
- Anyone who's ever forgotten a great recommendation

## Privacy

- Only members of a map can see it
- Your "Been there" ticks are visible only to you
- You can delete your account at any time from the account menu

## Tech Stack

- [Expo](https://expo.dev) / React Native, running on the web (React Native Web)
- [Supabase](https://supabase.com): sign-in and database, protected with row-level security
- [Leaflet](https://leafletjs.com) + [OpenStreetMap](https://www.openstreetmap.org): web maps (Leaflet is hosted with the app)
- [Photon](https://photon.komoot.io) and [Nominatim](https://nominatim.org): place suggestions and location search, both built on OpenStreetMap
- [Cloudflare Pages](https://pages.cloudflare.com): web hosting

## Getting Started

1. Clone the repo
2. Install dependencies: `npm install`
3. Copy `.env.example` to `.env` and fill in your keys
4. Run: `npx expo start`

To build the website: `npm run build:web` (output in `dist`). Cloudflare Pages runs this automatically on every push to `main`.

## Try it

🌐 Web app: [spotjar.pages.dev](https://spotjar.pages.dev). Works on any phone or computer, and you can add it to your home screen.

✈️ In Telegram: [@SpotJarBot](https://t.me/SpotJarBot)
