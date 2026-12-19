import './globals.css';
import '../src/styles/sunflower.css';
import '../src/styles/pages.css';
import Footer from '../src/components/Footer';
import Hero from '../src/components/Hero';

export const metadata = {
  title: 'Munchr | Duke Campus Vending',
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
        <div className="app">
          <Hero />
          {children}
          <Footer />
        </div>
      </body>
    </html>
  );
}
