import './globals.css';
import { Special_Gothic } from 'next/font/google';
import Providers from '@/components/Providers';

const specialGothic = Special_Gothic({
  subsets: ['latin'],
  axes: ['wdth'],
  variable: '--font-special-gothic',
  display: 'swap',
  adjustFontFallback: false, // globals.css has its own, which also follows the width of the letters
});

export const metadata = {
  title: 'AutoLedger live demo: daily branch sales checks',
  description: 'Try AutoLedger with made-up data. Branches enter daily sales and upload bank slips, AI reads the slips, and the accountant sees any shortage.',
  icons: {
    icon: '/favicon.svg',
  },
};

export const viewport = {
  themeColor: '#091128',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={specialGothic.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
