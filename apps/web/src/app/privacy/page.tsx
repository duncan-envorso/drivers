import type { Metadata, Viewport } from 'next';
import { Mark } from '@/components/brand';
import { whatsAppContact } from '../legal-contact';
import '../legal.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Hamba privacy policy' },
  description: 'What the Hamba rider and driver apps collect, why, and how to delete it',
};

export const viewport: Viewport = { themeColor: '#FFC72C', width: 'device-width', initialScale: 1 };

const UPDATED = '6 December 2026';

/** The privacy policy the App Store and Play Store listings link to. Public, no sign-in. */
export default function PrivacyPage() {
  const contact = whatsAppContact();
  return (
    <main className="legal">
      <header className="legal-head">
        <Mark size={34} />
        <span className="wordmark">hamba</span>
      </header>
      <h1>Privacy policy</h1>
      <p className="small">Last updated {UPDATED}</p>

      <p>
        Hamba connects riders with drivers around Cape Town, starting in Atlantis, through the Hamba app, the Hamba
        Driver app and WhatsApp. Riders pay drivers directly, so we never handle money or card details. This page says
        what we collect, why, who else sees it and how to delete it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Your cellphone number</strong>, to sign you in. You confirm it by sending us a WhatsApp message.
        </li>
        <li>
          <strong>Your name</strong>. Riders see a driver&apos;s first name, and drivers see a rider&apos;s first name.
          Neither sees the other&apos;s number.
        </li>
        <li>
          <strong>Your location.</strong> The rider app uses it to set your pickup point, only while you use the app.
          The driver app uses it while you are online, to send you nearby trips and show your rider where you are.
        </li>
        <li>
          <strong>Trips</strong>: pickup and drop-off, price, times, how it was paid, and the car&apos;s route during
          the trip (a point every 30 seconds).
        </li>
        <li>
          <strong>For drivers</strong>: your vehicle (make, model, colour, number plate) and the documents you upload,
          such as your licence and permits, with their expiry dates.
        </li>
        <li>
          <strong>WhatsApp messages</strong> you send to the Hamba number to sign in or book a ride.
        </li>
        <li>
          <strong>Places you search for.</strong> Your recent, home and work places are kept on your phone, not by us.
        </li>
      </ul>
      <p>We don&apos;t show ads, we don&apos;t track you across other apps or websites, and we never sell your data.</p>

      <h2>Why we use it</h2>
      <p>
        Only to run the service: signing you in, pricing and matching trips, showing riders and drivers where each other
        is, checking that drivers&apos; documents are valid and in date, keeping riders and drivers safe, and sorting out
        complaints.
      </p>

      <h2>Who else sees it</h2>
      <ul>
        <li>The rider or driver on your trip, as described above.</li>
        <li>Hamba staff who review drivers&apos; documents and help with trips.</li>
        <li>
          The companies that run parts of the service for us: Supabase (our database and file storage), Vercel (our
          website and server), and Meta (WhatsApp).
        </li>
        <li>
          Free map services: map pictures come from OpenFreeMap, place search from Photon (OpenStreetMap) and sometimes
          Google Places, and road distances from the OSRM and FOSSGIS routing servers. They receive the places or
          positions being looked up, not your name or number.
        </li>
        <li>The police or courts, if the law requires it.</li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        We keep your account until you delete it. A car&apos;s route on a trip is deleted after 90 days. Records of
        finished trips (places, times and price) are kept for safety and disputes, without your name or number once you
        delete your account.
      </p>

      <h2>Deleting your account</h2>
      <p>
        In either app, open your profile and tap <strong>Delete my account</strong>. This removes your sign-in, name,
        number and, for drivers, your vehicle, documents and location straight away. If you are on a trip, finish or
        cancel it first. You can also ask us to delete it{contact ? ' on WhatsApp' : ''}.
      </p>

      <h2>Your rights</h2>
      <p>
        Under South Africa&apos;s Protection of Personal Information Act (POPIA) you can ask what we hold about you, ask
        us to correct or delete it, and complain to the Information Regulator (inforegulator.org.za).
      </p>

      <h2>Children</h2>
      <p>Hamba is not meant for children under 18 to use on their own.</p>

      <h2>Contact</h2>
      <p>
        {contact ? (
          <>
            Questions about your privacy: WhatsApp us on <a href={contact.href}>{contact.label}</a>.
          </>
        ) : (
          'Questions about your privacy: message the Hamba WhatsApp number.'
        )}
      </p>
    </main>
  );
}
