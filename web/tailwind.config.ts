import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Inter", "system-ui", "sans-serif"] },
      colors: {
        // data.gov.sg house blue (results + detail pages)
        gov: { DEFAULT: "#1a3d7c", light: "#f0f4fa" },
        // data.gov.sg landing purple
        brand: { DEFAULT: "#5b4ce0", dark: "#4a3cc9", light: "#efecfd" },
      },
    },
  },
} satisfies Config;
