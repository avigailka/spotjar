const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The web version draws maps with Leaflet (public/map.html), so leave the phone map library out of it
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && moduleName === "react-native-maps") {
    return { type: "empty" };
  }
  return context.resolveRequest(context, moduleName, platform);
};

config.resolver.platforms = ["ios", "android", "native", "web"];

module.exports = config;
