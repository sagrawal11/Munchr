import './globals.css';
import Footer from '../src/components/Footer';
import Hero from '../src/components/Hero';

export const metadata = {
  title: 'Munchr — Duke Campus Vending',
  description: 'Find snacks and drinks at vending machines across Duke University campus.',
  manifest: '/manifest.json',
  appleWebApp: { capable: true, title: 'Munchr', statusBarStyle: 'default' },
  // The bitten M on yellow (kit brand/), at the sizes each platform asks for.
  icons: {
    icon: [{ url: '/brand/bitten-m-32.png', sizes: '32x32', type: 'image/png' }, { url: '/brand/bitten-m-192.png', sizes: '192x192', type: 'image/png' }],
    apple: '/brand/bitten-m-180.png',
  },
};

export const viewport = {
  themeColor: '#FFFBF0', // Sunflower cream, the finder's header
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {/* Fonts via preconnect + <link> (parallel-fetched, not a render-blocking @import). */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Quicksand:wght@300;400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <div className="app">
          <Hero />
          {children}
          <Footer />
        </div>
      </body>
    </html>
  );
}
