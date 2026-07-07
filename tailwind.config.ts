import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './node_modules/@tremor/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // CLS brand palette — see brand guide
        'cls-blue': '#0082CA',       // Crisp — Primary Blue
        'cls-green': '#00CE7C',      // Vivid — Primary Green
        'cls-navy': '#023F62',       // Navy — Secondary
        'cls-expertise': '#101820',  // Black — Secondary
        'cls-sufficient': '#AEB1B4', // Gray — Secondary
        // Soft tints for backgrounds
        'cls-blue-light': '#E6F4FA',
        'cls-green-light': '#E6FAF2',
        'cls-navy-light': '#E6EEF3',
      },
      fontFamily: {
        sans: ['Cabin', 'Arial', 'Helvetica', 'sans-serif'],
        condensed: ['"Cabin Condensed"', 'Arial Narrow', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
export default config
