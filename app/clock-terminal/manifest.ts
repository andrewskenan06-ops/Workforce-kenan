import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CLS Clock In',
    short_name: 'Clock In',
    description: 'Cummin Landscape Supply clock terminal',
    start_url: '/clock-terminal',
    scope: '/clock-terminal',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: '#0b0b0c',
    icons: [
      {
        src: '/images/brand/symbol-color.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/images/brand/symbol-white.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
