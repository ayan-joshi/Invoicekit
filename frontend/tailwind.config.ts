import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./lib/**/*.ts"],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: "#0f3460", dark: "#0a2647", soft: "#e8eef6", accent: "#e94560" },
        ink: { DEFAULT: "#152033", soft: "#4a5568", faint: "#66728a" },
        line: "#e3e7ee",
        canvas: "#f6f7f9",
      },
      boxShadow: { card: "0 1px 2px rgba(21,32,51,.05)" },
    },
  },
  plugins: [],
};

export default config;
