import type { Metadata } from 'next';
import { Playfair_Display, Cormorant_Garamond, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-display',
  display: 'swap',
});

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-body',
  display: 'swap',
});

const jetbrains = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Mili — AI Sports Intelligence',
  description: 'Ball Knowledge AI Sports Intelligence Engine — Test Console',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${playfair.variable} ${cormorant.variable} ${jetbrains.variable}`}>
      <body>
        {/* Aurora orbs — animated gradient blobs */}
        <div className="aurora-container">
          <div className="aurora-orb aurora-orb-1" />
          <div className="aurora-orb aurora-orb-2" />
          <div className="aurora-orb aurora-orb-3" />
        </div>

        {/* Noise texture + vignette */}
        <div className="noise-overlay" />
        <div className="vignette" />

        {/* Content layer sits above everything */}
        <div className="content-layer">
          {children}
        </div>
      </body>
    </html>
  );
}
