'use client'

import { BarChart3 } from "lucide-react"
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import { AXIS_TICK, ChartTooltip, HOVER_CURSOR, legendText } from '@/components/organizer/chart-parts'

export interface CategoryStat {
  name: string
  male: number
  female: number
  checkedIn: number
}

export default function CategoryBreakdownChart({ data }: { data: CategoryStat[] }) {
  if (data.length === 0) {
    return (
      <div className="flex flex-col items-center p-8 text-center text-muted-foreground">
        <BarChart3 aria-hidden="true" className="mb-2 size-8" />
        <p>No categories defined yet</p>
      </div>
    )
  }

  return (
    <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barCategoryGap="20%">
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
          <XAxis dataKey="name" tick={AXIS_TICK} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS_TICK} width={36} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip content={<ChartTooltip />} cursor={HOVER_CURSOR} />
          <Legend wrapperStyle={{ paddingTop: 10 }} formatter={legendText} />
          <Bar dataKey="male" name="Male" stackId="gender" fill="var(--chart-1)" />
          <Bar dataKey="female" name="Female" stackId="gender" fill="var(--chart-5)" radius={[4, 4, 0, 0]} />
          <Bar dataKey="checkedIn" name="Checked in" stackId="checkin" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
