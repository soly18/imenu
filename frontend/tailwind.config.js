/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {      // Verifone blue
          50:  '#eef0ff', 100: '#dfe3ff', 200: '#c0c8ff', 300: '#96a2ff', 400: '#5b6dff',
          500: '#1234ff', 600: '#0e2be0', 700: '#0b22b8', 800: '#091a8f', 900: '#071268',
        },
        accent: { DEFAULT: '#6effd2', 600: '#2fd9a8' },      // Verifone aquamarine
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
        hebrew: ['Heebo', 'Arial', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
