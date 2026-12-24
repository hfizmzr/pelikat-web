type Roof = "flat" | "step" | "mast" | "slant"
type Building = [x: number, width: number, top: number, roof?: Roof]

const GROUND = 330

const FAR: Building[] = [
  [0, 44, 268], [44, 38, 240, "step"], [82, 30, 256, "mast"], [112, 52, 230, "slant"], [164, 34, 262],
  [198, 42, 216, "mast"], [240, 50, 250], [290, 36, 226, "step"], [326, 56, 268], [382, 38, 200, "mast"],
  [420, 44, 246], [464, 30, 228, "slant"], [494, 58, 242, "step"], [552, 40, 262], [592, 44, 206, "mast"],
  [636, 56, 244, "slant"], [692, 130, 264], [822, 40, 246, "step"], [862, 40, 268], [902, 46, 232, "slant"],
  [948, 34, 258], [982, 40, 204, "mast"], [1022, 60, 252], [1082, 46, 226, "step"], [1128, 40, 250],
  [1168, 54, 236, "slant"], [1222, 60, 258, "mast"], [1282, 84, 268], [1366, 40, 238, "step"], [1406, 34, 256],
]

const NEAR: Building[] = [
  [0, 90, 318], [90, 62, 284, "step"], [152, 78, 312], [230, 64, 296, "slant"],
  [1130, 72, 306], [1202, 50, 268, "step"], [1368, 72, 298],
]

function outline([x, w, top, roof = "flat"]: Building) {
  const right = x + w
  if (roof === "slant") return `M${x} 400V${top + 12}L${right} ${top}V400z`
  const body = `M${x} 400V${top}H${right}V400z`
  if (roof === "step") return `${body}M${x + 7} ${top}v-9h${w - 14}v9z`
  if (roof === "mast") return `${body}M${x + w / 2 - 6} ${top}v-6h5v-20h2v20h5v6z`
  return body
}

/** Lit windows in a fixed scatter, so the server and the browser draw the same ones. */
function windows(buildings: Building[]) {
  let d = ""
  buildings.forEach(([x, w, top], b) => {
    const columns = Math.floor((w - 8) / 9)
    const left = x + (w - (columns * 9 - 5)) / 2
    for (let row = 0; top + 18 + row * 11 < GROUND - 6; row++) {
      for (let col = 0; col < columns; col++) {
        if ((b * 5 + row * 7 + col * 11 + row * col * 3) % 10 < 4) d += `M${left + col * 9} ${top + 18 + row * 11}h4v5h-4z`
      }
    }
  })
  return d
}

/** Tree canopies standing on the ground line: x and radius. */
const TREES = [
  [20, 17], [46, 13], [300, 15], [324, 20], [352, 14], [590, 13], [612, 18], [640, 15], [664, 11],
  [956, 12], [978, 18], [1006, 14], [1064, 16], [1090, 21], [1118, 14], [1376, 15], [1402, 20], [1428, 14],
]
const trees = TREES.map(([x, r]) => `M${x - r} ${GROUND + 2}a${r} ${r * 0.95} 0 0 1 ${r * 2} 0z`).join("")

/** A tower with an onion dome: centre, top of the wall and half its width. */
const dome = (x: number, top: number, w: number) =>
  `M${x - w} ${GROUND}V${top}h${w * 2}V${GROUND}zM${x - w - 1} ${top}c-1-${w} ${w - 2}-${w} ${w}-${w * 2.1}h2c2 ${w * 1.1} ${w + 1} ${w * 1.1} ${w} ${w * 2.1}z`

// Petronas towers: half the width of each tier and where it starts, from the bottom up.
const PETRONAS_X = [718, 800]
const PETRONAS_TIERS = [[26, 238], [24, 204], [22, 176], [19.5, 153], [16.5, 134], [13, 118], [9.5, 105], [6, 95], [3.5, 87]]
const petronas = PETRONAS_X.map(
  (x) =>
    PETRONAS_TIERS.map(([half, top]) => `M${x - half} ${GROUND}V${top}h${half * 2}V${GROUND}z`).join("") +
    `M${x - 3.5} 80a3.5 3.5 0 1 1 7 0a3.5 3.5 0 1 1-7 0zM${x - 1.5} 88L${x - 0.6} 46h1.2L${x + 1.5} 88z`,
).join("")
const petronasFloors = PETRONAS_X.map((x) =>
  PETRONAS_TIERS.slice(0, 7).map(([half, top], i) => {
    const bottom = i === 0 ? GROUND - 6 : PETRONAS_TIERS[i - 1][1]
    let d = ""
    for (let y = top; y < bottom - 4; y += 11.5) d += `M${x - half + 2} ${y}h${half * 2 - 4}`
    return d
  }).join(""),
).join("")

