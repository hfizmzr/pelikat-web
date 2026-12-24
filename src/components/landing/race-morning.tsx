import Image from "next/image"
import { Container, SectionTitle } from "./parts"
import styles from "./landing.module.css"

const HOURS = [
  { time: "4:30 am", text: "Late kit counters open. Volunteers scan with their phones." },
  { time: "5:55 am", text: "Every scan updates who has collected and who is still missing." },
  { time: "8:20 am", text: "Photo sets upload while runners are still finishing." },
  { time: "10:05 am", text: "Income from entries, merch and photos is already added up." },
]

export function RaceMorning() {
  return (
    <section id="race-day" aria-labelledby="race-day-title" className={styles.morning}>
      <Image
        src="/images/landing/runners-of-the-vivawest-marathon-2022-during.jpg"
        alt=""
        width={1280}
        height={720}
        sizes="(min-width: 1280px) 100vw, 1280px"
        className={styles.morningPhoto}
      />
      <Container className="py-[clamp(88px,10vw,150px)]">
        <SectionTitle
          id="race-day-title"
          className="max-w-[20ch]"
          more="The whole team sees the same numbers from the first scan to the last finisher."
        >
          Race morning, under control.
        </SectionTitle>
        <ol className={styles.hours}>
          {HOURS.map((h) => (
            <li key={h.time}>
              <p className="text-[clamp(28px,2.8vw,38px)] leading-tight font-semibold tracking-[-0.04em] tabular-nums">{h.time}</p>
              <p className="mt-1 max-w-[26ch] text-[#e2ebe9]">{h.text}</p>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  )
}
