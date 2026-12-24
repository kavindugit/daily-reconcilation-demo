/** @type {import('tailwindcss').Config} */

// The colours and type of the Steadymere website. These lists replace Tailwind's
// own, so a colour, rounded corner or shadow from outside the brand has no effect.
module.exports = {
  content: [
    './src/app/**/*.{js,jsx,ts,tsx}',
    './src/components/**/*.{js,jsx,ts,tsx}',
    './src/pages_views/**/*.{js,jsx,ts,tsx}',
  ],
  theme: {
    screens: { sm: '640px', md: '900px', lg: '1120px' },
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      white: '#ffffff',
      ink: '#091128',
      soft: '#434d66',
      cobalt: { DEFAULT: '#002bd9', deep: '#0021ad' },
      wash: { DEFAULT: '#e8edfc', deep: '#d6dffb' },
      mist: '#f4f6fe',
      rule: '#cdd7f5',
      sky: '#c3d0ff', // quiet text on ink
      field: '#7d8bb3', // the edge of a box you can type in
      pen: '#c8102e', // only for a line that differs, or a form error
    },
    borderColor: ({ theme }) => ({ ...theme('colors'), DEFAULT: theme('colors.rule') }),
    borderRadius: { none: '0' },
    boxShadow: { none: 'none' },
    fontFamily: {
      sans: ['var(--font-special-gothic)', '"Arial Fitted"', 'Arial', 'sans-serif'],
    },
    fontSize: {
      xs: ['0.875rem', '1.25rem'], // the smallest text in the app
      sm: ['0.9375rem', '1.375rem'],
      base: ['1rem', '1.5rem'],
      lg: ['1.125rem', '1.5rem'],
      xl: ['1.25rem', '1.625rem'],
    },
    extend: {},
  },
  plugins: [],
};
