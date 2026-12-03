import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';

// Latin subsets bundled with the app, so nothing is fetched from Google at build or run time.
const archivo = localFont({
  src: [
    { path: './fonts/Archivo_800ExtraBold.woff2', weight: '800' },
    { path: './fonts/Archivo_900Black.woff2', weight: '900' },
  ],
  variable: '--font-archivo',
  display: 'swap',
});
const atkinson = localFont({
  src: [
    { path: './fonts/AtkinsonHyperlegible_400Regular.woff2', weight: '400' },
    { path: './fonts/AtkinsonHyperlegible_700Bold.woff2', weight: '700' },
  ],
  variable: '--font-atkinson',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Hamba admin', template: '%s · Hamba admin' },
  description: 'Review drivers, follow trips and set fares for Hamba',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${archivo.variable} ${atkinson.variable}`}>
      <body>{children}</body>
    </html>
  );
}
