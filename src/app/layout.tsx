import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import "./globals.css";
import { Toaster as SonnerToaster } from "@/components/ui/sonner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {

  title: "CP INvest — Indian Long-Term Equity Research",
  description:
    "Fundamental research terminal for NSE/BSE companies built on Saurabh Mukherjea's Coffee Can Investing (the book) and Defensive Strength disciplines: strict year-by-year Saurabh Mukherjea tests, Defensive Strength & Business Quality scores, red-flag engine and margin-of-safety valuation.",
  keywords: ["Indian stocks", "NSE", "BSE", "Coffee Can Investing", "Saurabh Mukherjea", "fundamental analysis", "ROCE", "long-term investing"],
  authors: [{ name: "CP INvest" }],
  icons: {

    icon: [
      { url: "/logo.png", type: "image/png", sizes: "512x512" },
      { url: "/logo-64.png", type: "image/png", sizes: "64x64" },
    ],
    apple: "/logo.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <SonnerToaster position="bottom-right" richColors={false} />
        </ThemeProvider>
      </body>
    </html>
  );
}
