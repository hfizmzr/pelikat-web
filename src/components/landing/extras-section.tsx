import { Container, SectionTitle, sectionSpace } from "./parts"

const EXTRAS = [
  { title: "Virtual runs.", text: "Set a target distance. Runners log it by GPS and earn a badge and certificate." },
  { title: "Merch store.", text: "Sell shirts and medals beside the entry, paid through HitPay too." },
  { title: "Free entries.", text: "Give sponsors, pacers and guests a confirmed place without payment." },
  { title: "Messages.", text: "Tell every runner about parking, weather or a changed start time." },
  { title: "Leaderboards.", text: "Virtual runners are ranked by distance as their runs come in." },
  { title: "Scanner links.", text: "Send volunteers a link that expires instead of a full account." },
]

export function ExtrasSection() {
  return (
    <section className={sectionSpace} aria-labelledby="extras-title">
      <Container>
        <SectionTitle id="extras-title" className="max-w-[23ch]" more="Included for every organizer.">
          And the parts around the race.
        </SectionTitle>
        <ul className="mt-[clamp(36px,4.4vw,60px)] grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
          {EXTRAS.map((e) => (
            <li key={e.title} className="border-t border-border pt-4 pb-5 text-pretty text-muted-foreground sm:pt-[22px] sm:pb-[30px]">
              <span className="font-semibold text-foreground">{e.title}</span> {e.text}
            </li>
          ))}
        </ul>
      </Container>
    </section>
  )
}
