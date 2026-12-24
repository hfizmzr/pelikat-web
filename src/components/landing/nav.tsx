import Image from "next/image"
import Link from "next/link"
import logo from "../../../public/images/landing/logo.png"

export const navLinks = [
  { label: "Product", href: "#product" },
  { label: "Race day", href: "#race-day" },
  { label: "Pricing", href: "#pricing" },
  { label: "Questions", href: "#faq" },
]

export function Logo() {
  return (
    <Link
      href="/"
      className="inline-flex min-h-11 items-center gap-2 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      aria-label="Pelikat home"
    >
      <Image src={logo} alt="" width={30} height={30} className="dark:brightness-150" />
      <span className="text-[19px] font-semibold tracking-[-0.02em]">Pelikat</span>
    </Link>
  )
}
