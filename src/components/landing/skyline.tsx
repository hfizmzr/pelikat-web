/** Kuala Lumpur skyline in two layers. Colours come from landing.module.css. */
export function Skyline({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1440 400" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden="true">
      <path
        data-layer="far"
        d="M0 400V262h70v-30h54v44h50v-70h42v52h66v-32h48v60h56v-88h38v60h62v-30h70v48h48v-76h52v44h60v36h56v-62h46v38h70v-24h52v52h60v-90h40v66h72v-38h58v50h64v-28h70v44h58v142z"
      />
      <g data-layer="near">
        <path d="M0 400v-70h1440v70z" />
        <path d="M0 400V318h90v-34h62v48h78v-22h64v90z M1130 400V306h72v-38h50v60h70v-30h118v102z M640 400v-70h70v-40h52v60h70v-26h60v76z" />
        {/* Petronas towers and their bridge, KL Tower, Merdeka 118 */}
        <path
          transform="translate(300)"
          d="M392 400V206h7v-34h6v-28h5v-28h4v-30h3V48h2v38h3v30h4v28h5v28h6v34h7v194z M474 400V206h7v-34h6v-28h5v-28h4v-30h3V48h2v38h3v30h4v28h5v28h6v34h7v194z M436 236h46v9h-46z M441 262l17-19 17 19-4 4-13-15-13 15z"
        />
        <path transform="translate(300)" d="M573 400V176h-5l-9-14c0-9 5-15 11-18v-14h3V84h2v46h3v14c6 3 11 9 11 18l-9 14h-5v224z" />
        <path transform="translate(330)" d="M948 400l8-170 16-42 5-62 11-36 3-72h2l5 72 12 40 9 66 14 48 8 156z" />
      </g>
    </svg>
  )
}
