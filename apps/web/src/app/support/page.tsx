import type { Metadata, Viewport } from 'next';
import { Mark } from '@/components/brand';
import { whatsAppContact } from '../legal-contact';
import '../legal.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Hamba support' },
  description: 'Get help with the Hamba rider and driver apps',
};

export const viewport: Viewport = { themeColor: '#FFC72C', width: 'device-width', initialScale: 1 };

/** The support page the App Store listings link to. Public, no sign-in. */
export default function SupportPage() {
  const contact = whatsAppContact();
  return (
    <main className="legal">
      <header className="legal-head">
        <Mark size={34} />
        <span className="wordmark">hamba</span>
      </header>
      <h1>Help</h1>
      <p>
        {contact ? (
          <>
            For help with a trip, your account or the apps, WhatsApp us on <a href={contact.href}>{contact.label}</a>.
          </>
        ) : (
          'For help with a trip, your account or the apps, message the Hamba WhatsApp number.'
        )}
      </p>
      <h2>In an emergency</h2>
      <p>
        Call 10111 for the police or 10177 for an ambulance. During a trip, the SOS button in the rider app calls the police and can send your trip to someone you trust.
      </p>
      <h2>Deleting your account</h2>
      <p>
        Open your profile in the app and tap <strong>Delete my account</strong>. See the{' '}
        <a href="/privacy">privacy policy</a> for what this removes.
      </p>
    </main>
  );
}
