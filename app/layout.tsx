import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Chief Analytics Officer | CLS',
  description: 'AI-Powered CFO, CMO & COO Assistant for Cummin Landscape Supply',
};

// iPad / iOS Safari: lock the layout to the device width so the pair flow
// and clock terminal render at the correct scale instead of zoomed-out.
// `maximumScale: 1` also stops Safari auto-zooming when a text input is
// focused — which on a wall-mounted iPad means the page stays put.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* Cabin is the CLS brand typeface. Cabin Condensed is reserved for
            tight headers / badges per the brand guide. */}
        <link
          href="https://fonts.googleapis.com/css2?family=Cabin:wght@400;500;600;700&family=Cabin+Condensed:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        {/* PWA: iOS home-screen install ("My CLS"). Android picks up the
            icons from /manifest.webmanifest automatically; iOS needs the
            apple-touch-icon tag here. */}
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="My CLS" />
        <meta name="theme-color" content="#0f2c4a" />
      </head>
      <body className="min-h-screen bg-gray-50">
        {children}
      </body>
    </html>
  );
}
