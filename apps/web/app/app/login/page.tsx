import { redirect } from 'next/navigation'
import Link from 'next/link'
import { GlowShape } from '@/components/glow'
import { LoginForm } from '@/components/hosted/forms'
import { dbConfigured } from '@/lib/hosted/db'
import { currentAccount } from '@/lib/hosted/session'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const live = dbConfigured()
  if (live && (await currentAccount())) redirect('/app')
  return (
    <main className="relative">
      <GlowShape className="inset-x-0 top-[-20px] mx-auto h-[380px] w-[360px] lg:h-[480px] lg:w-[500px]" />
      <div className="relative z-10 mx-auto flex min-h-[70vh] max-w-md flex-col justify-center gap-8 px-5 py-20">
        <div>
          <p className="g-eyebrow">hosted patchbay audit</p>
          <h1 className="mt-5 text-[clamp(56px,10vw,88px)] leading-[.92]">sign in</h1>
        </div>
        {live ? (
          <div className="g-glass bg-[rgba(10,10,13,.78)] p-7"><LoginForm /></div>
        ) : (
          <div className="g-glass bg-[rgba(10,10,13,.78)] p-7">
            <p className="font-display text-2xl">opens on January 1.</p>
            <p className="mt-2 text-sm text-ink-soft">Hosted plans are not live yet. Claim a founding spot and we email you at launch.</p>
            <Link href="/early-access?ref=app-login" className="g-btn g-btn-o mt-5">join the waitlist</Link>
          </div>
        )}
      </div>
    </main>
  )
}
