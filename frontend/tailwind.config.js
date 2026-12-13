/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          DEFAULT: '#ee1c24',      // KTH Racing Red
          hover: '#d0141b',        // Darker active/hover red
          subtle: '#fef2f2',       // Soft red surface tint (red-50)
          border: '#fca5a5',       // Soft red border outline (red-200)
          dark: '#991b1b',         // High-contrast dark red text
        },
      },
    },
  },
  plugins: [],
}