import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "in.nagarsaathi.app",
  appName: "NagarSaathi",
  webDir: "dist",
  android: {
    // Lets a debug build reach a plain-HTTP API on your Wi-Fi while testing.
    allowMixedContent: true,
  },
  server: {
    androidScheme: "https",
    cleartext: true,
  },
};

export default config;
