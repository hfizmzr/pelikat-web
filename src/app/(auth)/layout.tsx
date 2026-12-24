export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <div className="flex min-h-dvh bg-background items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md">
        {children}
      </div>
    </div>
  )
}
