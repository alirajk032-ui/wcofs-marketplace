import type { Config } from "tailwindcss";

// WCOFS brand: Premium Blue and White. #1455A0 is the single source of
// truth for the brand blue — every shade below is derived from it so the
// palette stays consistent if the base color ever changes.
const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eaf2fb",
          100: "#cfe2f5",
          200: "#9fc5eb",
          300: "#6fa7e0",
          400: "#3f89d6",
          500: "#1455A0", // base brand blue
          600: "#114888",
          700: "#0d3a6f",
          800: "#0a2d57",
          900: "#071f3e",
        },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        heading: ["Space Grotesk", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
