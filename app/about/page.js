import Link from 'next/link';

export const metadata = {
  title: 'About | Munchr',
  description: 'Munchr helps you find snacks and drinks in the vending machines around campus.',
};

export default function AboutPage() {
  return (
    <main className="mn-doc">
      <h1>About Munchr</h1>

      <p>
        Freshman spring, in the middle of finals, I was pulling an all-nighter and really wanted a Diet Coke, so I
        walked over to the vending machine in Wilkinson, and it didn&apos;t have any. I figured the next machine would,
        but it didn&apos;t either, and I ended up checking pretty much every machine down Science Drive before I finally
        found one in French Family Sciences.
      </p>
      <p>
        It&apos;s a super small problem, but it really stuck with me, because every machine on campus carries something
        different and there&apos;s no way to know what&apos;s where without walking over and checking. I definitely
        wasn&apos;t the only one doing that walk, so I started building Munchr, which is basically a map of the vending
        machines on campus and what each one usually carries, so you can check before you go.
      </p>

      <h2>How it works</h2>
      <ul>
        <li>Search for a snack, a drink or a building, and Munchr shows you the machines that carry it.</li>
        <li>Share your location if you want and it&apos;ll sort them by distance, then tap Directions to get there.</li>
        <li>Each machine shows what it usually carries, plus anything that&apos;s been reported recently, like something
          being sold out, so you know how fresh the info is.</li>
      </ul>
      <p>
        It&apos;s free, there&apos;s no account to make, and the <Link href="/privacy">Privacy page</Link> covers what
        the app collects.
      </p>

      <h2>Say hi</h2>
      <p>
        Got feedback, or know a machine that&apos;s missing? Email me at{' '}
        <a href="mailto:hello@munchr.app">hello@munchr.app</a>, I&apos;d love to hear from you.
      </p>
    </main>
  );
}