const farOutline = FAR.map(outline).join("")
const nearOutline = NEAR.map(outline).join("")
const farWindows = windows(FAR)
const nearWindows = windows(NEAR)
const arches = Array.from({ length: 15 }, (_, i) => 412 + i * 10)
  .filter((x) => Math.abs(x + 2.5 - 484) > 13)
  .map((x) => `M${x} 326v-8a2.5 2.5 0 0 1 5 0v8z`)
  .join("")

/**
 * Kuala Lumpur at sunrise. Colours and motion come from landing.module.css.
 * `sunrise` adds the sun, clouds and road, for places with nothing in front.
 */
export function Skyline({ className, sunrise }: { className?: string; sunrise?: boolean }) {
  return (
    <svg viewBox="0 0 1440 400" preserveAspectRatio="xMidYMax slice" className={className} aria-hidden="true">
      {sunrise && (
        <>
          <g data-layer="sun">
            <circle cx="1000" cy="204" r="92" opacity=".25" />
            <circle cx="1000" cy="204" r="58" />
          </g>
          <path
            data-layer="cloud"
            d="M930 118h118a6 6 0 0 1 0 12H930a6 6 0 0 1 0-12zM978 104h52a6 6 0 0 1 0 12h-52a6 6 0 0 1 0-12zM1120 164h96a5 5 0 0 1 0 10h-96a5 5 0 0 1 0-10zM1164 152h70a5 5 0 0 1 0 10h-70a5 5 0 0 1 0-10z"
          />
        </>
      )}

      {/* Titiwangsa hills */}
      <path
        data-layer="hills"
        d="M0 400V226c60-26 104-30 168-8 56-34 116-44 186-10 64-32 120-22 176 4 70-36 150-40 226-2 60-22 128-26 190 4 72-40 148-34 214-4 66-26 128-30 280 2v188z"
      />
      <path data-layer="far" d={farOutline} />
      <path data-layer="lights" d={farWindows} />

      <g data-layer="near">
        <path d={`M0 400V${GROUND}h1440v70z`} />
        <path d={nearOutline} />
        {/* Sultan Abdul Samad building, beside the usual start line at Dataran Merdeka */}
        <path d={`M404 ${GROUND}v-20h160v20z${dome(484, 268, 8)}${dome(456, 294, 5)}${dome(512, 294, 5)}`} />
        {/* Petronas towers and their bridge, KL Tower, Merdeka 118 */}
        <path d={petronas} />
        <path
          transform="translate(300)"
          d="M436 236h46v9h-46z M441 262l17-19 17 19-4 4-13-15-13 15z"
        />
        <path d={`M832 ${GROUND}v-6h84v6z`} />
        <path
          transform="translate(300)"
          d="M556 400l8-26 4-170-13-20v-8h-4v-9h5c2-9 7-14 13-16v-15h2v-24h2V70h2v42h2v24h2v15c6 2 11 7 13 16h5v9h-4v8l-13 20 4 170 8 26z"
        />
        <path d="M1284 400l5-150 7-104 6-32 17-24 3-76h2l3 72 13 34 7 40 6 90 5 150z" />
        <path d={trees} />
      </g>

      {/* Edges that catch the light: tower floors and glass facets */}
      <path
        data-layer="edge"
        d={`${petronasFloors}M856 180h36M1319 90l8-4M1302 114l21 74 17-68M1323 188l-34 62 26 80M1323 188l30 62-38 80`}
      />
      {/* The glass faces of Merdeka 118 that catch the sun */}
      <path data-layer="glass" d="M1327 86l13 34-17 68-4-98zM1340 120l7 40 6 90-30-62zM1323 188l30 62-38 80-26-80z" />
      <path data-layer="lights" d={`${nearWindows}${arches}M481 277a3 3 0 1 0 6 0a3 3 0 1 0-6 0zM860 171h28v3h-28z`} />

      {sunrise && (
        <>
          <path data-layer="edge" d="M0 340h1440" />
          <path data-layer="edge" strokeDasharray="26 22" d="M0 389h1440" />
        </>
      )}
    </svg>
  )
}
