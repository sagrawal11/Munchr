import Link from 'next/link';

export const metadata = {
  title: 'Terms of Use | Munchr',
  description: 'The terms for using Munchr, the campus vending machine finder.',
};

export default function TermsPage() {
  return (
    <main className="mn-doc">
      <h1>Terms of Use</h1>
      <p className="mn-doc-date">Last updated: December 19, 2026</p>

      <p>By using Munchr, you agree to these terms. If you don&apos;t agree, please don&apos;t use it.</p>

      <h2>What Munchr is</h2>
      <p>
        Munchr is a free app for finding snacks and drinks in campus vending machines. It&apos;s an independent project
        and isn&apos;t affiliated with Duke University or the companies that stock the machines.
      </p>

      <h2>It&apos;s a guide, not a guarantee</h2>
      <p>
        Machines get restocked, moved, repriced and sometimes break, so what you see in Munchr may be out of date. Check
        at the machine before you count on something being there.
      </p>

      <h2>Using Munchr</h2>
      <p>
        Munchr is for personal use. Please don&apos;t try to disrupt it, scrape it or get around its limits, don&apos;t
        use it for anything illegal, and don&apos;t send fake reports or requests.
      </p>

      <h2>What you send us</h2>
      <p>
        When you send a report or a request, you give us permission to use it to run Munchr, which includes showing it
        in the app and sharing it with the businesses that stock the machines. We may remove anything at any time.
      </p>

      <h2>Privacy</h2>
      <p>The <Link href="/privacy">Privacy page</Link> explains what we collect and is part of these terms.</p>

      <h2>No warranties</h2>
      <p>
        Munchr is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind. We
        don&apos;t promise it will always be available, accurate or error-free.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the fullest extent the law allows, Munchr isn&apos;t liable for any indirect, incidental or consequential
        damages from using the app, including a trip to a machine that&apos;s out of what you wanted. You use Munchr at
        your own risk.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms from time to time. If we do, we&apos;ll change the date at the top, and using Munchr
        after that means you accept the updated terms.
      </p>

      <h2>Governing law and contact</h2>
      <p>
        These terms are governed by the laws of the State of North Carolina. Questions? Email{' '}
        <a href="mailto:hello@munchr.app">hello@munchr.app</a>.
      </p>
    </main>
  );
}
