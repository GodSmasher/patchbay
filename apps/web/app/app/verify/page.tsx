import Link from 'next/link'
import { GlowShape } from '@/components/glow'
import { VerifyButton } from '@/components/hosted/forms'

export const dynamic = 'force-dynamic'

/**
 * Landing page of the emailed link. Signing in takes one more click on
 * purpose: mail security scanners open every link in a message, and a link
 * that signs in on GET would be used up before the person sees it.
 */
export default function VerifyPage({ searchParams }: { searchParams: { token?: string } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : ''
  return (
    <main className="relative">
      <GlowShape className="inset-x-0 top-[-20px] mx-auto h-[380px] w-[360px] lg:h-[480px] lg:w-[500px]" />
      <div className="relative z-10 mx-auto flex min-h-[70vh] max-w-md flex-col justify-center gap-8 px-5 py-20">
        <h1 className="text-[clamp(48px,9vw,76px)] leading-[.92]">one more click</h1>
        <div className="g-glass bg-[rgba(10,10,13,.78)] p-7">
          {token ? (
            <VerifyButton token={token} />
          ) : (
            <p className="text-sm text-ink-soft">
              This link is incomplete. <Link href="/app/login" className="text-[#ffb38a] hover:text-white">Get a new one</Link>.
            </p>
          )}
        </div>
      </div>
    </main>
  )
}
