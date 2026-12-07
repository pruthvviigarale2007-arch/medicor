import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: {
          950: "#0A1526",
          900: "#0F223D",
          800: "#173054",
          700: "#1E3F6E",
          100: "#E6ECF5",
          50: "#F3F6FA",
        },
        teal: {
          700: "#0F766E",
          600: "#0D9488",
          500: "#14B8A6",
          100: "#CCFBF1",
          50: "#F0FDFA",
        },
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', "system-ui", "-apple-system", "sans-serif"],
        mono: ['"IBM Plex Mono"', "ui-monospace", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 34, 61, 0.04)",
        modal: "0 12px 32px -8px rgba(15, 34, 61, 0.16)",
      },
      transitionTimingFunction: {
        enterprise: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
    },
  },
  plugins: [],
} satisfies Config;
