import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "ONS Hub", description: "One workspace for ONS marketplace operations." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
