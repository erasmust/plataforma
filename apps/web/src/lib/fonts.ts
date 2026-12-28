import { Geist } from "next/font/google";

// Brand typeface (MA-06), variable and self-hosted by next/font at build time.
export const geist = Geist({
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  variable: "--font-geist",
  display: "swap",
});
