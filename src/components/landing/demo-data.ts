// Sample race behind every demo on the landing page. The totals agree with each
// other: 641 × RM90 + 828 × RM60 + 705 × RM45 = RM139,095 in entries.
export const RACE = { name: "Larian Pelikat 2027", day: "Sun, 14 Feb 2027", place: "Putrajaya" }

export type CategoryName = "5K" | "10K" | "21K"
export const CATEGORIES: { name: CategoryName; price: number; filled: number; places: number }[] = [
  { name: "5K", price: 45, filled: 705, places: 820 },
  { name: "10K", price: 60, filled: 828, places: 910 },
  { name: "21K", price: 90, filled: 641, places: 670 },
]
export const priceOf = (name: CategoryName) => CATEGORIES.find((c) => c.name === name)!.price

export type DemoRunner = { name: string; category: CategoryName; bib: string; shirt: string }
export const RUNNERS: DemoRunner[] = [
  { name: "Nurul Aina binti Hassan", category: "21K", bib: "21K-0457", shirt: "M" },
  { name: "Lim Wei Jie", category: "10K", bib: "10K-0188", shirt: "L" },
  { name: "Priya Nair", category: "5K", bib: "5K-0342", shirt: "S" },
  { name: "Arif Hakimi", category: "21K", bib: "21K-0610", shirt: "M" },
  { name: "Kavitha Raj", category: "10K", bib: "10K-0921", shirt: "L" },
  { name: "Tan Mei Ling", category: "5K", bib: "5K-0077", shirt: "S" },
  { name: "Farah Izzati", category: "10K", bib: "10K-0834", shirt: "M" },
  { name: "Daniel Wong", category: "21K", bib: "21K-0588", shirt: "XL" },
  { name: "Siti Khadijah", category: "5K", bib: "5K-0619", shirt: "M" },
  { name: "Haziq Rahman", category: "10K", bib: "10K-0745", shirt: "L" },
  { name: "Jason Lee", category: "21K", bib: "21K-0333", shirt: "M" },
  { name: "Aisyah Zahra", category: "5K", bib: "5K-0702", shirt: "S" },
]

export const PER_DAY = [38, 44, 31, 52, 61, 47, 58, 73, 66, 41]
export const FIRST_DAY = 16

export const STREAMS = [
  { name: "Race entries", amount: 139095 },
  { name: "Merch store", amount: 14300 },
  { name: "Photo sales", amount: 5220 },
]
export const GROSS = STREAMS.reduce((sum, s) => sum + s.amount, 0)

export const ORDERS = [
  { item: "Finisher shirt", size: "M", runner: "Nurul Aina", total: 55, status: "paid" },
  { item: "Race cap", size: "One size", runner: "Lim Wei Jie", total: 35, status: "paid" },
  { item: "Medal display", size: "21K", runner: "Arif Hakimi", total: 48, status: "pending" },
  { item: "Finisher shirt", size: "L", runner: "Kavitha Raj", total: 55, status: "paid" },
  { item: "Running socks", size: "M", runner: "Tan Mei Ling", total: 25, status: "paid" },
  { item: "Finisher shirt", size: "S", runner: "Priya Nair", total: 55, status: "paid" },
  { item: "Race cap", size: "One size", runner: "Daniel Wong", total: 35, status: "paid" },
  { item: "Medal display", size: "10K", runner: "Farah Izzati", total: 48, status: "paid" },
  { item: "Running socks", size: "L", runner: "Haziq Rahman", total: 25, status: "paid" },
  { item: "Finisher shirt", size: "XL", runner: "Jason Lee", total: 55, status: "paid" },
]

export const SHIRTS_LEFT = [
  { size: "S", left: 118, of: 410 },
  { size: "M", left: 241, of: 760 },
  { size: "L", left: 286, of: 690 },
  { size: "XL", left: 143, of: 314 },
]

export const num = (n: number) => n.toLocaleString("en-MY")
export const rm = (n: number) => `RM${num(n)}`
