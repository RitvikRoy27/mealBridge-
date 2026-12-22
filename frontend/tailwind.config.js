/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        'night-bg': '#0C1510',
        'night-surface': '#132018',
        'night-surface-high': '#1A2B21',
        'night-border': '#263D2E',
        'night-text': '#F1F5F2',
        'night-muted': '#A7B8AE',
        'emerald-cta': '#15803D',
        'emerald-cta-hover': '#166534',
        'emerald-bright': '#4ADE80',
        'emerald-pill-bg': '#0D331E',
        'emerald-pill-text': '#6EE7B7',
        'amber-accent': '#F59E0B',
        'amber-pill-bg': '#3B2A0A',
        'amber-pill-text': '#FCD34D',
        slate: {
          950: '#0C1510',
        },
      },
      fontFamily: {
        headline: ['Poppins', 'Inter', 'sans-serif'],
        title: ['Inter', 'sans-serif'],
        body: ['Inter', 'sans-serif'],
        label: ['Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
