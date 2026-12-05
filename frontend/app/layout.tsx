import type { Metadata } from 'next';
import './styles.css';
import './landing-polish.css';
import './landing-layout.css';
import './product-design-system.css';
import './palette-dashboard.css';
import './dashboard-reference-layout.css';
import './dashboard/overview-polish.css';
import './auth-links.css';
import './auth/auth.css';
import './dashboard/dashboard.css';
import './dashboard/discussion.css';
import './dashboard/violence-nav.css';
import './dashboard/share-confirm.css';
import './dashboard/legal-booking.css';
import './logout-button.css';
import './sidebar-palette.css';

export const metadata: Metadata = { title: 'HERVOICE | Support and connection', description: 'A community support and resource prototype.' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
