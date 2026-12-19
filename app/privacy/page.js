import Link from 'next/link';

export const metadata = {
  title: 'Privacy | Munchr',
  description: 'What the Munchr student app collects and how it is used.',
};

export default function PrivacyPage() {
  return (
    <main className="mn-doc">
      <h1>Privacy</h1>
      <p className="mn-doc-date">Last updated: December 19, 2026</p>

      <p>
        Munchr doesn&apos;t have accounts, and we never ask for your name, email, phone number or student ID. This page
        covers the student app. If you&apos;re an operator using the Munchr dashboard, see the{' '}
        <Link href="/operator/privacy">operator privacy page</Link>.
      </p>

      <h2>What we collect</h2>
      <p>
        Like most apps, Munchr collects information about how it&apos;s used, such as what you search for, which
        machines you look at and what kind of device you&apos;re on. Each visit gets a random ID that&apos;s kept in your
        browser tab and cleared when you close it.
      </p>
      <p>
        If you choose to share your location, it&apos;s used on your device to show how far machines are. We don&apos;t
        store your exact location, but we may record approximate location info, like the nearest building.
      </p>
      <p>
        If you send a report or a request, we keep what you send, so please don&apos;t include anything personal.
      </p>

      <h2>How we use it</h2>
      <p>
        We use this information to run and improve Munchr, show what&apos;s popular and understand what students are
        looking for on campus. We may share summaries, along with student requests and reports, with the businesses
        that stock the machines, and reports can appear in the app for other students. We don&apos;t sell your personal
        information, and there are no ads.
      </p>

      <h2>Things you save</h2>
      <p>
        Anything you save or watch for a restock stays in your browser and isn&apos;t sent to us. Clearing your
        browser&apos;s data removes it.
      </p>

      <h2>Services we use</h2>
      <p>
        Munchr relies on other services for hosting, maps and directions, including Supabase, Vercel, OpenStreetMap and
        Google Maps. They may process basic technical info, like your IP address, to make the app work, and their own
        privacy policies apply.
      </p>

      <h2>How long we keep it</h2>
      <p>We keep information for as long as it&apos;s useful for running and improving Munchr.</p>

      <h2>Children</h2>
      <p>Munchr is meant for college students and isn&apos;t directed at children under 13.</p>

      <h2>Changes and questions</h2>
      <p>
        If we update this page, we&apos;ll change the date at the top. Questions? Email{' '}
        <a href="mailto:privacy@munchr.app">privacy@munchr.app</a>.
      </p>
    </main>
  );
}
