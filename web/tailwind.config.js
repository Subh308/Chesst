/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: { colors: { arena: { bg: '#171a19', panel: '#222725', green: '#81b64c', lime: '#a4d65e' } } } },
  plugins: [],
};
